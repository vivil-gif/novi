import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes } from 'node:crypto'

/** An error whose message is written for the person using the app. */
export class UserError extends Error {}
export class Cancelled extends Error { constructor() { super('Cancelled') } }

export interface Ctx {
  signal: AbortSignal
  progress: (fraction: number) => void
  warn: (message: string) => void
}

export const check = (c: { signal: AbortSignal }) => { if (c.signal.aborted) throw new Cancelled() }

// Binaries cannot run from inside an asar archive; electron-builder unpacks them alongside it.
const unpacked = (p: string) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
export const moduleFile = (...parts: string[]) => {
  const [pkg, ...rest] = parts
  return unpacked(path.join(path.dirname(require.resolve(pkg + '/package.json')), ...rest))
}
export const FFMPEG = moduleFile('ffmpeg-ffprobe-static', 'ffmpeg.exe')
export const FFPROBE = moduleFile('ffmpeg-ffprobe-static', 'ffprobe.exe')
let exif: Promise<string> | null = null
/** ExifTool's bundled Perl cannot load modules past the 260 character path limit, so a deep install runs from a copy. */
export const exiftoolPath = () => (exif ??= (async () => {
  const bin = moduleFile('exiftool-vendored.exe', 'bin'), exe = 'exiftool.exe'
  if (bin.length < 130) return path.join(bin, exe)
  const { version } = require('exiftool-vendored.exe/package.json')
  const dir = path.join(os.tmpdir(), `novi-exiftool-${version}`)
  if (!(await fs.stat(path.join(dir, exe)).catch(() => null))) {
    const part = `${dir}-${randomBytes(4).toString('hex')}`
    await fs.cp(bin, part, { recursive: true })
    await fs.rename(part, dir).catch(() => fs.rm(part, { recursive: true, force: true })) // another process got there first
  }
  return path.join(dir, exe)
})().catch((e) => { exif = null; throw e }))

export const TMP = process.env.NOVI_TMP || path.join(os.tmpdir(), 'novi', String(process.pid))
export async function tmpFile(ext: string) {
  await fs.mkdir(TMP, { recursive: true })
  return path.join(TMP, randomBytes(8).toString('hex') + '.' + ext)
}

export interface RunOpts {
  signal?: AbortSignal
  input?: Uint8Array | string
  onStdout?: (s: string) => void
  cwd?: string
}

export function run(bin: string, args: string[], o: RunOpts = {}): Promise<{ out: Buffer; err: string }> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Cancelled())
    const p = spawn(bin, args, { windowsHide: true, cwd: o.cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    const abort = () => p.kill()
    o.signal?.addEventListener('abort', abort, { once: true })
    p.stdout.on('data', (d) => (o.onStdout ? o.onStdout(d.toString()) : out.push(d)))
    p.stderr.on('data', (d) => { err = (err + d.toString()).slice(-20000) })
    p.on('error', (e: any) => reject(e.code === 'ENOENT' ? new UserError(`A required component is missing: ${path.basename(bin)}. Reinstall NOVI.`) : e))
    p.on('close', (code) => {
      o.signal?.removeEventListener('abort', abort)
      if (o.signal?.aborted) return reject(new Cancelled())
      if (code === 0) return resolve({ out: Buffer.concat(out), err })
      reject(new Error(err || `${path.basename(bin)} exited with code ${code}`))
    })
    p.stdin.on('error', () => {}) // the process may exit before reading everything
    p.stdin.end(o.input ?? '')
  })
}

export function explain(e: any): string {
  if (e instanceof UserError || e instanceof Cancelled) return e.message
  const m = String(e?.message ?? e)
  const has = (...s: string[]) => s.some((x) => m.toLowerCase().includes(x))
  if (e?.code === 'ENOSPC' || has('no space left')) return 'The disk is full. Free some space or choose another destination.'
  if (['EACCES', 'EPERM', 'EROFS'].includes(e?.code) || has('permission denied')) return 'Windows denied access to this file or folder. Choose another destination.'
  if (e?.code === 'EBUSY') return 'Another program is using this file. Close it there and try again.'
  if (e?.code === 'ENOENT' || has('no such file', 'input file is missing')) return 'The file is no longer there. It may have been moved or renamed.'
  if (has('pixel limit')) return 'This image is too large to process (over 400 megapixels).'
  if (has('exceeds libwebp', 'too large for the webp')) return 'WEBP images can be at most 16383 pixels on a side. Resize first or pick another format.'
  if (has('unknown encoder', 'encoder not found')) return 'The encoder for this format is not available in this copy of FFmpeg.'
  if (has('decoder not found', 'no decoder', 'unknown decoder')) return 'This file uses a codec that FFmpeg cannot decode.'
  if (has('unsupported image format', 'invalid data found', 'moov atom not found', 'corrupt', 'premature end', 'vips', 'unexpected end', 'eoi', 'could not find codec parameters'))
    return 'This file is damaged or is not really in the format its name says.'
  return 'Processing failed: ' + m.trim().split('\n').slice(-2).join(' ').slice(0, 240)
}

const sameFile = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

/**
 * Runs `write` against a temporary file in the destination folder and moves it into place only
 * when it succeeds. Existing files are never replaced unless the user named one in Save As.
 */
export async function produce(
  src: string, dest: { dir?: string; file?: string }, suffix: string, ext: string,
  write: (tmp: string) => Promise<void>,
): Promise<string> {
  const dir = dest.file ? path.dirname(dest.file) : dest.dir || path.dirname(src)
  if (dest.file && sameFile(dest.file, src)) throw new UserError('Choose a name other than the original file.')
  await fs.mkdir(dir, { recursive: true })
  const tmp = path.join(dir, `.novi-${randomBytes(5).toString('hex')}.${ext}`)
  try {
    await write(tmp)
    if ((await fs.stat(tmp)).size === 0) throw new Error('The output was empty')
    if (dest.file) { await fs.rename(tmp, dest.file); return dest.file }
    const base = path.basename(src, path.extname(src)) + (suffix ? `-${suffix}` : '')
    for (let i = 1; ; i++) {
      const final = path.join(dir, `${base}${i > 1 ? ` (${i})` : ''}.${ext}`)
      try { await (await fs.open(final, 'wx')).close() } // reserves the name atomically
      catch (e: any) { if (e.code === 'EEXIST') continue; throw e }
      try { await fs.rename(tmp, final) } catch (e) { await fs.rm(final, { force: true }); throw e }
      return final
    }
  } finally {
    await fs.rm(tmp, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
}
