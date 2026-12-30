import { promises as fs } from 'node:fs'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { TWITCH, type TwitchItem, type TwitchLook, type TwitchMade } from '../shared/twitch'
import { UserError, check, produce, tmpFile, type Ctx } from './util'
import { load, renderBg, type Source } from './image'

const ROLL = 2e9 // pixels in all frames together; they are read and shrunk piece by piece
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 }
const moving = (s: Source) => s.pages > 1 && ['gif', 'webp'].includes(s.format)

/** The part of the square the picture itself covers, a pixel in from its edge. The empty space around it says nothing about its background. */
function inside(w: number, h: number, S: number, fit: string) {
  const k = fit === 'fill' ? Infinity : S / Math.max(w, h), a = (n: number) => { const e = Math.max(0, (S - n * k) / 2); return [Math.min(S >> 1, Math.ceil(e) + 1), Math.max((S >> 1) + 1, Math.floor(S - e) - 1)] }
  const [x0, x1] = a(w), [y0, y1] = a(h)
  return (px: Buffer, from = 0) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (px[from + (y * S + x) * 4 + 3] < 250) return false; return true }
}

/** The subject without its background and without empty space around it. The newest few are kept, so the sizes and settings can change quickly. */
const cuts = new Map<string, Buffer>()
async function cutOut(src: Source, ctx: Ctx) {
  const key = `${src.path}|${(await fs.stat(src.path)).mtimeMs}`
  let b = cuts.get(key)
  if (!b) {
    const { img } = await renderBg(src, { removeBg: true, background: 'none', padding: 0, radius: 0, shadow: 0, ratio: null }, ctx, 1024)
    const png = await img.png({ compressionLevel: 1 }).toBuffer()
    b = await sharp(png).trim({ background: CLEAR, threshold: 8 }).png({ compressionLevel: 1 }).toBuffer().catch(() => png)
    cuts.set(key, b)
    if (cuts.size > 8) cuts.delete(cuts.keys().next().value!)
  }
  return b
}

/** Which frame shows at each of n even steps, and for how many hundredths of a second. The whole animation keeps its length. */
export function fewer(delays: number[], n: number) {
  const ends: number[] = []; let total = 0
  for (const d of delays) ends.push((total += d))
  if (delays.length <= n) return { pick: delays.map((_, i) => i), delay: delays }
  const pick: number[] = [], delay: number[] = []
  for (let k = 0, i = 0; k < n; k++) {
    const at = (k * total) / n
    while (ends[i] <= at) i++
    pick.push(i); delay.push(Math.round(((k + 1) * total) / n / 10) * 10 - Math.round(at / 10) * 10)
  }
  return { pick, delay }
}

async function gifs(src: Source, p: TwitchLook, ctx: Ctx): Promise<TwitchMade> {
  const rule = TWITCH.emote, m = await sharp(src.path, { animated: true, limitInputPixels: ROLL }).metadata()
  // Like browsers, treat a missing or impossibly short delay as a tenth of a second.
  const all = Array.from({ length: src.pages }, (_, i) => { const d = m.delay?.[i] ?? 0; return d < 20 ? 100 : d })
  const files: TwitchMade['files'] = []; let frames = 0, opaque = true
  for (const [n, S] of rule.sizes.entries()) {
    check(ctx)
    const { data } = await sharp(src.path, { animated: true, limitInputPixels: ROLL }).resize(S, S, { fit: p.fit === 'fill' ? 'cover' : 'contain', background: CLEAR }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const one = S * S * 4
    for (let i = 3; i < data.length; i += 4) data[i] = data[i] < 128 ? 0 : 255 // a GIF pixel is there or it is not
    if (!n) { const full = inside(src.width, src.height, S, p.fit); for (let i = 0; opaque && i < src.pages; i++) opaque = full(data, i * one) }
    // Colors go first, then small changes between frames, and only then frames. A try that is far too big skips ahead.
    const steps = [[256, 1, 0, 60], [256, 0.5, 4, 60], [128, 0.4, 6, 60], [64, 0.3, 10, 60], [64, 0, 12, 45], [32, 0, 16, 30], [16, 0, 24, 20]] as const
    let best = Buffer.alloc(0)
    for (let k = 0; k < steps.length; ) {
      check(ctx)
      const [colours, dither, blur, most] = steps[k], { pick, delay } = fewer(all, most)
      const px = Buffer.concat(pick.map((i) => data.subarray(i * one, (i + 1) * one)))
      best = await sharp(px, { raw: { width: S, height: S * pick.length, channels: 4, pageHeight: S } as any, limitInputPixels: ROLL }).gif({ delay, loop: 0, colours, dither, effort: 4, interFrameMaxError: blur, interPaletteMaxError: 3 }).toBuffer()
      if (!n) frames = pick.length
      const over = best.length / rule.gif
      if (over <= 1 || k === steps.length - 1) break
      k = Math.min(steps.length - 1, k + (over > 1.9 ? 3 : over > 1.3 ? 2 : 1))
    }
    if (best.length > rule.gif) throw new UserError('This animation is too busy for an emote. A shorter one will fit.')
    files.push(await keep(S, 'gif', best)); ctx.progress((n + 1) / 3)
  }
  return { files, animated: true, had: src.pages, frames, opaque, small: Math.max(src.width, src.height) < rule.sizes[0] }
}
async function keep(size: number, ext: string, b: Buffer) { const f = await tmpFile(ext); await fs.writeFile(f, b); return { size, path: f, bytes: b.length } }

/** All three sizes of one emote or badge, exactly as they will be saved. */
export async function makeTwitch(file: string, p: TwitchLook, ctx: Ctx): Promise<TwitchMade> {
  const src = await load(file), rule = TWITCH[p.kind], anim = moving(src)
  if (anim && p.kind === 'emote') return gifs(src, p, ctx)
  const from = anim ? await sharp(file, { page: Math.max(0, Math.min(src.pages - 1, Math.round(p.frame))), limitInputPixels: ROLL }).ensureAlpha().png({ compressionLevel: 1 }).toBuffer()
    : p.cut ? await cutOut(src, ctx) : await src.open().toColourspace('srgb').ensureAlpha().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 1 }).toBuffer()
  const files: TwitchMade['files'] = []; let opaque = false
  for (const S of rule.sizes) {
    check(ctx)
    const { data } = await sharp(from).resize(S, S, { fit: p.fit === 'fill' ? 'cover' : 'contain', background: CLEAR }).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    if (S === rule.sizes[0]) opaque = !p.cut && inside(src.width, src.height, S, p.fit)(data)
    const raw = () => sharp(data, { raw: { width: S, height: S, channels: 4 } })
    let b = await raw().png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
    if (b.length > rule.png) b = await raw().png({ palette: true, colours: 256, effort: 10 }).toBuffer()
    files.push(await keep(S, 'png', b))
  }
  ctx.progress(1)
  return { files, animated: false, had: src.pages, frames: 1, opaque, small: Math.max(src.width, src.height) < rule.sizes[0] }
}

/** A name Windows accepts, for a folder and its files. */
export const tidy = (s: string) => {
  const n = s.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u200e\u200f\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '')
  return !n ? 'picture' : /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n) ? `${n}_` : n
}
/** Where every file goes: Emotes/wave/wave-112.png. Two of the same name stay apart. */
export function layout(items: TwitchItem[]) {
  const used = new Set<string>(), out: { to: string; from: string }[] = []
  for (const it of items) {
    const base = tidy(it.name), room = it.kind === 'emote' ? 'Emotes' : 'Badges'
    let n = base
    for (let i = 2; used.has(`${room}/${n}`.toLowerCase()); i++) n = `${base} (${i})`
    used.add(`${room}/${n}`.toLowerCase())
    for (const f of it.files) out.push({ to: `${room}/${n}/${n}-${f.size}${path.extname(f.path)}`, from: f.path })
  }
  return out
}

/** A plain ZIP. PNG and GIF are compressed already, so the files go in as they are. */
export function zip(files: { name: string; data: Buffer }[], when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  const parts: Buffer[] = [], list: Buffer[] = []; let at = 0
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), about = Buffer.alloc(26)
    about.writeUInt16LE(20, 0); about.writeUInt16LE(0x800, 2) // names are UTF-8, so Arabic ones survive
    about.writeUInt16LE(time, 6); about.writeUInt16LE(date, 8); about.writeUInt32LE(crc32(f.data), 10); about.writeUInt32LE(f.data.length, 14); about.writeUInt32LE(f.data.length, 18); about.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, name, f.data)
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10)
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, tail, name)
    at += 30 + name.length + f.data.length
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, dir, end])
}

/** Everything in one ZIP, or in one new folder. Returns where it is. */
export async function saveTwitch(items: TwitchItem[], to: { zip?: string; dir?: string }, ctx: Ctx): Promise<string> {
  const all = layout(items)
  if (!all.length) throw new UserError('There is nothing to save yet.')
  if (to.zip) {
    const files = await Promise.all(all.map(async (f) => ({ name: `NOVI Studio/${f.to}`, data: await fs.readFile(f.from) })))
    return produce('', { file: to.zip }, '', 'zip', (tmp) => fs.writeFile(tmp, zip(files)))
  }
  await fs.mkdir(to.dir!, { recursive: true })
  let root = ''
  for (let i = 1; !root; i++) { const d = path.join(to.dir!, `NOVI Studio${i > 1 ? ` (${i})` : ''}`); try { await fs.mkdir(d); root = d } catch (e: any) { if (e.code !== 'EEXIST') throw e } }
  try { for (const f of all) { check(ctx); const d = path.join(root, f.to); await fs.mkdir(path.dirname(d), { recursive: true }); await fs.copyFile(f.from, d) } }
  catch (e) { await fs.rm(root, { recursive: true, force: true }).catch(() => {}); throw e }
  return root
}
