import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { FileInfo, JobRequest, JobResult } from '../shared/types'
import { kindOf } from '../shared/formats'
import { Cancelled, UserError, explain, type Ctx } from './util'
import { combinePdf, previewBg, previewCompress, previewImage, probeImage, readMeta, runImage } from './image'
import { estimateVideo, filmstrip, previewGif, probeVideo, proxy, runVideo } from './video'
import { makeTwitch, saveTwitch } from './twitch'

export async function probeFile(p: string): Promise<FileInfo> {
  const st = await fs.stat(p)
  if (st.isDirectory()) throw new UserError('Folders are not supported. Drop the files inside it.')
  const kind = kindOf(p)
  if (!kind) throw new UserError(`${path.extname(p) || 'This kind of file'} is not supported. NOVI works with images and videos.`)
  if (!st.size) throw new UserError('This file is empty.')
  const d = kind === 'image' ? await probeImage(p) : await probeVideo(p)
  return { id: p, path: p, name: path.basename(p), kind, size: st.size, ...d }
}

export async function runJob(req: JobRequest, ctx: Ctx, onFile?: (done: number) => void): Promise<JobResult> {
  const r: JobResult = { outputs: [], errors: [], warnings: [] }
  const warn = (m: string) => { if (!r.warnings.includes(m)) { r.warnings.push(m) } }
  const add = async (src: string, out: string) => r.outputs.push({ src, path: out, size: (await fs.stat(out)).size, srcSize: (await fs.stat(src)).size })

  if (req.op === 'convert' && req.params.combine) {
    await add(req.files[0], await combinePdf(req.files, req.params, req.dest, { ...ctx, warn }))
    return r
  }
  const part = new Array(req.files.length).fill(0)
  const report = () => ctx.progress(part.reduce((a, b) => a + b, 0) / part.length)
  let next = 0, done = 0
  const lane = async () => {
    for (let i = next++; i < req.files.length; i = next++) {
      const file = req.files[i]
      const c: Ctx = { signal: ctx.signal, warn, progress: (f) => { part[i] = Math.max(part[i], f); report() } }
      try {
        const kind = kindOf(file)
        const params = req.params.byKind?.[kind!] ?? req.params // mixed batches carry one set of settings per kind
        await add(file, await (kind === 'video' ? runVideo : runImage)(req.op, file, params, req.dest, c))
      } catch (e) {
        if (e instanceof Cancelled || ctx.signal.aborted) return
        r.errors.push({ src: file, message: explain(e) })
      }
      part[i] = 1; report(); onFile?.(++done)
    }
  }
  const video = req.files.some((f) => kindOf(f) === 'video')
  await Promise.all(Array.from({ length: video ? 1 : Math.min(3, Math.max(1, os.cpus().length >> 2)) }, lane))
  if (ctx.signal.aborted) { // a cancelled batch leaves nothing behind
    for (const o of r.outputs) await fs.rm(o.path, { force: true })
    throw new Cancelled()
  }
  return r
}

const CALLS: Record<string, (a: any, ctx: Ctx) => Promise<any>> = {
  probe: (a) => probeFile(a.path),
  job: (a, ctx) => runJob(a, ctx),
  meta: (a) => readMeta(a.path, a.kind, a.format),
  previewImage: (a) => previewImage(a.path),
  previewBg: (a, ctx) => previewBg(a.path, a.params, ctx),
  estimateImage: (a, ctx) => previewCompress(a.path, a.params, ctx),
  estimateVideo: (a, ctx) => estimateVideo(a.path, a.params, ctx),
  previewGif: (a, ctx) => previewGif(a.path, a.params, ctx),
  filmstrip: (a) => filmstrip(a.path, a.count),
  twitch: (a, ctx) => makeTwitch(a.path, a.look, ctx),
  twitchSave: (a, ctx) => saveTwitch(a.items, a.to, ctx),
  proxy: (a, ctx) => proxy(a.path, ctx),
}

// Runs as an Electron utility process: one message in per call, progress and one reply out.
const port = (process as any).parentPort
if (port) {
  const live = new Map<number, AbortController>()
  port.on('message', async ({ data }: any) => {
    if (data.cancel) return live.get(data.cancel)?.abort()
    const ac = new AbortController()
    live.set(data.id, ac)
    let last = 0
    const ctx: Ctx = {
      signal: ac.signal, warn: () => {},
      progress: (f) => { const now = Date.now(); if (now - last > 60 || f >= 1) { last = now; port.postMessage({ id: data.id, progress: f }) } },
    }
    try { port.postMessage({ id: data.id, ok: true, value: await CALLS[data.call](data.args, ctx) }) }
    catch (e) {
      if (!(e instanceof Cancelled)) console.error(e)
      port.postMessage({ id: data.id, ok: false, cancelled: e instanceof Cancelled, error: explain(e) })
    } finally { live.delete(data.id) }
  })
}
