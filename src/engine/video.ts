import { promises as fs } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type { Adjust, Destination, FileInfo } from '../shared/types'
import { FORMAT_EXT, canCopy, extOf, fmtSize } from '../shared/formats'
import { buildLut, sharpAmount } from '../shared/adjust'
import { FFMPEG, FFPROBE, TMP, UserError, check, produce, run, tmpFile, type Ctx } from './util'
import { writeVideoMeta } from './meta'
import { cropRect, targetSize } from './image'

export interface VSource {
  path: string; format: string; width: number; height: number; duration: number; fps: number
  vcodec: string; acodec?: string; acodecs: string[]; hdr: boolean; bitrate: number; size: number; vfr: boolean
  matrix?: string // how to read the colors when the file does not say
}

function container(ext: string, name: string) {
  if (name.includes('matroska')) return ext === 'webm' ? 'webm' : 'mkv'
  if (name.includes('mov')) return ext === 'mov' ? 'mov' : 'mp4'
  if (name.includes('avi')) return 'avi'
  return ext
}
const ratio = (s?: string) => { const [a, b] = (s ?? '').split('/').map(Number); return a && b ? a / b : 0 }

export async function probe(file: string): Promise<VSource> {
  await fs.access(file)
  const { out } = await run(FFPROBE, ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', file])
  const j = JSON.parse(out.toString('utf8'))
  const v = j.streams?.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!v) throw new UserError('There is no video track in this file.')
  if (!v.width || !v.height) throw new UserError('This file is damaged or uses a codec that FFmpeg cannot decode.')
  const a = j.streams.find((s: any) => s.codec_type === 'audio')
  const rot = Math.abs(v.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90
  const sar = ratio(v.sample_aspect_ratio?.replace(':', '/')) || 1
  const w = Math.round(v.width * sar), h = v.height
  let duration = parseFloat(j.format.duration ?? v.duration ?? '0')
  if (!duration) { // some WEBM recordings carry no duration: read through once to find it
    const r = await run(FFMPEG, ['-hide_banner', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'])
    const t = [...r.err.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].pop()
    if (t) duration = +t[1] * 3600 + +t[2] * 60 + +t[3]
  }
  // Many files do not say how their colors are stored. Chromium, which shows the preview, then goes by codec and height, while FFmpeg always
  // takes the rule for small old video, which shifts the colors of HD. Both have to read the same file the same way.
  const says = v.color_space && !['unknown', 'unspecified', 'reserved'].includes(v.color_space)
  const matrix = says || !/^(yuv|nv|p0)/.test(v.pix_fmt ?? '') ? undefined : ['vp9', 'av1'].includes(v.codec_name) || v.height >= 720 ? 'bt709' : 'smpte170m'
  const size = Number(j.format.size)
  const avg = ratio(v.avg_frame_rate), r = ratio(v.r_frame_rate)
  return {
    path: file, format: container(extOf(file), j.format.format_name), width: rot ? h : w, height: rot ? w : h, duration,
    fps: avg || r || 30, vfr: !!avg && !!r && Math.abs(avg - r) / r > 0.02, vcodec: v.codec_name, acodec: a?.codec_name,
    acodecs: j.streams.filter((s: any) => s.codec_type === 'audio').map((s: any) => s.codec_name ?? 'unknown'),
    hdr: ['smpte2084', 'arib-std-b67'].includes(v.color_transfer), size, bitrate: duration ? (size * 8) / duration : 0, matrix,
  }
}

const MUXER: Record<string, string> = { mp4: 'mp4', m4v: 'mp4', mov: 'mov', mkv: 'matroska', webm: 'webm', avi: 'avi', gif: 'gif' }
/** Containers NOVI writes; anything older is saved as MP4 when it has to be re-encoded. */
const outFormat = (s: VSource) => (MUXER[s.format] ? s.format : 'mp4')

interface Enc { format: string; codec?: string; quality?: number; vbitrate?: number; abitrate?: number; fps?: number; speed?: 'fast' | 'normal' }

const threads = String(Math.max(2, require('node:os').cpus().length - 2)) // leave room so the desktop stays responsive

function videoCodec(e: Enc): string[] {
  const def = e.format === 'webm' ? 'vp9' : e.format === 'avi' ? 'mpeg4' : 'h264'
  const codec = e.codec && e.codec !== 'auto' ? e.codec : def
  const q = e.quality ?? 80, rate = e.vbitrate ? ['-b:v', String(Math.round(e.vbitrate))] : null
  const map = (lo: number, hi: number) => String(Math.round(hi - (q / 100) * (hi - lo)))
  const preset = e.speed === 'fast' ? 'veryfast' : 'medium'
  switch (codec) {
    case 'h264': return ['-c:v', 'libx264', '-preset', preset, ...(rate ?? ['-crf', map(15, 40)]), '-pix_fmt', 'yuv420p']
    case 'hevc': return ['-c:v', 'libx265', '-preset', e.speed === 'fast' ? 'ultrafast' : 'fast', ...(rate ?? ['-crf', map(17, 42)]), '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error', ...(e.format === 'mkv' ? [] : ['-tag:v', 'hvc1'])]
    case 'vp9': return ['-c:v', 'libvpx-vp9', '-row-mt', '1', '-tile-columns', '2', '-deadline', 'good', '-cpu-used', e.speed === 'fast' ? '5' : '4', ...(rate ?? ['-crf', map(18, 54), '-b:v', '0']), '-pix_fmt', 'yuv420p']
    case 'av1': return ['-c:v', 'libsvtav1', '-preset', e.speed === 'fast' ? '10' : '8', ...(rate ?? ['-crf', map(20, 58)]), '-pix_fmt', 'yuv420p']
    case 'mpeg4': return ['-c:v', 'mpeg4', '-vtag', 'xvid', ...(rate ?? ['-q:v', map(2, 20)]), '-pix_fmt', 'yuv420p']
  }
  throw new UserError(`Unknown codec ${codec}.`)
}
const audioCodec = (e: Enc) => {
  const k = `${Math.round((e.abitrate ?? 160000) / 1000)}k`
  return e.format === 'webm' ? ['-c:a', 'libopus', '-b:a', k] : e.format === 'avi' ? ['-c:a', 'libmp3lame', '-b:a', k] : ['-c:a', 'aac', '-b:a', k]
}

/** The first step for every picture taken from a video: the right colors and square pixels. */
const upright = (s: VSource) => (s.matrix ? `setparams=colorspace=${s.matrix},` : '') + 'scale=iw*sar:ih,setsar=1'
const TONEMAP = 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p'

interface Job {
  pre?: string[]; extraInputs?: string[]; vf?: string[]; af?: string[]; complex?: (chain: string) => string
  enc?: Enc; copy?: boolean; noAudio?: boolean; duration?: number; post?: string[]; keepMeta?: boolean
}

async function ff(args: string[], duration: number, ctx: Ctx, from = 0, span = 1) {
  await fs.mkdir(TMP, { recursive: true })
  let acc = ''
  await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y', ...args], {
    signal: ctx.signal, cwd: TMP, // filter files are named relative to this folder, which avoids escaping drive letters
    onStdout: (s) => {
      acc = (acc + s).slice(-2000)
      const m = [...acc.matchAll(/out_time_us=(\d+)/g)].pop()
      if (m && duration > 0) ctx.progress(from + span * Math.min(1, +m[1] / 1e6 / duration))
    },
  })
}

async function render(s: VSource, j: Job, tmp: string, ctx: Ctx) {
  const e = j.enc ?? { format: outFormat(s) }
  const vf = [...(j.vf ?? [])]
  if (!j.copy) {
    if (s.hdr) { vf.unshift(TONEMAP); ctx.warn('This HDR video was converted to standard dynamic range.') }
    vf.unshift(upright(s))
    vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709') // 4:2:0 needs even sides
  }
  const inputs = [...(j.pre ?? []), '-i', s.path, ...(j.extraInputs ?? [])]
  const complex = j.complex && !j.copy
  const filters = j.copy ? [] : complex ? ['-filter_complex', j.complex!(vf.join(','))] : ['-vf', vf.join(',')]
  const maps = ['-map', complex ? '[out]' : '0:v:0', ...(j.noAudio ? ['-an'] : ['-map', '0:a?'])]
  const codec = j.copy ? ['-c', 'copy'] : [...videoCodec(e), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-threads', threads, ...(j.noAudio ? [] : [...(j.af?.length ? ['-af', j.af.join(',')] : []), ...audioCodec(e)])]
  const tail = [...(j.post ?? []), '-map_metadata', '0', ...(['mp4', 'mov'].includes(e.format) ? ['-movflags', '+faststart'] : []), '-max_muxing_queue_size', '4096', '-f', MUXER[e.format], tmp]
  const dur = j.duration ?? s.duration
  if (e.vbitrate && !j.copy && ['h264', 'vp9', undefined, 'auto'].includes(e.codec) && e.format !== 'avi') {
    // Two passes land much closer to a requested size than one.
    const log = await tmpFile('log')
    try {
      const v = ['-map', complex ? '[out]' : '0:v:0', '-an', ...codec.slice(0, codec.indexOf('-threads') + 2)]
      await ff([...inputs, ...filters, ...v, '-pass', '1', '-passlogfile', log, '-f', 'null', 'NUL'], dur, ctx, 0, 0.45)
      await ff([...inputs, ...filters, ...maps, ...codec, '-pass', '2', '-passlogfile', log, ...tail], dur, ctx, 0.45, 0.55)
    } finally {
      const dir = path.dirname(log)
      for (const f of await fs.readdir(dir)) if (f.startsWith(path.basename(log))) await fs.rm(path.join(dir, f), { force: true })
    }
  } else await ff([...inputs, ...filters, ...maps, ...codec, ...tail], dur, ctx)
}

type Op = (s: VSource, p: any, dest: Destination, ctx: Ctx) => Promise<string>
const reencode = (suffix: string, job: (s: VSource, p: any) => Job | Promise<Job>): Op => async (s, p, dest, ctx) => {
  const j = await job(s, p)
  const enc: Enc = { quality: 82, ...j.enc, format: j.enc?.format ?? outFormat(s) }
  return produce(s.path, dest, suffix, enc.format, (tmp) => render(s, { ...j, enc }, tmp, ctx))
}

const trim: Op = async (s, p, dest, ctx) => {
  const start = Math.max(0, p.start), end = Math.min(s.duration, p.end)
  if (!(end - start >= 0.04)) throw new UserError('The end must come after the start.')
  const copy = !!p.fast && !!MUXER[s.format]
  const enc: Enc = { format: outFormat(s), quality: 88 }
  if (copy) ctx.warn('Cut without re-encoding, so the start snaps to the nearest keyframe.')
  return produce(s.path, dest, 'trimmed', enc.format, (tmp) =>
    render(s, { copy, enc, pre: ['-ss', start.toFixed(3)], post: ['-t', (end - start).toFixed(3), ...(copy ? ['-avoid_negative_ts', 'make_zero'] : [])], duration: end - start }, tmp, ctx))
}

const resize = reencode('resized', (s, p) => {
  const t = targetSize(s.width, s.height, p)
  if (Math.max(t.width, t.height) > 8192) throw new UserError('Video can be at most 8192 pixels on a side.')
  const ev = (v: number) => Math.max(16, 2 * Math.round(v / 2))
  return { vf: [`scale=${ev(t.width)}:${ev(t.height)}:flags=lanczos,setsar=1`] }
})

const crop = reencode('cropped', (s, p) => {
  const r = cropRect(s.width, s.height, p, true)
  if (r.width < 16 || r.height < 16) throw new UserError('The cropped area is too small for video (at least 16 by 16).')
  return { vf: [`crop=${r.width}:${r.height}:${r.left}:${r.top}:exact=1`] }
})

const compressEnc = (s: VSource, p: any): { enc: Enc; vf: string[] } => {
  const format = p.codec === 'vp9' && !['webm', 'mkv'].includes(s.format) ? 'webm' : p.codec && p.codec !== 'vp9' && ['webm', 'avi'].includes(s.format) && p.codec !== 'auto' ? 'mp4' : p.codec === 'av1' && s.format === 'mov' ? 'mp4' : outFormat(s) // MOV cannot hold AV1
  const abitrate = p.abitrate ?? 128000
  let vbitrate = p.vbitrate
  if (p.targetBytes) {
    vbitrate = (p.targetBytes * 8 * 0.97) / s.duration - (s.acodec ? abitrate : 0)
    if (vbitrate < 40000) throw new UserError(`${fmtSize(p.targetBytes)} is too small for ${Math.round(s.duration)} seconds of video. Raise the target or trim it first.`)
  }
  const h = Math.min(s.width, s.height)
  const vf = p.maxHeight && h > p.maxHeight ? [s.width >= s.height ? `scale=-2:${p.maxHeight}` : `scale=${p.maxHeight}:-2`] : []
  return { enc: { format, codec: p.codec, quality: p.quality, vbitrate, abitrate }, vf }
}

const compress: Op = async (s, p, dest, ctx) => {
  const { enc, vf } = compressEnc(s, p)
  return produce(s.path, dest, 'compressed', enc.format, async (tmp) => {
    await render(s, { enc, vf }, tmp, ctx)
    const after = (await fs.stat(tmp)).size
    if (after >= s.size) throw new UserError(`Already compact: this setting gives ${fmtSize(after)}, and the original is ${fmtSize(s.size)}. Lower the quality or the resolution.`)
  })
}

/** Encodes three short samples with the real settings and scales up. */
export async function estimateVideo(file: string, p: any, ctx: Ctx) {
  const s = await probe(file)
  const { enc, vf } = compressEnc(s, p)
  if (enc.vbitrate) return { size: Math.round(((enc.vbitrate + (s.acodec ? enc.abitrate! : 0)) * s.duration) / 8 * 1.01) }
  const each = Math.min(1.5, s.duration / 3), at = s.duration <= 5 ? [0] : [0.15, 0.5, 0.8].map((f) => f * s.duration)
  const len = s.duration <= 5 ? s.duration : each
  let bytes = 0
  for (const t of at) {
    const tmp = await tmpFile(enc.format)
    try {
      await render(s, { enc, vf, pre: ['-ss', t.toFixed(3)], post: ['-t', len.toFixed(3)], duration: len }, tmp, { ...ctx, warn: () => {}, progress: () => {} })
      bytes += (await fs.stat(tmp)).size
    } finally { await fs.rm(tmp, { force: true }) }
  }
  return { size: Math.round((bytes / (at.length * len)) * s.duration) }
}

export interface GifParams { start?: number; end?: number; width: number; fps: number; speed?: number; play?: 'forward' | 'backward' | 'boomerang'; loop?: boolean; colors?: number }

function gifPlan(s: VSource, p: GifParams) {
  const start = Math.max(0, p.start ?? 0), end = Math.min(s.duration, p.end ?? s.duration), speed = Math.min(16, Math.max(0.1, p.speed ?? 1))
  if (!(end - start >= 0.04)) throw new UserError('The end must come after the start.')
  const width = Math.max(16, Math.round(Math.min(p.width, s.width))), height = Math.max(1, Math.round((width * s.height) / s.width))
  const fps = Math.max(1, Math.min(p.fps, 50, s.fps * speed)) // slowing down cannot invent frames
  const once = Math.max(1, Math.round(((end - start) / speed) * fps)), play = p.play === 'boomerang' && once < 4 ? 'forward' : p.play ?? 'forward'
  const frames = play === 'boomerang' ? once * 2 - 2 : once
  return { start, end, speed, width, height, fps, play, frames, duration: frames / fps }
}

/** Two passes, first the colors and then the picture, so a long video never has to sit in memory. */
async function makeGif(s: VSource, p: GifParams, tmp: string, ctx: Ctx) {
  const g = gifPlan(s, p)
  // Only playing backwards has to hold every frame at once.
  if (g.play !== 'forward' && g.frames * g.width * g.height * 1.5 > 1.5e9) throw new UserError('That is too much to play backwards. Pick a shorter part or a smaller size.')
  const input = ['-ss', g.start.toFixed(3), '-t', (g.end - g.start).toFixed(3), '-i', s.path]
  const base = `${upright(s)},${s.hdr ? TONEMAP + ',' : ''}setpts=(PTS-STARTPTS)/${g.speed},fps=${g.fps.toFixed(3)},scale=${g.width}:${g.height}:flags=lanczos`
  const moves = { forward: '', backward: ',reverse', boomerang: ',split[f][r];[r]trim=start_frame=1,setpts=PTS-STARTPTS,reverse,trim=start_frame=1,setpts=PTS-STARTPTS[b];[f][b]concat=n=2:v=1' }[g.play]
  const palette = await tmpFile('png')
  try {
    await ff([...input, '-map', '0:v:0', '-vf', `${base},palettegen=max_colors=${Math.max(8, Math.min(256, p.colors ?? 256))}:stats_mode=diff`, '-frames:v', '1', '-f', 'image2', '-update', '1', palette], 0, ctx)
    ctx.progress(0.4)
    await ff([...input, '-i', palette, '-filter_complex', `[0:v:0]${base}${moves}[v];[v][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle[out]`, '-map', '[out]', '-an', '-loop', p.loop === false ? '-1' : '0', '-f', 'gif', tmp], g.duration, ctx, 0.4, 0.6)
  } finally { await fs.rm(palette, { force: true }) }
}

const gif: Op = (s, p, dest, ctx) => produce(s.path, dest, '', 'gif', (tmp) => makeGif(s, p, tmp, ctx))

let shownGif = ''
/** The real GIF and its size. A very large one is only measured, from three short samples. */
export async function previewGif(file: string, p: GifParams, ctx: Ctx): Promise<{ width: number; height: number; frames: number; duration: number; size: number; preview?: string }> {
  const s = await probe(file), g = gifPlan(s, p), about = { width: g.width, height: g.height, frames: g.frames, duration: g.duration }, c = { ...ctx, warn: () => {} }
  const make = async (q: GifParams) => { const f = await tmpFile('gif'); try { await makeGif(s, q, f, c); return { f, size: (await fs.stat(f)).size } } catch (e) { await fs.rm(f, { force: true }); throw e } }
  if (g.frames * g.width * g.height <= 2.5e8) {
    const r = await make(p)
    if (shownGif) await fs.rm(shownGif, { force: true }).catch(() => {})
    shownGif = r.f
    return { ...about, size: r.size, preview: r.f }
  }
  const len = Math.min(0.8, (g.end - g.start) / 3)
  let bytes = 0
  for (const at of [0.1, 0.45, 0.8]) { const from = g.start + at * (g.end - g.start), r = await make({ ...p, play: 'forward', start: from, end: from + len }); bytes += r.size; await fs.rm(r.f, { force: true }) }
  return { ...about, size: Math.round((bytes / (3 * len)) * (g.end - g.start) * (g.play === 'boomerang' ? 2 : 1)) }
}

const convert: Op = async (s, p, dest, ctx) => {
  const format: string = p.format
  if (format === 'gif') {
    if (s.duration > 60) ctx.warn('GIF files grow quickly. Trim long videos first for a usable size.')
    return produce(s.path, dest, '', 'gif', (tmp) => makeGif(s, { fps: p.fps ?? 15, width: p.width ?? 640 }, tmp, ctx))
  }
  // Same codecs, new container: copying is instant and loses nothing.
  const copy = (!p.codec || p.codec === 'auto') && canCopy(format, s.vcodec, s.acodecs)
  return produce(s.path, dest, '', FORMAT_EXT[format] ?? format, (tmp) =>
    render(s, { copy, enc: { format, codec: p.codec, quality: p.quality ?? 82, abitrate: 192000 }, post: copy && s.vcodec === 'hevc' && format !== 'mkv' ? ['-tag:v', 'hvc1'] : [] }, tmp, ctx))
}

const extract: Op = async (s, p, dest, ctx) => {
  if (p.what === 'frame') {
    const t = Math.min(Math.max(0, p.time ?? 0), Math.max(0, s.duration - 1 / s.fps))
    const fmt = p.format ?? 'png'
    const vf = [upright(s), ...(s.hdr ? [TONEMAP] : [])].join(',')
    let out = Buffer.alloc(0)
    for (const back of [0, 0.15, 0.6, 2]) { // the audio track can outlast the last picture
      const r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, t - back).toFixed(3), '-i', s.path, '-frames:v', '1', '-vf', vf, '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { signal: ctx.signal })
      out = Buffer.from(r.out)
      if (out.length) break
    }
    if (!out.length) throw new UserError('There is no frame at that time.')
    const img = sharp(out)
    const data = await (fmt === 'jpeg' ? img.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }) : fmt === 'webp' ? img.webp({ quality: 95 }) : img.png()).toBuffer()
    const stamp = `frame-${Math.floor(t / 60)}m${(t % 60).toFixed(2).padStart(5, '0').replace('.', 's')}`
    return produce(s.path, dest, stamp, FORMAT_EXT[fmt] ?? fmt, (tmp) => fs.writeFile(tmp, data))
  }
  if (!s.acodec) throw new UserError('This video has no audio track to extract.')
  const A: Record<string, string[]> = {
    mp3: ['-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3'],
    m4a: [...(s.acodec === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']), '-f', 'ipod'],
    wav: ['-c:a', 'pcm_s16le', '-f', 'wav'], flac: ['-c:a', 'flac', '-f', 'flac'], opus: ['-c:a', 'libopus', '-b:a', '128k', '-f', 'opus'],
  }
  const fmt = p.format ?? 'mp3'
  return produce(s.path, dest, 'audio', fmt, (tmp) => ff(['-i', s.path, '-map', '0:a:0', '-vn', ...A[fmt], tmp], s.duration, ctx))
}

async function lutFile(a: Adjust) {
  const n = 33, t = buildLut(a, n), rows = [`LUT_3D_SIZE ${n}`]
  for (let i = 0; i < t.length; i += 3) rows.push(`${t[i].toFixed(5)} ${t[i + 1].toFixed(5)} ${t[i + 2].toFixed(5)}`)
  const f = await tmpFile('cube')
  await fs.writeFile(f, rows.join('\n') + '\n')
  return f
}

const edit: Op = async (s, p, dest, ctx) => {
  const cube = await lutFile(p)
  try {
    const k = sharpAmount(p)
    const vf = [...(k ? [`unsharp=5:5:${Math.max(-1, Math.min(1.8, k)).toFixed(2)}:5:5:0`] : []), 'format=gbrp', `lut3d=file=${path.basename(cube)}:interp=tetrahedral`]
    return await produce(s.path, dest, 'edited', outFormat(s), (tmp) => render(s, { vf, enc: { format: outFormat(s), quality: 85 } }, tmp, ctx))
  } finally { await fs.rm(cube, { force: true }) }
}

export interface OverlayLayer { png: Uint8Array; start: number; end: number }

const annotate: Op = async (s, p, dest, ctx) => {
  const layers: OverlayLayer[] = p.layers?.[s.path] ?? []
  if (!layers.length) throw new UserError('Draw something first.')
  const files: string[] = []
  try {
    for (const l of layers) { const f = await tmpFile('png'); await fs.writeFile(f, l.png); files.push(f) }
    const complex = (chain: string) => {
      const parts = chain.split(','), last = parts.pop()! // overlays go on before the final even-size scale
      let g = `[0:v:0]${parts.join(',')}[b0]`
      layers.forEach((l, i) => { g += `;[${i + 1}:v]scale=${s.width}:${s.height}[o${i}];[b${i}][o${i}]overlay=0:0:format=auto:enable='between(t,${l.start.toFixed(3)},${l.end.toFixed(3)})'[b${i + 1}]` })
      return `${g};[b${layers.length}]${last}[out]`
    }
    return await produce(s.path, dest, 'annotated', outFormat(s), (tmp) =>
      render(s, { complex, extraInputs: files.flatMap((f) => ['-i', f]), enc: { format: outFormat(s), quality: 85 } }, tmp, ctx))
  } finally { for (const f of files) await fs.rm(f, { force: true }) }
}

const metadata: Op = async (s, p, dest, ctx) => {
  const format = outFormat(s)
  if (!MUXER[s.format]) throw new UserError(`NOVI cannot rewrite metadata in .${extOf(s.path)} files. Convert to MP4 or MKV first.`)
  return produce(s.path, dest, p.remove === 'all' ? 'clean' : 'metadata', extOf(s.path), (tmp) => writeVideoMeta(s.path, tmp, p, MUXER[format], ctx))
}

function atempo(f: number) { const a: string[] = []; while (f > 2) { a.push('atempo=2'); f /= 2 } while (f < 0.5) { a.push('atempo=0.5'); f *= 2 } a.push(`atempo=${f.toFixed(5)}`); return a }

const speed: Op = async (s, p, dest, ctx) => {
  const f = Number(p.factor)
  if (!(f >= 0.1 && f <= 16)) throw new UserError('Speed must be between 0.1x and 16x.')
  const af = p.keepPitch === false ? [`aresample=48000,asetrate=${Math.round(48000 * f)},aresample=48000`] : atempo(f)
  return produce(s.path, dest, `${f}x`, outFormat(s), (tmp) =>
    render(s, { vf: [`setpts=(PTS-STARTPTS)/${f}`, `fps=${Math.min(120, s.fps).toFixed(3)}`], af, noAudio: !!p.mute, duration: s.duration / f, enc: { format: outFormat(s), quality: 85 } }, tmp, ctx))
}

const ROT: Record<string, string[]> = { right: ['transpose=1'], left: ['transpose=2'], half: ['hflip', 'vflip'], fliph: ['hflip'], flipv: ['vflip'] }
const rotate = reencode('rotated', (_s, p) => {
  const vf = (p.steps as string[]).flatMap((k) => ROT[k] ?? [])
  if (!vf.length) throw new UserError('Choose a rotation or a flip.')
  return { vf, enc: { format: outFormat(_s), quality: 86 } }
})

const mute: Op = async (s, _p, dest, ctx) => {
  if (!s.acodec) throw new UserError('This video has no audio track, so there is nothing to remove.')
  const copy = !!MUXER[s.format]
  return produce(s.path, dest, 'muted', copy ? extOf(s.path) : 'mp4', (tmp) => render(s, { copy, noAudio: true, enc: { format: outFormat(s) } }, tmp, ctx))
}

const OPS: Record<string, Op> = { edit, trim, gif, resize, compress, crop, convert, extract, annotate, metadata, speed, rotate, mute }

export async function runVideo(op: string, file: string, params: any, dest: Destination, ctx: Ctx) {
  const f = OPS[op]
  if (!f) throw new UserError(`${op} is not available for videos.`)
  check(ctx)
  return f(await probe(file), params, dest, ctx)
}

async function grab(s: VSource, t: number, w: number) {
  const { out } = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', s.path, '-frames:v', '1', '-vf', `${upright(s)}${s.hdr ? ',' + TONEMAP : ''},scale=${w}:-2:out_color_matrix=bt601:out_range=full`, '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2pipe', 'pipe:1'])
  return out
}

export async function probeVideo(file: string): Promise<Omit<FileInfo, 'id' | 'path' | 'name' | 'kind' | 'size'>> {
  const s = await probe(file)
  let out = await grab(s, Math.min(s.duration * 0.1, 10), 480)
  if (!out.length) out = await grab(s, 0, 480)
  return { format: s.format, width: s.width, height: s.height, duration: s.duration, fps: s.fps, vcodec: s.vcodec, acodec: s.acodec, acodecs: s.acodecs, hdr: s.hdr, thumb: out.length ? 'data:image/jpeg;base64,' + out.toString('base64') : undefined }
}

/** Evenly spaced frames for the timeline. */
export async function filmstrip(file: string, count: number) {
  const s = await probe(file)
  const frames = new Array<string>(count)
  let next = 0
  await Promise.all([0, 1, 2].map(async () => {
    for (let i = next++; i < count; i = next++) {
      const b = await grab(s, ((i + 0.5) / count) * s.duration, 120).catch(() => Buffer.alloc(0))
      frames[i] = b.length ? 'data:image/jpeg;base64,' + b.toString('base64') : ''
    }
  }))
  return frames
}

/** A small H.264 copy for previewing codecs the window cannot play itself. */
export async function proxy(file: string, ctx: Ctx) {
  const s = await probe(file), out = await tmpFile('mp4')
  const vf = `${upright(s)}${s.hdr ? ',' + TONEMAP : ''},scale='if(gt(iw,ih),min(960,iw),-2)':'if(gt(iw,ih),-2,min(960,ih))',scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709`
  try { await ff(['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-g', '30', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4', out], s.duration, ctx) }
  catch (e) { await fs.rm(out, { force: true }); throw e }
  return out
}
