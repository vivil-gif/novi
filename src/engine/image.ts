import { promises as fs } from 'node:fs'
import sharp, { type Sharp, type OverlayOptions } from 'sharp'
import { PDFDocument } from 'pdf-lib'
import type { Destination, FileInfo, Rect } from '../shared/types'
import { ALPHA_FORMATS, FORMAT_EXT, extOf, fmtSize } from '../shared/formats'
import { applyAdjust, sharpAmount } from '../shared/adjust'
import { FFMPEG, UserError, check, produce, run, tmpFile, type Ctx } from './util'
import { decodeHeic, encodeHeic } from './heic'
import { copyMeta, readMeta, writeImageMeta } from './meta'
import { subjectMask } from './cutout'

sharp.cache(false) // batches of large photos should not accumulate in memory
const LIMIT = 400e6
const ROLL = 2e9 // pixels in all frames of a moving picture together

export function sniff(b: Buffer): string | null {
  const s = (a: number, e: number) => b.toString('latin1', a, e)
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg'
  if (s(1, 4) === 'PNG') return 'png'
  if (s(0, 3) === 'GIF') return 'gif'
  if (s(0, 2) === 'BM') return 'bmp'
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp'
  if (['II*\0', 'MM\0*', 'II+\0', 'MM\0+'].includes(s(0, 4))) return 'tiff'
  if (s(4, 8) === 'ftyp') {
    const brands = s(8, Math.min(b.length, b.readUInt32BE(0)))
    if (/avi[fs]/.test(brands)) return 'avif'
    if (/hei[cxms]|hev[cx]|mif1/.test(brands)) return 'heic'
  }
  return null
}

export interface Source {
  path: string; format: string; width: number; height: number; hasAlpha: boolean; pages: number
  /** A fresh pipeline: upright and ready for sRGB output. animated keeps every frame. */
  open: (animated?: boolean) => Sharp
}

export async function load(file: string): Promise<Source> {
  const fh = await fs.open(file, 'r')
  const head = Buffer.alloc(64)
  try { await fh.read(head, 0, 64, 0) } finally { await fh.close() }
  const format = sniff(head)
  if (!format) throw new UserError('This file is damaged or is not an image NOVI can read.')

  if (format === 'heic') {
    const buf = await fs.readFile(file)
    const d = await decodeHeic(buf)
    const raw = { raw: { width: d.width, height: d.height, channels: 4 as const }, limitInputPixels: LIMIT }
    const icc = extractIcc(buf)
    let data: Buffer = d.data
    if (icc) data = await toSrgb(d.data, d.width, d.height, icc) // iPhone photos are Display P3
    return { path: file, format, width: d.width, height: d.height, hasAlpha: d.hasAlpha, pages: 1, open: () => (d.hasAlpha ? sharp(data, raw) : sharp(data, raw).removeAlpha()) }
  }
  let input: string | Buffer = file
  if (format === 'bmp')
    input = (await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'bmp_pipe', '-i', file, '-frames:v', '1', '-c:v', 'png', '-compression_level', '1', '-f', 'image2pipe', 'pipe:1'])).out
  const opts = { limitInputPixels: LIMIT, failOn: 'error' as const }
  const m = await sharp(input, opts).metadata()
  const swap = (m.orientation ?? 1) >= 5
  let hasAlpha = !!m.hasAlpha
  if (hasAlpha && m.width * m.height < 60e6) hasAlpha = !(await sharp(input, opts).stats()).isOpaque
  const h = m.pageHeight ?? m.height
  return {
    path: file, format, hasAlpha, pages: format === 'tiff' ? 1 : m.pages ?? 1,
    width: swap ? h : m.width, height: swap ? m.width : h,
    open: (animated) => {
      const s = sharp(input, animated && (m.pages ?? 1) > 1 ? { ...opts, animated: true, limitInputPixels: ROLL } : opts)
      return animated && (m.pages ?? 1) > 1 ? s : hasAlpha ? s.autoOrient() : s.autoOrient().removeAlpha()
    },
  }
}

function extractIcc(b: Buffer): Buffer | null {
  const i = b.subarray(0, 1 << 16).indexOf('colrprof')
  return i < 4 ? null : b.subarray(i + 8, i - 4 + b.readUInt32BE(i - 4))
}

export async function toSrgb(rgba: Buffer, width: number, height: number, icc: Buffer) {
  try {
    // An uncompressed TIFF is the cheapest container that lets libvips see the source profile.
    const tif = tiffWithProfile(rgba, width, height, icc)
    return await sharp(tif, { limitInputPixels: LIMIT }).toColourspace('srgb').ensureAlpha().raw().toBuffer()
  } catch { return rgba } // unusual profile: keep the pixels as they are
}

function tiffWithProfile(rgba: Buffer, w: number, h: number, icc: Buffer) {
  const tags: [number, number, number, number][] = []
  const n = 12, dataAt = 8 + 2 + n * 12 + 4 + 8
  const bitsAt = 8 + 2 + n * 12 + 4, iccAt = dataAt + rgba.length
  tags.push([256, 4, 1, w], [257, 4, 1, h], [258, 3, 4, bitsAt], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, dataAt], [277, 3, 1, 4],
    [278, 4, 1, h], [279, 4, 1, rgba.length], [284, 3, 1, 1], [338, 3, 1, 2], [34675, 7, icc.length, iccAt])
  const head = Buffer.alloc(dataAt)
  head.write('II*\0', 0, 'latin1'); head.writeUInt32LE(8, 4); head.writeUInt16LE(n, 8)
  tags.forEach(([t, ty, c, v], i) => { const o = 10 + i * 12; head.writeUInt16LE(t, o); head.writeUInt16LE(ty, o + 2); head.writeUInt32LE(c, o + 4); head.writeUInt32LE(v, o + 8) })
  for (let i = 0; i < 4; i++) head.writeUInt16LE(8, bitsAt + i * 2)
  return Buffer.concat([head, rgba, icc])
}

export interface SaveOpts { format: string; quality?: number; lossless?: boolean; matte?: string; small?: boolean; animated?: boolean }

/** Encodes a pipeline into the target format and returns the bytes. */
export async function encode(img: Sharp, o: SaveOpts, hasAlpha: boolean, ctx: Ctx): Promise<Buffer> {
  const q = Math.round(o.quality ?? 90)
  if (hasAlpha && !ALPHA_FORMATS.includes(o.format)) {
    img = sharp(await img.png({ compressionLevel: 1 }).toBuffer(), { limitInputPixels: LIMIT }).flatten({ background: o.matte ?? '#ffffff' })
    hasAlpha = false
    ctx.warn(`${o.format.toUpperCase()} cannot store transparency, so clear areas were filled with ${(o.matte ?? '#ffffff').toLowerCase() === '#ffffff' ? 'white' : o.matte}.`)
  }
  check(ctx)
  switch (o.format) {
    case 'jpeg': return img.jpeg({ quality: q, mozjpeg: !!o.small, chromaSubsampling: q >= 90 ? '4:4:4' : '4:2:0' }).toBuffer()
    case 'png': return (o.small ? img.png({ palette: true, quality: q, effort: 8, compressionLevel: 9 }) : img.png({ compressionLevel: 8 })).toBuffer()
    case 'webp': return img.webp({ quality: q, lossless: o.lossless, smartSubsample: q >= 90, effort: 4 }).toBuffer()
    case 'avif': return img.avif({ quality: Math.max(1, q - 15), lossless: o.lossless, effort: 3, chromaSubsampling: q >= 95 ? '4:4:4' : '4:2:0' }).toBuffer()
    case 'tiff': return o.small ? img.tiff({ compression: 'jpeg', quality: q }).toBuffer() : img.tiff({ compression: 'deflate', predictor: 'horizontal' }).toBuffer()
    case 'gif': return img.gif({ effort: 7, colours: o.small ? Math.max(8, Math.round((q / 100) * 256)) : 256 }).toBuffer()
    case 'bmp': { const { data, info } = await rgb(img); return encodeBmp(data, info.width, info.height) }
    case 'heic': {
      const { data, info } = await img.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      return encodeHeic(data, info.width, info.height, o.lossless ? 100 : q, hasAlpha, ctx.signal)
    }
    case 'pdf': return toPdf([await img.jpeg({ quality: q, chromaSubsampling: q >= 90 ? '4:4:4' : '4:2:0' }).toBuffer()])
  }
  throw new UserError(`${o.format} is not an output format NOVI supports.`)
}
const rgb = (img: Sharp) => img.toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })

function encodeBmp(px: Buffer, w: number, h: number) {
  const row = (w * 3 + 3) & ~3, out = Buffer.alloc(54 + row * h)
  out.write('BM'); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14)
  out.writeInt32LE(w, 18); out.writeInt32LE(h, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28)
  out.writeUInt32LE(row * h, 34); out.writeInt32LE(3780, 38); out.writeInt32LE(3780, 42)
  for (let y = 0; y < h; y++) for (let x = 0, s = y * w * 3, d = 54 + (h - 1 - y) * row; x < w; x++, s += 3, d += 3) {
    out[d] = px[s + 2]; out[d + 1] = px[s + 1]; out[d + 2] = px[s]
  }
  return out
}

async function toPdf(jpegs: Buffer[]) {
  const doc = await PDFDocument.create()
  doc.setProducer('NOVI'); doc.setCreator('NOVI')
  for (const j of jpegs) {
    const im = await doc.embedJpg(j)
    const k = Math.min(0.75, 14400 / Math.max(im.width, im.height)) // 96 dpi; Acrobat caps pages at 14400 pt
    doc.addPage([im.width * k, im.height * k]).drawImage(im, { x: 0, y: 0, width: im.width * k, height: im.height * k })
  }
  return Buffer.from(await doc.save())
}

const extFor = (src: Source, format: string) =>
  format === src.format && extOf(src.path) && !['jfif'].includes(extOf(src.path)) && sameFamily(extOf(src.path), format) ? extOf(src.path) : FORMAT_EXT[format] ?? format
const sameFamily = (ext: string, f: string) => ext === f || (f === 'jpeg' && ext === 'jpg') || (f === 'tiff' && ext === 'tif') || (f === 'heic' && ext === 'heif')

async function save(src: Source, dest: Destination, suffix: string, format: string, data: Buffer, keepMeta: boolean, ctx: Ctx) {
  return produce(src.path, dest, suffix, extFor(src, format), async (tmp) => {
    await fs.writeFile(tmp, data)
    if (keepMeta && !['bmp', 'gif', 'pdf'].includes(format) && src.format !== 'bmp')
      await copyMeta(src.path, tmp, ctx.signal).catch((e) => { check(ctx); ctx.warn('Some camera metadata could not be carried over.'); return e })
    check(ctx)
  })
}

const anim = (s: Source, format: string) => s.pages > 1 && ['gif', 'webp'].includes(format)
const noteFrames = (s: Source, format: string, ctx: Ctx) => { if (s.pages > 1 && !anim(s, format)) ctx.warn('Only the first frame of this animation was used.') }

// ---------------------------------------------------------------- operations

type Op = (src: Source, p: any, dest: Destination, ctx: Ctx) => Promise<string>

const edit: Op = async (src, p, dest, ctx) => {
  noteFrames(src, '', ctx)
  const { data, info } = await src.open().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  let blur: Buffer | undefined
  if (sharpAmount(p)) blur = await sharp(data, { raw: info as any, limitInputPixels: LIMIT }).blur(Math.max(0.7, Math.max(info.width, info.height) / 1600)).raw().toBuffer()
  ctx.progress(0.3); check(ctx)
  let px: Uint8Array = data, ch: number = info.channels
  if (ch < 3) { const g = await sharp(data, { raw: info as any, limitInputPixels: LIMIT }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }); px = g.data; ch = g.info.channels; blur = undefined }
  applyAdjust(px, ch, p, blur)
  ctx.progress(0.6)
  const out = await encode(sharp(px, { raw: { width: info.width, height: info.height, channels: ch as any }, limitInputPixels: LIMIT }), { format: src.format, quality: 92 }, src.hasAlpha, ctx)
  return save(src, dest, 'edited', src.format, out, true, ctx)
}

export function targetSize(w: number, h: number, p: any): { width: number; height: number } {
  let W: number, H: number
  if (p.mode === 'percent') { W = w * p.percent / 100; H = h * p.percent / 100 }
  else if (!p.lock && p.width && p.height) { W = p.width; H = p.height }
  else {
    const k = Math.min(p.width ? p.width / w : Infinity, p.height ? p.height / h : Infinity)
    if (!isFinite(k)) throw new UserError('Enter a width or a height.')
    W = w * k; H = h * k
  }
  return { width: Math.max(1, Math.round(W)), height: Math.max(1, Math.round(H)) }
}

const resize: Op = async (src, p, dest, ctx) => {
  const t = targetSize(src.width, src.height, p)
  if (t.width * t.height > LIMIT || Math.max(t.width, t.height) > 60000) throw new UserError('That size is too large. Keep the result under 400 megapixels.')
  noteFrames(src, src.format, ctx)
  const a = anim(src, src.format)
  const out = await encode(src.open(a).resize(t.width, t.height, { fit: 'fill', kernel: 'lanczos3' }), { format: src.format, quality: 92, animated: a }, src.hasAlpha, ctx)
  return save(src, dest, `${t.width}x${t.height}`, src.format, out, true, ctx)
}

/** In a batch, a locked aspect ratio wins over the exact rectangle so every photo gets the same shape. */
export function cropRect(w: number, h: number, p: { rect: Rect; ratio?: number | null }, even = false) {
  let { x, y, w: rw, h: rh } = p.rect
  let W = rw * w, H = rh * h
  if (p.ratio && Math.abs(W / H - p.ratio) > 0.02) {
    const cx = (x + rw / 2) * w, cy = (y + rh / 2) * h
    if (W / H > p.ratio) W = H * p.ratio; else H = W / p.ratio
    x = (cx - W / 2) / w; y = (cy - H / 2) / h
  }
  const snap = (v: number) => (even ? 2 * Math.round(v / 2) : Math.round(v))
  const width = Math.min(even ? w & ~1 : w, Math.max(even ? 2 : 1, snap(W))), height = Math.min(even ? h & ~1 : h, Math.max(even ? 2 : 1, snap(H)))
  return { left: Math.min(w - width, Math.max(0, Math.round(x * w))), top: Math.min(h - height, Math.max(0, Math.round(y * h))), width, height }
}

const crop: Op = async (src, p, dest, ctx) => {
  noteFrames(src, src.format, ctx)
  const r = cropRect(src.width, src.height, p), a = anim(src, src.format)
  const out = await encode(src.open(a).extract(r), { format: src.format, quality: 92, animated: a }, src.hasAlpha, ctx)
  return save(src, dest, 'cropped', src.format, out, true, ctx)
}

async function compressed(src: Source, p: any, ctx: Ctx): Promise<{ data: Buffer; format: string; quality: number }> {
  let format: string = !p.format || p.format === 'keep' ? src.format : p.format
  if (format === 'bmp') { format = src.hasAlpha ? 'webp' : 'jpeg'; ctx.warn(`BMP has no compression, so the result is ${format.toUpperCase()}.`) }
  noteFrames(src, format, ctx)
  const a = anim(src, format)
  const at = (quality: number) => {
    let img = src.open(a)
    if (p.maxEdge && Math.max(src.width, src.height) > p.maxEdge) { const t = targetSize(src.width, src.height, { lock: true, width: p.maxEdge, height: p.maxEdge }); img = img.resize(t.width, t.height) }
    return encode(img, { format, quality, small: true, animated: a }, src.hasAlpha, ctx)
  }
  if (p.targetBytes) {
    let lo = 1, hi = 95, best: { data: Buffer; quality: number } | null = null
    for (let i = 0; i < 7 && lo <= hi; i++) {
      const mid = (lo + hi) >> 1, data = await at(mid)
      ctx.progress((i + 1) / 8)
      if (data.length <= p.targetBytes) { best = { data, quality: mid }; lo = mid + 1 } else hi = mid - 1
    }
    if (!best) throw new UserError(`Even at the lowest quality this image is larger than ${fmtSize(p.targetBytes)}. Set a smaller maximum size in pixels, or pick WEBP or AVIF.`)
    return { ...best, format }
  }
  return { data: await at(p.quality), format, quality: p.quality }
}

const compress: Op = async (src, p, dest, ctx) => {
  const { data, format } = await compressed(src, p, ctx)
  const before = (await fs.stat(src.path)).size
  if (data.length >= before)
    throw new UserError(`Already compact: this setting would give ${fmtSize(data.length)}, and the original is ${fmtSize(before)}. Lower the quality or pick another format.`)
  return save(src, dest, 'compressed', format, data, !!p.keepMeta, ctx)
}

const convert: Op = async (src, p, dest, ctx) => {
  noteFrames(src, p.format, ctx)
  const a = anim(src, p.format)
  const out = await encode(src.open(a), { format: p.format, quality: p.quality, lossless: p.lossless, matte: p.matte, animated: a }, src.hasAlpha, ctx)
  return save(src, dest, '', p.format, out, true, ctx)
}

const metadata: Op = async (src, p, dest, ctx) =>
  produce(src.path, dest, p.remove === 'all' ? 'clean' : 'metadata', extOf(src.path), (tmp) => writeImageMeta(src.path, tmp, p, src.format, ctx))

export interface Redaction extends Rect { style: 'solid' | 'pixelate' | 'blur'; color: string }

const redact: Op = async (src, p, dest, ctx) => {
  noteFrames(src, '', ctx)
  const base = await src.open().png({ compressionLevel: 1 }).toBuffer()
  const layers: OverlayOptions[] = []
  for (const r of p.regions as Redaction[]) {
    // Grow outward to whole pixels so no sliver of the original survives at an edge.
    const left = Math.max(0, Math.floor(r.x * src.width)), top = Math.max(0, Math.floor(r.y * src.height))
    const width = Math.min(src.width, Math.ceil((r.x + r.w) * src.width)) - left, height = Math.min(src.height, Math.ceil((r.y + r.h) * src.height)) - top
    if (width < 1 || height < 1) continue
    if (r.style === 'solid') { layers.push({ input: { create: { width, height, channels: 3, background: r.color } }, left, top }); continue }
    const cell = Math.max(12, Math.min(width, height) / 5, Math.max(src.width, src.height) / 90)
    const w = Math.max(1, Math.round(width / cell)), h = Math.max(1, Math.round(height / cell))
    // Detail is discarded first by averaging into a few cells; blur is only a smoother way of drawing those cells.
    const tiny = await sharp(base, { limitInputPixels: LIMIT }).extract({ left, top, width, height }).flatten({ background: '#fff' }).resize(w, h, { fit: 'fill', kernel: 'mitchell' }).png().toBuffer()
    layers.push({ input: await sharp(tiny).resize(width, height, { fit: 'fill', kernel: r.style === 'pixelate' ? 'nearest' : 'cubic' }).png().toBuffer(), left, top, limitInputPixels: LIMIT })
  }
  if (!layers.length) throw new UserError('Mark at least one area to hide.')
  ctx.progress(0.5)
  const done = await sharp(base, { limitInputPixels: LIMIT }).composite(layers).png({ compressionLevel: 1 }).toBuffer()
  const out = await encode(sharp(done, { limitInputPixels: LIMIT }), { format: src.format, quality: 92 }, src.hasAlpha, ctx)
  return save(src, dest, 'redacted', src.format, out, false, ctx) // metadata can hold a thumbnail or location, so none is kept
}

const annotate: Op = async (src, p, dest, ctx) => {
  noteFrames(src, '', ctx)
  const overlay = p.overlays?.[src.path]
  if (!overlay) throw new UserError('Draw something first.')
  const done = await src.open().composite([{ input: Buffer.from(overlay), left: 0, top: 0, limitInputPixels: LIMIT }]).png({ compressionLevel: 1 }).toBuffer()
  const out = await encode(sharp(done, { limitInputPixels: LIMIT }), { format: src.format, quality: 92 }, src.hasAlpha, ctx)
  return save(src, dest, 'annotated', src.format, out, true, ctx)
}

const masks = new Map<string, Buffer>() // one entry: the image being worked on in the editor

export async function renderBg(src: Source, p: any, ctx: Ctx, maxEdge = Infinity) {
  const k = Math.min(1, maxEdge / Math.max(src.width, src.height))
  const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k))
  let subject = src.open()
  if (k < 1) subject = sharp(await subject.resize(w, h, { fit: 'fill' }).png({ compressionLevel: 1 }).toBuffer(), { limitInputPixels: LIMIT })
  let buf: Buffer
  let clear = src.hasAlpha
  if (p.removeBg) {
    const key = `${src.path}|${(await fs.stat(src.path)).mtimeMs}|${w}`
    let mask = masks.get(key)
    if (!mask) { mask = await subjectMask(subject, w, h); masks.clear(); masks.set(key, mask) }
    check(ctx); ctx.progress(0.5)
    const px = await subject.clone().toColourspace('srgb').ensureAlpha().raw().toBuffer()
    for (let i = 0, j = 3; i < mask.length; i++, j += 4) px[j] = (px[j] * mask[i]) / 255
    await cleanEdge(px, w, h)
    buf = await sharp(px, { raw: { width: w, height: h, channels: 4 }, limitInputPixels: LIMIT }).png({ compressionLevel: 1 }).toBuffer()
    clear = true
  } else buf = await subject.ensureAlpha().png({ compressionLevel: 1 }).toBuffer()

  const edge = Math.max(w, h)
  const radius = Math.round((p.radius / 100) * Math.min(w, h) * 0.5)
  if (radius > 0 && !p.removeBg)
    buf = await sharp(buf, { limitInputPixels: LIMIT }).composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${radius}"/></svg>`), blend: 'dest-in', limitInputPixels: LIMIT }]).png({ compressionLevel: 1 }).toBuffer()
  const pad = Math.round((p.padding / 100) * edge)
  let W = w + pad * 2, H = h + pad * 2
  if (p.ratio) { if (W / H < p.ratio) W = Math.round(H * p.ratio); else H = Math.round(W / p.ratio) }
  const left = Math.round((W - w) / 2), top = Math.round((H - h) / 2)

  let bg: Sharp
  const type = p.background
  if (type === 'image') {
    if (!p.imagePath) throw new UserError('Choose a background image.')
    bg = (await load(p.imagePath)).open().resize(W, H, { fit: 'cover' })
    if (p.bgBlur) bg = sharp(await bg.png({ compressionLevel: 1 }).toBuffer(), { limitInputPixels: LIMIT }).blur(Math.max(0.5, (p.bgBlur / 100) * Math.max(W, H) * 0.04))
  } else if (type === 'gradient')
    bg = sharp(Buffer.from(`<svg width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.color}"/><stop offset="1" stop-color="${p.color2}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/></svg>`), { limitInputPixels: LIMIT })
  else bg = sharp({ create: { width: W, height: H, channels: 4, background: type === 'none' ? { r: 0, g: 0, b: 0, alpha: 0 } : p.color }, limitInputPixels: LIMIT })

  const layers: OverlayOptions[] = []
  if (p.shadow > 0) {
    const sigma = Math.max(0.5, edge * 0.018), a = (p.shadow / 100) * 0.6, dy = Math.round(edge * 0.012)
    const silhouette = await sharp(buf, { limitInputPixels: LIMIT }).extractChannel(3).raw().toBuffer()
    const sh = Buffer.alloc(W * H * 4)
    for (let y = 0; y < h; y++) { const Y = y + top + dy; if (Y < 0 || Y >= H) continue; for (let x = 0; x < w; x++) sh[(Y * W + x + left) * 4 + 3] = silhouette[y * w + x] * a }
    layers.push({ input: await sharp(sh, { raw: { width: W, height: H, channels: 4 }, limitInputPixels: LIMIT }).blur(sigma).png({ compressionLevel: 1 }).toBuffer(), limitInputPixels: LIMIT })
  }
  layers.push({ input: buf, left, top, limitInputPixels: LIMIT })
  const img = sharp(await bg.ensureAlpha().composite(layers).png({ compressionLevel: 1 }).toBuffer(), { limitInputPixels: LIMIT })
  return { img, hasAlpha: type === 'none' && (clear || pad > 0 || !!p.ratio || radius > 0) }
}

/** Half-clear edge pixels still carry the old background's color; take the color from the solid subject beside them instead. */
async function cleanEdge(px: Buffer, w: number, h: number) {
  const solid = Buffer.from(px)
  for (let j = 3; j < solid.length; j += 4) solid[j] = solid[j] > 235 ? 255 : 0
  const near = await sharp(solid, { raw: { width: w, height: h, channels: 4 }, limitInputPixels: LIMIT }).blur(Math.max(1, Math.max(w, h) / 500)).raw().toBuffer()
  for (let j = 0; j < px.length; j += 4) {
    const a = px[j + 3], n = near[j + 3]
    if (!a || a > 235 || n < 8) continue
    const k = (1 - a / 255) * Math.min(1, n / 40)
    for (let c = 0; c < 3; c++) px[j + c] += (near[j + c] - px[j + c]) * k
  }
}

/** REMOVE BG on the wheel: one click, always a transparent PNG. */
const cutout: Op = async (src, _p, dest, ctx) => {
  noteFrames(src, '', ctx)
  const { img } = await renderBg(src, { removeBg: true, background: 'none', padding: 0, radius: 0, shadow: 0, ratio: null }, ctx)
  return save(src, dest, 'cutout', 'png', await encode(img, { format: 'png', quality: 100 }, true, ctx), true, ctx)
}

const addbg: Op = async (src, p, dest, ctx) => {
  noteFrames(src, '', ctx)
  const { img, hasAlpha } = await renderBg(src, p, ctx)
  let format = src.format
  if (hasAlpha && !ALPHA_FORMATS.includes(format)) { ctx.warn(`Saved as PNG because ${format.toUpperCase()} cannot store transparency.`); format = 'png' }
  const out = await encode(hasAlpha ? img : img.removeAlpha(), { format, quality: 92 }, hasAlpha, ctx)
  return save(src, dest, p.removeBg && p.background === 'none' ? 'cutout' : 'background', format, out, true, ctx)
}

const OPS: Record<string, Op> = { edit, resize, crop, compress, convert, metadata, redact, annotate, addbg, cutout }

export async function runImage(op: string, file: string, params: any, dest: Destination, ctx: Ctx) {
  const f = OPS[op]
  if (!f) throw new UserError(`${op} is not available for images.`)
  check(ctx)
  const src = await load(file)
  check(ctx); ctx.progress(0.15)
  return f(src, params, dest, ctx)
}

/** Several images as the pages of one document. */
export async function combinePdf(files: string[], p: any, dest: Destination, ctx: Ctx) {
  const pages: Buffer[] = []
  for (const f of files) {
    check(ctx)
    const s = await load(f)
    if (s.hasAlpha) ctx.warn('PDF pages have no transparency here, so clear areas were filled with white.')
    pages.push(await s.open().flatten({ background: p.matte ?? '#ffffff' }).jpeg({ quality: p.quality ?? 90 }).toBuffer())
    ctx.progress(pages.length / (files.length + 1))
  }
  const doc = await toPdf(pages)
  return produce(files[0], dest, 'combined', 'pdf', (tmp) => fs.writeFile(tmp, doc))
}

// ---------------------------------------------------------------- inspection and previews

export async function probeImage(file: string): Promise<Omit<FileInfo, 'id' | 'path' | 'name' | 'kind' | 'size'>> {
  const s = await load(file)
  const thumb = await s.open().resize(480, 360, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
  return { format: s.format, width: s.width, height: s.height, hasAlpha: s.hasAlpha, animated: s.pages > 1, thumb: 'data:image/webp;base64,' + thumb.toString('base64') }
}

export async function previewImage(file: string, max = 1800) {
  const s = await load(file), out = await tmpFile('webp')
  await s.open().resize(max, max, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 92, alphaQuality: 100 }).toFile(out)
  return out
}

export async function previewCompress(file: string, p: any, ctx: Ctx) {
  const s = await load(file)
  const r = await compressed(s, p, ctx)
  // Decode what was really encoded, so the preview shows true artefacts even for HEIC and TIFF.
  const enc = await tmpFile(FORMAT_EXT[r.format] ?? r.format)
  await fs.writeFile(enc, r.data)
  const shown = await previewImage(enc)
  await fs.rm(enc, { force: true })
  return { size: r.data.length, quality: r.quality, format: r.format, preview: shown }
}

export async function previewBg(file: string, p: any, ctx: Ctx) {
  const { img } = await renderBg(await load(file), p, ctx, 1100)
  const out = await tmpFile('webp')
  await img.webp({ quality: 90 }).toFile(out)
  return out
}
export { readMeta }
