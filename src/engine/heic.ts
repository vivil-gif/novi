import { FFMPEG, run } from './util'

/*
 * HEIC support. sharp's prebuilt binaries leave HEVC out, so decoding goes through libheif (WASM)
 * and encoding through x265, with the HEIF container (ISO/IEC 23008-12) written here.
 */

export async function decodeHeic(file: Buffer) {
  const lib: any = await loadLib()
  const dec = new lib.HeifDecoder()
  const images = dec.decode(file)
  if (!images?.length) throw new Error('corrupt HEIC')
  const img = images.find((i: any) => i.is_primary?.()) ?? images[0]
  const width = img.get_width(), height = img.get_height()
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  await new Promise<void>((res, rej) => img.display({ data, width, height }, (d: any) => (d ? res() : rej(new Error('corrupt HEIC')))))
  images.forEach((i: any) => i.free?.())
  let hasAlpha = false
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { hasAlpha = true; break }
  return { data: Buffer.from(data.buffer), width, height, hasAlpha }
}
let libP: Promise<any> | null = null
const loadLib = () => (libP ??= Promise.resolve(require('libheif-js/wasm-bundle')))

const u8 = (...v: number[]) => Buffer.from(v)
const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b }
const u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(v >>> 0); return b }
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body])
}
const full = (type: string, version: number, flags: number, ...p: Buffer[]) => box(type, u32((version << 24) | flags), ...p)

function splitNals(s: Buffer) {
  const starts: number[] = []
  for (let i = 0; i + 2 < s.length; i++) if (s[i] === 0 && s[i + 1] === 0 && s[i + 2] === 1) { starts.push(i + 3); i += 2 }
  return starts.map((a, i) => {
    let end = i + 1 < starts.length ? starts[i + 1] - 3 : s.length
    while (end > a && s[end - 1] === 0) end--
    return s.subarray(a, end)
  })
}

function hvcC(vps: Buffer, sps: Buffer, pps: Buffer) {
  const raw: number[] = [] // SPS without emulation prevention bytes
  for (let i = 0, z = 0; i < sps.length && raw.length < 20; i++) {
    if (z >= 2 && sps[i] === 3) { z = 0; continue }
    z = sps[i] === 0 ? z + 1 : 0
    raw.push(sps[i])
  }
  const nested = raw[2] & 1
  const arr = (type: number, n: Buffer) => Buffer.concat([u8(0x80 | type), u16(1), u16(n.length), n])
  return box('hvcC', u8(1, ...raw.slice(3, 15), 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, (1 << 3) | (nested << 2) | 3, 3),
    arr(32, vps), arr(33, sps), arr(34, pps))
}

async function encodeStill(data: Uint8Array, w: number, h: number, crf: number, alpha: boolean, signal: AbortSignal) {
  // 4:2:0 needs even sides and x265 at least one 16px block; the clap property crops the padding away.
  const W = Math.max(16, w + (w & 1)), H = Math.max(16, h + (h & 1))
  if (W !== w || H !== h) { // repeat the last row and column so the hidden edge does not bleed into the picture
    const src = new Uint32Array(Uint8Array.from(data).buffer), dst = new Uint32Array(W * H)
    for (let y = 0; y < H; y++) { const r = Math.min(y, h - 1) * w; for (let x = 0; x < W; x++) dst[y * W + x] = src[r + Math.min(x, w - 1)] }
    data = new Uint8Array(dst.buffer)
  }
  const vf = (alpha ? 'alphaextract,format=gray,' : 'format=rgb24,') +
    (alpha ? 'scale=in_range=full:out_range=full,format=yuv420p' : 'scale=out_color_matrix=bt709:out_range=full,format=yuv420p')
  const { out } = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', 'pipe:0',
    '-frames:v', '1', '-vf', vf, '-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf), '-color_range', 'pc',
    '-x265-params', `log-level=error:keyint=1:info=0:ctu=${Math.min(W, H) < 64 ? 16 : 64}:colorprim=bt709:transfer=iec61966-2-1:colormatrix=bt709:range=full`,
    '-f', 'hevc', 'pipe:1'], { input: data, signal })
  const nals = splitNals(out)
  const pick = (t: number) => nals.find((n) => ((n[0] >> 1) & 63) === t)!
  const slices = nals.filter((n) => ((n[0] >> 1) & 63) < 32)
  if (!slices.length) throw new Error('x265 returned no picture')
  return { config: hvcC(pick(32), pick(33), pick(34)), data: Buffer.concat(slices.flatMap((n) => [u32(n.length), n])), W, H }
}

export async function encodeHeic(rgba: Uint8Array, w: number, h: number, quality: number, hasAlpha: boolean, signal: AbortSignal) {
  const crf = quality >= 100 ? 2 : Math.round(38 - quality * 0.3) // 85 -> 12 or so, 50 -> 23
  const main = await encodeStill(rgba, w, h, crf, false, signal)
  const alpha = hasAlpha ? await encodeStill(rgba, w, h, Math.min(crf, 16), true, signal) : null
  const items = alpha ? [main, alpha] : [main]

  const props: Buffer[] = []
  const add = (b: Buffer) => props.push(b) // returns the 1-based property index
  const nclx = box('colr', Buffer.from('nclx'), u16(1), u16(13), u16(1), u8(0x80))
  const assoc = items.map((it, i) => {
    const a = [0x80 | add(it.config), add(full('ispe', 0, 0, u32(it.W), u32(it.H)))]
    a.push(add(full('pixi', 0, 0, u8(3, 8, 8, 8))))
    if (i === 0) a.push(add(nclx))
    else a.push(0x80 | add(full('auxC', 0, 0, Buffer.from('urn:mpeg:hevc:2015:auxid:1\0'))))
    if (it.W !== w || it.H !== h) // clean aperture: size, then the offset of its centre from the picture centre
      a.push(0x80 | add(box('clap', u32(w), u32(1), u32(h), u32(1), u32(w - it.W), u32(2), u32(h - it.H), u32(2))))
    return a
  })

  const ftyp = box('ftyp', Buffer.from('heic'), u32(0), Buffer.from('mif1heic'))
  const meta = (base: number) => {
    let off = base
    const loc = items.map((it, i) => { const b = Buffer.concat([u16(i + 1), u16(0), u16(1), u32(off), u32(it.data.length)]); off += it.data.length; return b })
    return full('meta', 0, 0,
      full('hdlr', 0, 0, u32(0), Buffer.from('pict'), Buffer.alloc(12), u8(0)),
      full('pitm', 0, 0, u16(1)),
      full('iloc', 0, 0, u8(0x44, 0), u16(items.length), ...loc),
      full('iinf', 0, 0, u16(items.length), ...items.map((_, i) => full('infe', 2, i, u16(i + 1), u16(0), Buffer.from('hvc1'), u8(0)))),
      ...(alpha ? [full('iref', 0, 0, box('auxl', u16(2), u16(1), u16(1)))] : []),
      box('iprp', box('ipco', ...props),
        full('ipma', 0, 0, u32(items.length), ...assoc.map((a, i) => Buffer.concat([u16(i + 1), u8(a.length, ...a)])))))
  }
  const base = ftyp.length + meta(0).length + 8
  return Buffer.concat([ftyp, meta(base), box('mdat', ...items.map((i) => i.data))])
}
