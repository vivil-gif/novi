/* Runs every operation on real files and checks the results with independent decoders.
   node dist/test-engine.js <image|video|errors> <work folder> */
import { fillHoles, last } from '../src/engine/cutout'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { probeFile, runJob } from '../src/engine/index'
import { exiftoolPath, FFMPEG, type Ctx } from '../src/engine/util'
import { load, toSrgb, previewCompress, readMeta } from '../src/engine/image'
import { probe, previewGif, estimateVideo, filmstrip, proxy } from '../src/engine/video'
import { fewer, layout, makeTwitch, saveTwitch, tidy } from '../src/engine/twitch'
import { loadStore, saveStore } from '../src/main/store'
import { TWITCH } from '../src/shared/twitch'
import { NEUTRAL } from '../src/shared/adjust'

const sh = promisify(execFile)
const [suite, work] = process.argv.slice(2)
const dir = path.join(work, suite), S = path.join(dir, 'src ünï & co'), O = path.join(dir, 'out')
const ff = (...a: string[]) => sh(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...a], { encoding: 'buffer', maxBuffer: 1 << 28 })
let pass = 0, fail = 0
const ctx = (): Ctx => ({ signal: new AbortController().signal, progress: () => {}, warn: () => {} })

async function t(name: string, fn: () => Promise<any>) {
  const t0 = Date.now()
  try { const note = await fn(); pass++; console.log(`ok    ${name}  ${Date.now() - t0}ms${note ? '  ' + note : ''}`) }
  catch (e: any) { fail++; console.log(`FAIL  ${name}: ${e.message?.slice(0, 500)}`) }
}
const eq = (a: any, b: any, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) }
const near = (a: number, b: number, tol: number, m = '') => { if (!(Math.abs(a - b) <= tol)) throw new Error(`${m} expected about ${b}, got ${a}`) }
const ok = (v: any, m: string) => { if (!v) throw new Error(m) }

async function job(op: string, files: string | string[], params: any, dest: any = { dir: O }) {
  const r = await runJob({ op, files: [files].flat(), params, dest }, ctx())
  if (r.errors.length) throw new Error(r.errors.map((e) => e.message).join('; '))
  return Object.assign(r.outputs[0], { all: r })
}
const rejects = async (op: string, file: string, params: any, re: RegExp) => {
  const r = await runJob({ op, files: [file], params, dest: { dir: O } }, ctx())
  ok(r.errors[0] && re.test(r.errors[0].message), `expected ${re}, got ${r.errors[0]?.message ?? 'success'}`)
  return r.errors[0].message
}
const at = async (file: string, x: number, y: number) => {
  const s = await load(file), { data, info } = await s.open().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const i = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 4
  return [...data.subarray(i, i + 4)]
}
const like = (a: number[], b: number[], tol: number, m = '') => b.forEach((v, i) => near(a[i], v, tol, `${m} channel ${i} of [${a}]`))

async function images() {
  // Quadrants with known colours over a photographic gradient, EXIF, GPS and an embedded thumbnail.
  const quad = Buffer.from(`<svg width="1201" height="801"><rect width="1201" height="801" fill="#888"/><rect width="600" height="400" fill="#dc2828"/><rect x="600" width="601" height="400" fill="#28b43c"/><rect y="400" width="600" height="401" fill="#283cdc"/><circle cx="900" cy="600" r="150" fill="#f0c814"/></svg>`)
  const jpg = path.join(S, 'фото 1.jpg'), png = path.join(S, 'alpha.png'), rot = path.join(S, 'rotated.jpg'), bmp = path.join(S, 'plain.bmp'), gif = path.join(S, 'anim.gif'), photo = path.join(S, 'photo.jpg')
  await sharp(quad).jpeg({ quality: 95 }).toFile(jpg)
  const thumb = path.join(dir, 'thumb.jpg'); await sharp(quad).resize(160).jpeg().toFile(thumb)
  await fs.writeFile(path.join(dir, 'args.txt'), ['-overwrite_original', '-charset', 'filename=utf8', '-EXIF:Artist=Ada', '-EXIF:Model=TestCam', '-DateTimeOriginal=2024:05:06 07:08:09', '-GPSLatitude=48.85', '-GPSLatitudeRef=N', '-GPSLongitude=2.35', '-GPSLongitudeRef=E', `-ThumbnailImage<=${thumb}`, jpg].join('\n'), 'utf8')
  await sh(await exiftoolPath(), ['-@', path.join(dir, 'args.txt')])
  await sharp(quad).withMetadata({ orientation: 6 }).jpeg().toFile(rot)
  await sharp({ create: { width: 640, height: 480, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg width="640" height="480"><circle cx="320" cy="240" r="150" fill="#ff3366"/></svg>') }]).png().toFile(png)
  await ff('-i', png, '-pix_fmt', 'bgr24', '-frames:v', '1', bmp)
  await ff('-f', 'lavfi', '-i', 'testsrc=s=320x240:d=1:r=10', gif)
  await ff('-f', 'lavfi', '-i', 'mandelbrot=s=3000x2000', '-frames:v', '1', '-q:v', '2', photo)

  await t('probe reports upright size', async () => { const f = await probeFile(rot); eq([f.width, f.height], [801, 1201]); ok(f.thumb, 'thumb') })
  await t('probe detects alpha and animation', async () => { eq((await probeFile(png)).hasAlpha, true); eq((await probeFile(gif)).animated, true); eq((await probeFile(jpg)).hasAlpha, false) })

  const magic: Record<string, RegExp> = { png: /^.PNG/s, webp: /^RIFF....WEBP/s, heic: /^....ftypheic/s, tiff: /^II\*/, avif: /^....ftypavif/s, bmp: /^BM/, pdf: /^%PDF/, jpeg: /^\xff\xd8/ }
  await Promise.all(Object.entries(magic).map(([f, re]) => t(`convert jpg to ${f}`, async () => {
    const r = await job('convert', jpg, { format: f, quality: 90 })
    ok(re.test((await fs.readFile(r.path)).toString('latin1', 0, 16)), 'wrong file signature')
    if (f === 'pdf') return
    const p = await probeFile(r.path); eq([p.width, p.height], [1201, 801])
    like(await at(r.path, 0.2, 0.2), [220, 40, 40], 8, 'red'); like(await at(r.path, 0.75, 0.2), [40, 180, 60], 8, 'green'); like(await at(r.path, 0.2, 0.8), [40, 60, 220], 8, 'blue')
    if (f !== 'bmp') { const m = await readMeta(r.path, 'image', f); eq(m.fields.author, 'Ada', 'artist'); ok(m.hasLocation, 'gps kept') }
    return `${r.size} bytes`
  })))
  await t('heic container is recognised by Windows imaging', async () => {
    const r = await job('convert', photo, { format: 'heic', quality: 85 })
    const { stdout } = await sh('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName PresentationCore; try { $s=[IO.File]::OpenRead('${r.path.replace(/'/g, "''")}'); $d=[Windows.Media.Imaging.BitmapDecoder]::Create($s,'PreservePixelFormat','OnLoad'); "$($d.Frames[0].PixelWidth)x$($d.Frames[0].PixelHeight)" } catch { 'WIC: ' + $_.Exception.InnerException.Message } finally { $s.Close() }`])
    if (process.env.GITHUB_ACTIONS && /No imaging component/.test(stdout)) { // GitHub's Windows Server has no HEIC reader at all, so the file's own label is checked
      const head = (await fs.readFile(r.path)).subarray(4, 12).toString('latin1'); eq(head, 'ftypheic'); return 'no Windows reader here; label ' + head
    }
    ok(/^3000x2000/.test(stdout) || /0xC00D5212/.test(stdout), stdout) // the second is WIC parsing the file, then finding no HEVC codec installed
    return stdout.trim()
  })
  for (const f of ['png', 'webp', 'heic', 'tiff', 'avif']) await t(`transparency survives ${f}`, async () => {
    const r = await job('convert', png, { format: f, quality: 90 }); eq((await probeFile(r.path)).hasAlpha, true); near((await at(r.path, 0.02, 0.02))[3], 0, 3); like(await at(r.path, 0.5, 0.5), [255, 51, 102, 255], 8)
  })
  for (const f of ['jpeg', 'bmp', 'pdf']) await t(`transparency flattened with a warning for ${f}`, async () => {
    const r = await job('convert', png, { format: f, quality: 90, matte: '#ffffff' }); ok(/transparency/.test(r.all.warnings[0]), 'warning'); if (f !== 'pdf') like(await at(r.path, 0.02, 0.02), [255, 255, 255], 3)
  })
  await t('tiny and odd heic sizes', async () => { for (const [w, h] of [[1, 1], [7, 33], [65, 17]]) { const p = path.join(S, `t${w}x${h}.png`); await sharp({ create: { width: w, height: h, channels: 3, background: '#c86432' } }).png().toFile(p); const r = await job('convert', p, { format: 'heic', quality: 90 }); const i = await probeFile(r.path); eq([i.width, i.height], [w, h]); like(await at(r.path, 0.5, 0.5), [200, 100, 50], 8) } })
  await t('display p3 pixels are colour managed', async () => {
    const want = [180, 90, 60], p3 = path.join(S, 'p3.png')
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#b45a3c' } }).withIccProfile('p3').png().toFile(p3)
    const icc = (await sharp(p3).metadata()).icc!, raw = (await ff('-i', p3, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1')).stdout as any as Buffer
    ok(Math.abs(raw[0] - want[0]) > 4, 'the fixture is not really P3'); like([...(await toSrgb(raw, 64, 64, icc)).subarray(0, 3)], want, 2)
  })
  await t('animated gif keeps frames as webp', async () => { const r = await job('convert', gif, { format: 'webp', quality: 80 }); eq((await sharp(r.path).metadata()).pages, 10) })
  await t('cropping a moving picture keeps it moving', async () => { // every frame, its own time, the looping, and the right part of each
    const w = 60, h = 40, n = 6, delay = [40, 80, 120, 200, 50, 60], roll = Buffer.alloc(w * h * n * 4)
    for (let f = 0; f < n; f++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x >= 10) roll.set([x < 30 ? 40 * f : 0, y < 20 ? 200 : 0, x < 30 ? 0 : 255, 255], ((f * h + y) * w + x) * 4) // clear at the left
    for (const kind of ['gif', 'webp'] as const) {
      const p = path.join(S, 'moves.' + kind), s = sharp(roll, { raw: { width: w, height: h * n, channels: 4, pageHeight: h } as any }); await (kind === 'gif' ? s.gif({ delay, loop: 3 }) : s.webp({ delay, loop: 3, lossless: true })).toFile(p)
      const r = await job('crop', p, { rect: { x: 0, y: 0.25, w: 0.75, h: 0.5 } }), m = await sharp(r.path, { animated: true }).metadata(); eq([m.format, m.pages, m.width, m.pageHeight, m.delay, m.loop], [kind, n, 45, 20, delay, 3], kind)
      const { data, info } = await sharp(r.path, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), at = (f: number, x: number, y: number) => [...data.subarray(((f * 20 + y) * 45 + x) * info.channels, ((f * 20 + y) * 45 + x) * info.channels + 4)]
      for (let f = 0; f < n; f++) { eq(at(f, 3, 5)[3], 0, `${kind} ${f} clear`); for (const [x, y, want] of [[20, 3, [40 * f, 200, 0]], [20, 17, [40 * f, 0, 0]], [40, 3, [0, 200, 255]]] as const) at(f, x, y).slice(0, 3).forEach((v, i) => near(v, want[i], 12)) }
    }
  })
  await t('animated gif resize keeps frames', async () => { const r = await job('resize', gif, { mode: 'percent', percent: 50 }); const m = await sharp(r.path).metadata(); eq([m.pages, m.width, m.pageHeight ?? m.height], [10, 160, 120]) })
  await t('combine to one pdf', async () => { const r = await job('convert', [jpg, png, rot], { format: 'pdf', combine: true, quality: 85 }); const { PDFDocument } = require('pdf-lib'); eq((await PDFDocument.load(await fs.readFile(r.path))).getPageCount(), 3) })
  await t('edit changes pixels as asked', async () => {
    const r = await job('edit', jpg, { ...NEUTRAL, saturation: -100 }); const [a, b, c] = await at(r.path, 0.2, 0.2); near(a, b, 3); near(b, c, 3)
    const br = await job('edit', jpg, { ...NEUTRAL, exposure: 40 }); ok((await at(br.path, 0.9, 0.95))[0] > 150, 'brighter')
  })
  await t('edit neutral is faithful', async () => { const r = await job('edit', png, NEUTRAL); like(await at(r.path, 0.5, 0.5), [255, 51, 102, 255], 0) })
  await t('edit sharpness', async () => { const r = await job('edit', photo, { ...NEUTRAL, sharpness: 60 }); const d = async (p: string) => (await sharp(p).greyscale().stats()).sharpness; ok((await d(r.path)) > (await d(photo)), 'not sharper') })
  await t('resize px, percent, unlocked', async () => {
    const g = async (p: any) => { const r = await job('resize', jpg, p); const i = await probeFile(r.path); return [i.width, i.height] }
    eq(await g({ mode: 'px', lock: true, width: 600 }), [600, 400]); eq(await g({ mode: 'percent', percent: 200 }), [2402, 1602]); eq(await g({ mode: 'px', lock: false, width: 300, height: 300 }), [300, 300])
  })
  await t('crop rotated original', async () => { const r = await job('crop', rot, { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }); const i = await probeFile(r.path); eq([i.width, i.height], [401, 601]); like(await at(r.path, 0.3, 0.3), [40, 60, 220], 12) })
  await t('crop drops the old thumbnail', async () => { const r = await job('crop', jpg, { rect: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }); const c = path.join(dir, 'c.jpg'); await fs.copyFile(r.path, c); const { stdout } = await sh(await exiftoolPath(), ['-b', '-ThumbnailImage', c], { encoding: 'buffer' as any }); eq(stdout.length, 0) })
  await t('compress jpg, webp, avif, heic, png', async () => { const o = []; for (const f of ['keep', 'webp', 'avif', 'heic', 'png']) { const r = await job('compress', photo, { quality: 60, format: f }).catch((e) => ({ size: e.message.slice(0, 16) }) as any); o.push(`${f} ${r.size}`) } return `from ${(await fs.stat(photo)).size}: ${o.join(', ')}` })
  await t('compress to a target size', async () => { const r = await job('compress', photo, { format: 'keep', targetBytes: 400000 }); ok(r.size <= 400000 && r.size > 250000, `size ${r.size}`) })
  await t('compress estimate equals the result', async () => { const e = await previewCompress(photo, { quality: 50, format: 'webp' }, ctx()), r = await job('compress', photo, { quality: 50, format: 'webp' }); eq(r.size, e.size) })
  await t('compress refuses to grow a file', () => rejects('compress', path.join(S, 't7x33.png'), { quality: 100, format: 'jpeg' }, /Already compact/))
  await t('metadata edit is lossless', async () => {
    const r = await job('metadata', jpg, { fields: { title: 'Tïtle "x" \\ 日本', description: 'two\nlines', author: 'Bo', copyright: '© me', keywords: 'a, b', date: '2020-01-02T03:04:05' } })
    const m = await readMeta(r.path, 'image', 'jpeg'); eq(m.fields, { title: 'Tïtle "x" \\ 日本', description: m.fields.description, author: 'Bo', copyright: '© me', keywords: 'a, b', date: '2020-01-02T03:04:05' }); ok(/two.*lines/s.test(m.fields.description), m.fields.description)
    ok((await sharp(r.path).raw().toBuffer()).equals(await sharp(jpg).raw().toBuffer()), 'pixels changed')
  })
  await t('metadata removal', async () => {
    const l = await job('metadata', jpg, { remove: 'location' }); let m = await readMeta(l.path, 'image', 'jpeg'); eq([m.hasLocation, m.fields.author], [false, 'Ada'])
    const a = await job('metadata', jpg, { remove: 'all' }); m = await readMeta(a.path, 'image', 'jpeg'); eq([m.hasLocation, m.fields.author, m.fields.date], [false, '', ''])
    ok(!(await fs.readFile(a.path)).includes('TestCam'), 'camera model still in file')
  })
  await t('metadata removal keeps rotation', async () => { const a = await job('metadata', rot, { remove: 'all' }); const i = await probeFile(a.path); eq([i.width, i.height], [801, 1201]) })
  await t('metadata in heic, avif, png, webp', async () => { for (const f of ['heic', 'avif', 'png', 'webp']) { const c = await job('convert', jpg, { format: f, quality: 80 }), r = await job('metadata', c.path, { fields: { title: 'Hej' } }); eq((await readMeta(r.path, 'image', f)).fields.title, 'Hej', f); await probeFile(r.path) } })
  await t('redact is burned in, metadata gone', async () => {
    const r = await job('redact', jpg, { regions: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2, style: 'solid', color: '#000000' }, { x: 0.62, y: 0.6, w: 0.3, h: 0.3, style: 'pixelate' }, { x: 0.4, y: 0.4, w: 0.15, h: 0.15, style: 'blur' }] })
    like(await at(r.path, 0.2, 0.2), [0, 0, 0], 4); const m = await readMeta(r.path, 'image', 'jpeg'); eq([m.hasLocation, m.fields.author], [false, '']); like(await at(r.path, 0.05, 0.05), [220, 40, 40], 8)
  })
  await t('annotate burns the overlay', async () => { const ov = await sharp(Buffer.from('<svg width="1201" height="801"><rect x="100" y="100" width="100" height="100" fill="#ffffff"/></svg>')).png().toBuffer(); const r = await job('annotate', jpg, { overlays: { [jpg]: ov } }); like(await at(r.path, 150 / 1201, 150 / 801), [255, 255, 255], 4) })
  const bg = { padding: 10, radius: 20, shadow: 50, color: '#3366ff', color2: '#ff6633', background: 'color', removeBg: false, ratio: null }
  await t('background colour, gradient, image, none', async () => {
    const r = await job('addbg', jpg, bg); const i = await probeFile(r.path); eq([i.width, i.height], [1441, 1041]); like(await at(r.path, 0.005, 0.005), [51, 102, 255], 6)
    await job('addbg', jpg, { ...bg, background: 'gradient', ratio: 1 }); await job('addbg', png, { ...bg, background: 'image', imagePath: photo, bgBlur: 50 })
    const n = await job('addbg', jpg, { ...bg, background: 'none' }); ok(n.path.endsWith('.png'), 'png'); near((await at(n.path, 0.005, 0.005))[3], 0, 2)
  })
  await t('background fills a transparent png', async () => { const r = await job('addbg', png, { ...bg, padding: 0, radius: 0, shadow: 0, color: '#00ff00' }); like(await at(r.path, 0.02, 0.02), [0, 255, 0], 1); like(await at(r.path, 0.5, 0.5), [255, 51, 102], 1) })
  await t('background removal finds the subject', async () => {
    const p = path.join(S, 'subject.jpg'); await sharp(Buffer.from('<svg width="900" height="700"><rect width="900" height="700" fill="#dfe6ea"/><ellipse cx="450" cy="380" rx="170" ry="230" fill="#7a3b1d"/><circle cx="450" cy="170" r="95" fill="#d9a07a"/></svg>')).jpeg().toFile(p)
    const r = await job('addbg', p, { ...bg, removeBg: true, background: 'none', padding: 0, radius: 0, shadow: 0 }); near((await at(r.path, 0.03, 0.03))[3], 0, 12, 'corner alpha'); near((await at(r.path, 0.5, 0.55))[3], 255, 20, 'subject alpha')
  })
  await t('one-click cutout, three at once, no warnings', async () => {
    const f = await Promise.all([1, 2, 3].map(async (i) => { const p = path.join(S, `cut${i}.jpg`); await sharp(Buffer.from(`<svg width="1400" height="900"><rect width="1400" height="900" fill="#dfe6ea"/><ellipse cx="${400 + i * 100}" cy="500" rx="190" ry="280" fill="#7a3b1d"/><circle cx="${400 + i * 100}" cy="220" r="110" fill="#d9a07a"/></svg>`)).jpeg().toFile(p); return p }))
    const r = await Promise.all(f.map((p) => job('cutout', p, {})))
    for (const [i, x] of r.entries()) { ok(/cut\d-cutout\.png$/.test(x.path), x.path); near((await at(x.path, 0.03, 0.03))[3], 0, 4, 'corner'); near((await at(x.path, (500 + i * 100) / 1400, 0.55))[3], 255, 4, 'subject') }
    ok(/^birefnet/.test(last), last); return last
  })
  await t('cutout keeps eyes and still opens real holes', async () => {
    const n = 200, at2 = (x: number, y: number) => y * n + x
    const run = (bg: number[], hole: number[], r: number, inside: number) => { // a blue disc with one enclosed patch
      const px = new Uint8Array(n * n * 3), mask = new Uint8Array(n * n)
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const d = Math.hypot(x - 100, y - 100), i = at2(x, y); px.set(d < r ? hole : d < 80 ? [70, 138, 255] : bg, i * 3); mask[i] = d < r ? inside : d < 80 ? 255 : 0 }
      fillHoles(px, mask, n); return mask[at2(100, 100)]
    }
    near(run([255, 150, 130], [20, 20, 25], 8, 0), 255, 0, 'dark eye'); near(run([255, 150, 130], [20, 20, 25], 18, 0), 255, 0, 'big dark eye')
    near(run([255, 150, 130], [255, 150, 130], 8, 0), 0, 0, 'small opening'); near(run([255, 150, 130], [255, 150, 130], 40, 0), 0, 0, 'large opening')
    near(run([40, 42, 50], [28, 30, 38], 8, 90), 255, 0, 'eye in a dark room'); near(run([40, 42, 50], [28, 30, 38], 8, 0), 0, 0, 'opening in a dark room')
    near(run([255, 150, 130], [20, 20, 25], 30, 0), 0, 0, 'too large to be a detail')
  })
  await t('cutout falls back to the processor, then says why it failed', async () => {
    const p = path.join(S, 'cut-cpu.jpg'); await fs.copyFile(path.join(S, 'cut1.jpg'), p)
    try {
      process.env.NOVI_CUTOUT = 'cpu'; const r = await job('cutout', p, {}); near((await at(r.path, 500 / 1400, 0.55))[3], 255, 20, 'cpu'); ok(last === 'birefnet cpu', last)
      process.env.NOVI_CUTOUT = 'none'; const q = path.join(S, 'cut-none.jpg'); await fs.copyFile(p, q) // a new picture: masks are remembered
      const before = (await fs.readdir(S)).length, f = await runJob({ op: 'cutout', files: [q], params: {}, dest: { dir: O } }, ctx())
      eq([f.outputs.length, f.errors.length], [0, 1]); ok(/could not be removed/.test(JSON.stringify(f.errors)), JSON.stringify(f.errors)); eq((await fs.readdir(S)).length, before)
    } finally { delete process.env.NOVI_CUTOUT }
  })
  await t('bmp and gif as input to tools', async () => { await job('crop', bmp, { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }); await job('resize', bmp, { mode: 'percent', percent: 50 }); await job('compress', bmp, { quality: 70, format: 'keep' }); await job('edit', gif, { ...NEUTRAL, contrast: 20 }) })
  await t('greyscale and 16-bit input', async () => { const g = path.join(S, 'grey.png'); await sharp(photo).resize(400).greyscale().toColourspace('b-w').png().toFile(g); await job('edit', g, { ...NEUTRAL, temperature: 50 }); await job('convert', g, { format: 'heic', quality: 80 }); const s = path.join(S, 'deep.png'); await ff('-i', jpg, '-pix_fmt', 'rgb48be', '-frames:v', '1', s); await job('edit', s, { ...NEUTRAL, contrast: 10 }); await job('convert', s, { format: 'bmp' }) })
  await t('never overwrites', async () => { const h = await fs.readFile(jpg); const a = await job('convert', jpg, { format: 'jpeg', quality: 80 }, {}), b = await job('convert', jpg, { format: 'jpeg', quality: 80 }, {}); ok(a.path !== b.path && a.path !== jpg, a.path); ok(h.equals(await fs.readFile(jpg)), 'original changed'); return path.basename(b.path) })
  await t('batch of 12 with one bad file', async () => { const bad = path.join(S, 'bad.jpg'); await fs.writeFile(bad, 'nope'); const r = await runJob({ op: 'resize', files: [...Array(11).fill(jpg), bad], params: { mode: 'percent', percent: 30 }, dest: { dir: O } }, ctx()); eq([r.outputs.length, r.errors.length, new Set(r.outputs.map((o) => o.path)).size], [11, 1, 11]) })
}

async function videos() {
  const src = path.join(S, 'clip один.mp4')
  await ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-metadata', 'title=Orig', '-metadata', 'location=+48.85+002.35/', src)
  const mk = (n: string, ...a: string[]) => { const p = path.join(S, n); return ff('-i', src, '-t', '2', ...a, p).then(() => p) }
  const [mov, mkv, webm, avi, silent, wmv, hdr, tall] = await Promise.all([
    mk('a.mov', '-c', 'copy'), mk('a.mkv', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'flac'), mk('a.webm', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-s', '640x360'), mk('a.avi', '-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame'),
    mk('silent.mp4', '-an', '-c:v', 'copy'), mk('a.wmv'), mk('hdr.mp4', '-s', '640x360', '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc'), mk('odd.mkv', '-vf', 'scale=405:721,format=yuv444p', '-c:v', 'libx264', '-preset', 'ultrafast')])
  const rotd = path.join(S, 'phone.mp4'); await ff('-display_rotation', '90', '-i', src, '-t', '2', '-c', 'copy', rotd)
  const info = (p: string) => probe(p)
  const decodes = async (p: string) => { const { stderr } = await sh(FFMPEG, ['-v', 'error', '-i', p, '-f', 'null', '-']); if (String(stderr).trim()) throw new Error('decode errors: ' + String(stderr).slice(0, 200)) }
  const batch = async (list: [string, () => Promise<any>][]) => { let i = 0; await Promise.all([0, 1, 2].map(async () => { while (i < list.length) { const [n, f] = list[i++]; await t(n, f) } })) }

  await batch([
    ['probe containers', async () => { const o = []; for (const f of [src, mov, mkv, webm, avi, wmv, tall]) { const p = await probeFile(f); ok(p.thumb && p.duration, f); o.push(`${p.format}/${p.vcodec}`) } return o.join(' ') }],
    ['probe rotated phone clip', async () => { const p = await probeFile(rotd); eq([p.width, p.height], [720, 1280]) }],
    ['trim is precise', async () => { const r = await job('trim', src, { start: 1.25, end: 3.5 }); const i = await info(r.path); near(i.duration, 2.25, 0.07); await decodes(r.path) }],
    ['gif: part, size, speed and looping', async () => {
      const r = await job('gif', src, { start: 1, end: 3, width: 320, fps: 10 }), m = await sharp(r.path, { pages: -1 }).metadata(); eq([m.format, m.pages, m.width, m.pageHeight, m.loop], ['gif', 20, 320, 180, 0]); near(m.delay!.reduce((a, b) => a + b, 0), 2000, 60); await decodes(r.path)
      const q = await sharp((await job('gif', src, { start: 0, end: 4, width: 200, fps: 12, speed: 2, loop: false, colors: 64 })).path, { pages: -1 }).metadata(); eq([q.pages, q.loop], [24, 1])
      eq((await sharp((await job('gif', silent, { width: 9999, fps: 5 })).path).metadata()).width, 1280); eq((await sharp((await job('gif', rotd, { width: 90, fps: 5 })).path, { pages: -1 }).metadata()).pageHeight, 160); await decodes((await job('gif', hdr, { width: 200, fps: 8 })).path)
    }],
    ['gif: backward and boomerang play in the right order', async () => {
      // the picture grows brighter all the way through, so the order can be read from it
      const v = path.join(S, 'brighter.mp4'); await ff('-f', 'lavfi', '-i', "color=black:s=160x120:r=20:d=2,geq=lum='16+T*100':cb=128:cr=128", '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', v)
      const light = async (play: string) => { const r = await job('gif', v, { width: 160, fps: 10, play }), n = (await sharp(r.path, { pages: -1 }).metadata()).pages!; return Promise.all(Array.from({ length: n }, async (_, page) => (await sharp(r.path, { page }).stats()).channels[0].mean)) }
      const up = (a: number[]) => a.every((x, i) => !i || x >= a[i - 1] - 1), f = await light('forward'), b = await light('backward'), z = await light('boomerang')
      eq([f.length, b.length, z.length], [20, 20, 38]); ok(up(f) && f[19] > f[0] + 100, 'forward'); ok(up([...b].reverse()) && b[0] > b[19] + 100, 'backward'); ok(up(z.slice(0, 20)) && up(z.slice(19).reverse()) && z[37] < z[1] + 3, 'boomerang ' + z.map(Math.round)); return `${Math.round(f[0])} to ${Math.round(f[19])}`
    }],
    ['gif: the preview is the real file, a huge one is estimated', async () => {
      const p = { start: 0.5, end: 2.5, width: 400, fps: 12 }, a = await previewGif(src, p, ctx()), r = await job('gif', src, p); eq(a.size, r.size); eq((await fs.readFile(a.preview!)).equals(await fs.readFile(r.path)), true); eq([a.frames, a.width, a.height], [24, 400, 224 + 1])
      const big = path.join(S, 'big.mp4'); await ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=11', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', big)
      const e = await previewGif(big, { width: 1280, fps: 30 }, ctx()), w = await job('gif', big, { width: 1280, fps: 30 }); eq(e.preview, undefined); near(e.size / w.size, 1, 0.3); return `${e.size} vs ${w.size}`
    }],
    ['gif: impossible requests are explained', async () => { await rejects('gif', src, { start: 3, end: 2, width: 200, fps: 10 }, /end must come after/); const v = path.join(S, 'minutes.mp4'); await ff('-stream_loop', '19', '-i', src, '-c', 'copy', v); await rejects('gif', v, { width: 1280, fps: 30, play: 'backward' }, /too much to play backwards/) }],
    ['trim fast copy', async () => { const r = await job('trim', src, { start: 0, end: 2, fast: true }); near((await info(r.path)).duration, 2, 0.2); await decodes(r.path) }],
    ['resize', async () => { const r = await job('resize', src, { mode: 'px', lock: true, width: 641 }); const i = await info(r.path); eq([i.width, i.height], [642, 362]); near(i.duration, 6, 0.1) }],
    ['crop', async () => { const r = await job('crop', src, { rect: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, ratio: 1 }); const i = await info(r.path); eq([i.width, i.height], [360, 360]) }],
    ['crop rotated clip', async () => { const r = await job('crop', rotd, { rect: { x: 0, y: 0, w: 1, h: 0.5 } }); const i = await info(r.path); eq([i.width, i.height], [720, 640]) }],
    ['compress with crf and height cap', async () => { const r = await job('compress', src, { quality: 55, codec: 'h264', maxHeight: 480 }); const i = await info(r.path); eq(i.height, 480); ok(r.size < r.srcSize, 'smaller'); return `${r.srcSize} to ${r.size}` }],
    ['compress to target size', async () => { const r = await job('compress', src, { targetBytes: 1500000, codec: 'h264' }); near(r.size, 1500000, 150000); return `${r.size}` }],
    ['compress hevc, av1, vp9', async () => { const o = []; for (const c of ['hevc', 'av1', 'vp9']) { const r = await job('compress', src, { quality: 55, codec: c, maxHeight: 360 }); const i = await info(r.path); eq(i.vcodec, c); o.push(`${c} ${r.size}`); await decodes(r.path) } return o.join(', ') }],
    ['compress a MOV to av1 gives an MP4', async () => { const p = { quality: 60, codec: 'av1' }, e = await estimateVideo(mov, p, ctx()), r = await job('compress', mov, p); ok(r.path.endsWith('.mp4') && e.size > 0, r.path); eq((await info(r.path)).vcodec, 'av1'); await decodes(r.path) }],
    ['convert looks at every audio track', async () => {
      const two = path.join(S, 'two.mkv'); await ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-f', 'lavfi', '-i', 'sine=f=900:d=2', '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a:0', 'aac', '-c:a:1', 'flac', two)
      for (const [f, codec] of [['mov', 'aac'], ['mp4', 'aac'], ['avi', 'mp3'], ['mkv', 'flac']]) { const r = await job('convert', two, { format: f }); const a = (await info(r.path)).acodecs; eq([a.length, a[1]], [2, codec], f); await decodes(r.path) }
    }],
    ['compress estimate is close', async () => { const p = { quality: 60, codec: 'h264' }; const e = await estimateVideo(src, p, ctx()), r = await job('compress', src, p); near(e.size / r.size, 1, 0.3); return `${e.size} vs ${r.size}` }],
    ...['mp4', 'mov', 'mkv', 'webm', 'avi', 'gif'].map((f) => [`convert mp4 to ${f}`, async () => { const r = await job('convert', f === 'mp4' ? mkv : src, { format: f, quality: 70 }); const i = await info(r.path); near(i.duration, f === 'mp4' ? 2 : 6, 0.2); await decodes(r.path); return `${i.vcodec}/${i.acodec}` }] as [string, () => Promise<any>]),
    ['convert webm, avi, wmv to mp4', async () => { for (const f of [webm, avi, wmv, tall]) { const r = await job('convert', f, { format: 'mp4' }); const i = await info(r.path); eq(i.format, 'mp4'); await decodes(r.path) } }],
    ['convert hdr to sdr with note', async () => { const r = await job('convert', hdr, { format: 'mp4', codec: 'h264' }); ok(/HDR/.test(r.all.warnings.join()), 'warning'); eq((await info(r.path)).hdr, false) }],
    ['extract frame', async () => { for (const f of ['png', 'jpeg', 'webp']) { const r = await job('extract', src, { what: 'frame', time: 2.5, format: f }); eq([(await sharp(r.path).metadata()).width], [1280]) } await job('extract', src, { what: 'frame', time: 99 }) }],
    ['extract audio', async () => { for (const f of ['mp3', 'm4a', 'wav', 'flac', 'opus']) { const r = await job('extract', src, { what: 'audio', format: f }); ok(r.size > 5000, f); await decodes(r.path) } }],
    ['edit through lut', async () => { const r = await job('edit', src, { ...NEUTRAL, saturation: -100, sharpness: 30 }); const fr = await job('extract', r.path, { what: 'frame', time: 1 }); const st = await sharp(fr.path).stats(); near(st.channels[0].mean, st.channels[2].mean, 2.5) }],
    ['edit neutral keeps colour', async () => { const r = await job('edit', src, NEUTRAL); const g = async (p: string) => (await sharp((await job('extract', p, { what: 'frame', time: 1 })).path).stats()).channels.map((c) => c.mean); const a = await g(src), b = await g(r.path); a.forEach((v, i) => near(b[i], v, 3)) }],
    ['annotate only inside its time range', async () => {
      const png = await sharp(Buffer.from('<svg width="1280" height="720"><rect x="600" y="300" width="80" height="80" fill="#ffffff"/></svg>')).png().toBuffer()
      const r = await job('annotate', src, { layers: { [src]: [{ png, start: 1, end: 3 }, { png, start: 4, end: 5 }] } })
      const px = async (time: number) => (await at((await job('extract', r.path, { what: 'frame', time })).path, 0.5, 0.47)).slice(0, 3)
      like(await px(2), [255, 255, 255], 6); like(await px(4.5), [255, 255, 255], 6); ok((await px(3.5)).some((v) => v < 235), 'visible outside range')
    }],
    ['metadata set and removed', async () => {
      for (const f of [src, mov, mkv, webm]) { const r = await job('metadata', f, { fields: { title: 'Nÿ titel', author: 'Bo' } }); eq((await readMeta(r.path, 'video', 'mp4')).fields.title, 'Nÿ titel', f) }
      const c = await job('metadata', src, { remove: 'all' }); const m = await readMeta(c.path, 'video', 'mp4'); eq([m.fields.title, m.hasLocation], ['', false])
      eq((await readMeta(src, 'video', 'mp4')).hasLocation, true); eq((await readMeta((await job('metadata', src, { remove: 'location' })).path, 'video', 'mp4')).hasLocation, false)
    }],
    ['a date reads back as it was entered, in any time zone', async () => {
      const was = process.env.TZ
      try { for (const z of ['America/New_York', 'Asia/Riyadh', 'Asia/Kolkata', 'UTC']) { process.env.TZ = z; for (const f of [src, mov, mkv, webm]) for (const d of ['2024-01-10T23:30', '2024-07-10T01:30']) eq((await readMeta((await job('metadata', f, { fields: { date: d } })).path, 'video', 'mp4')).fields.date, d + ':00', z + ' ' + path.extname(f)) } }
      finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was }
    }],
    ['speed 2x, 0.25x, no pitch', async () => { near((await info((await job('speed', src, { factor: 2 })).path)).duration, 3, 0.1); near((await info((await job('speed', mov, { factor: 0.25 })).path)).duration, 8, 0.3); near((await info((await job('speed', src, { factor: 4, keepPitch: false })).path)).duration, 1.5, 0.1); await job('speed', silent, { factor: 1.5 }) }],
    ['rotate and flip', async () => { const r = await job('rotate', src, { steps: ['right'] }); const i = await info(r.path); eq([i.width, i.height], [720, 1280]); await job('rotate', webm, { steps: ['half', 'fliph'] }) }],
    ['mute is lossless', async () => { for (const f of [src, mov, mkv, webm, avi]) { const r = await job('mute', f, {}); eq((await info(r.path)).acodec, undefined) } await rejects('mute', silent, {}, /no audio/) }],
    ['colors stay as the preview shows them', async () => {
      // What Chromium shows for this red, measured in the app's own window. HD and VP9 are read one way, small H.264 the other.
      const HD = [213, 73, 37], SD = [201, 61, 40], said: string[] = []
      const px = async (b: Buffer | string) => [...(await sharp(b).removeAlpha().raw().toBuffer()).subarray(0, 3)]
      const same = async (n: string, got: number[], want: number[], most = 4) => { const d = Math.max(...got.map((v, i) => Math.abs(v - want[i]))); if (d > most) said.push(`${n} ${got} instead of ${want}`) }
      const first = async (f: string) => { await fs.writeFile(f + '.png', (await ff('-i', f, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1')).stdout); return px(f + '.png') }
      await Promise.all(([['1280x720', 'mp4', HD, '-c:v', 'libx264'], ['640x360', 'mp4', SD, '-c:v', 'libx264'], ['640x360', 'webm', HD, '-c:v', 'libvpx-vp9', '-deadline', 'realtime'], ['1280x720', 'mkv', SD, '-c:v', 'libx264', '-colorspace', 'smpte170m']] as [string, string, number[], ...string[]][]).map(async ([size, ext, want, ...codec], i) => {
        const f = path.join(S, `red${i}.${ext}`), n = `${size} ${ext}`; await ff('-f', 'lavfi', '-i', `color=c=0xC83C28:s=${size}:r=10:d=1,format=yuv420p`, ...codec, f)
        const s = await probe(f); if (i < 3) ok(s.matrix, n + ' already says its colors')
        await same(n + ' resize', await first((await job('resize', f, { mode: 'percent', percent: 50 })).path), want)
        await same(n + ' frame', await px((await job('extract', f, { what: 'frame', time: 0.3 })).path), want)
        await same(n + ' gif', await px((await job('gif', f, { width: 200, fps: 5 })).path), want, 6) // a GIF rounds its few colors
        const p = await proxy(f, ctx()); eq((await probe(p)).matrix, undefined, n + ' preview copy does not say its colors'); await same(n + ' preview copy', await first(p), want)
        await same(n + ' timeline', await px(Buffer.from((await filmstrip(f, 1))[0].split(',')[1], 'base64')), want)
      }))
      ok(!said.length, said.join('; '))
    }],
    ['filmstrip and proxy', async () => { eq((await filmstrip(src, 8)).filter(Boolean).length, 8); eq((await info(await proxy(mkv, ctx()))).vcodec, 'h264') }],
    ['odd sizes and old containers re-encode', async () => { await decodes((await job('rotate', tall, { steps: ['left'] })).path); ok((await job('edit', wmv, NEUTRAL)).path.endsWith('.mp4'), 'mp4'); await decodes((await job('trim', avi, { start: 0.5, end: 1.5 })).path) }],
    ['progress is real and rises', async () => { const seen: number[] = []; await runJob({ op: 'compress', files: [src], params: { quality: 50, codec: 'hevc' }, dest: { dir: O } }, { ...ctx(), progress: (f) => seen.push(f) }); ok(seen.length >= 3 && seen.every((v, i) => !i || v >= seen[i - 1]) && seen.at(-1) === 1, JSON.stringify(seen.slice(0, 9))); return `${seen.length} updates` }],
  ])
}

async function errors() {
  await t('unsupported extension', async () => { const p = path.join(S, 'a.docx'); await fs.writeFile(p, 'x'); await probeFile(p).then(() => { throw new Error('accepted') }, (e) => ok(/not supported/.test(e.message), e.message)) })
  for (const n of ['junk.jpg', 'junk.png', 'junk.heic', 'junk.mp4', 'junk.mkv']) await t(`corrupt ${n}`, async () => { const p = path.join(S, n); await fs.writeFile(p, Buffer.from('this is not media at all '.repeat(50))); return rejects(n.endsWith('4') || n.endsWith('v') ? 'mute' : 'resize', p, { mode: 'percent', percent: 50 }, /damaged|not an image/) })
  await t('truncated jpeg, png and mp4', async () => {
    const j = path.join(S, 'cut.jpg'), g = path.join(S, 'cut.png'), noise = sharp({ create: { width: 900, height: 900, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 40 } } as any })
    for (const [p, b] of [[j, await noise.clone().jpeg().toBuffer()], [g, await noise.clone().png().toBuffer()]] as const) { await fs.writeFile(p, b.subarray(0, b.length >> 1)); await rejects('convert', p, { format: 'webp', quality: 80 }, /damaged/) }
    const v = path.join(S, 'cut.mp4'); await ff('-f', 'lavfi', '-i', 'testsrc2=d=2', v); const b = await fs.readFile(v); await fs.writeFile(v, b.subarray(0, b.length >> 1)); await rejects('mute', v, {}, /damaged/)
  })
  await t('missing file', () => rejects('mute', path.join(S, 'gone.mp4'), {}, /no longer there/))
  await t('impossible video target', async () => { const v = path.join(S, 'v.mp4'); await ff('-f', 'lavfi', '-i', 'testsrc2=d=4:s=640x360', v); return rejects('compress', v, { targetBytes: 5000 }, /too small/) })
  await t('cancel stops FFmpeg and leaves nothing', async () => {
    const v = path.join(S, 'long.mp4'); await ff('-f', 'lavfi', '-i', 'testsrc2=d=60:s=1280x720:r=30', '-preset', 'ultrafast', v)
    const out = path.join(dir, 'cancelled'); const ac = new AbortController(); let t0 = 0; setTimeout(() => { t0 = Date.now(); ac.abort() }, 1500)
    await runJob({ op: 'compress', files: [v], params: { quality: 60, codec: 'hevc' }, dest: { dir: out } }, { ...ctx(), signal: ac.signal }).then(() => { throw new Error('finished') }, (e) => eq(e.message, 'Cancelled'))
    const took = Date.now() - t0; eq(await fs.readdir(out), []); ok(took < (process.env.GITHUB_ACTIONS ? 15000 : 2500), `took ${took}ms to stop`); return `stopped in ${took}ms`
  })
  await t('unwritable destination', async () => { // a folder that refuses new files even to an administrator
    const p = path.join(S, 'fine.jpg'), locked = path.join(dir, 'locked'); await sharp({ create: { width: 90, height: 90, channels: 3, background: '#467' } }).jpeg().toFile(p); await fs.mkdir(locked)
    await sh('icacls', [locked, '/deny', '*S-1-1-0:(OI)(CI)(WD,AD)'])
    try { const r = await runJob({ op: 'resize', files: [p], params: { mode: 'percent', percent: 50 }, dest: { dir: locked } }, ctx()); ok(r.errors.length, 'no error'); ok(/denied/.test(r.errors[0].message), r.errors[0].message); return r.errors[0].message }
    finally { await sh('icacls', [locked, '/remove:d', '*S-1-1-0']) }
  })
  await t('settings survive a damaged file', async () => {
    const f = path.join(dir, 'profile', 'settings.json'); eq(loadStore(f), {}); saveStore(f, { language: 'ar', quality: 70 }); saveStore(f, { language: 'ar', quality: 71 }); eq(loadStore(f).quality, 71)
    const good = await fs.readFile(f)
    for (const bad of [good.subarray(0, 20), Buffer.alloc(0), Buffer.alloc(good.length), Buffer.from('null'), Buffer.from('[1]')]) { await fs.writeFile(f, bad); eq(loadStore(f), { language: 'ar', quality: 71 }) }
    await fs.rm(f); eq(loadStore(f).quality, 71); saveStore(f, { quality: 72 }); eq(loadStore(f), { quality: 72 }); eq((await fs.readdir(path.dirname(f))).sort(), ['settings.json', 'settings.json.bak'])
    await fs.writeFile(f, '{'); await fs.writeFile(f + '.bak', '{'); eq(loadStore(f), {})
  })
  await t('280 megapixel image', async () => { // more than the picture library allows by itself
    const p = path.join(S, 'vast.png'), rect = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }; await sharp({ create: { width: 17000, height: 16500, channels: 3, background: '#8ac' }, limitInputPixels: false } as any).png({ compressionLevel: 1 }).toFile(p)
    await job('redact', p, { regions: [{ ...rect, style: 'pixelate', color: '#000' }] }); await job('addbg', p, { removeBg: false, background: 'color', color: '#fff', padding: 2, radius: 10, shadow: 0, ratio: null, bgBlur: 0 }); return `peak ${(process.resourceUsage().maxRSS / 1024) | 0} MB`
  })
  await t('100 megapixel image', async () => { const p = path.join(S, 'huge.jpg'); await sharp({ create: { width: 12000, height: 8400, channels: 3, background: '#467' } }).jpeg().toFile(p); await job('resize', p, { mode: 'percent', percent: 50 }); await job('edit', p, { ...NEUTRAL, contrast: 20 }); return `peak ${(process.resourceUsage().maxRSS / 1024) | 0} MB` })
}

async function twitch() {
  const look = (o: any = {}) => ({ kind: 'emote', fit: 'whole', cut: false, frame: 0, ...o }) as any
  const rolls = async (name: string, w: number, h: number, n: number, delay: number | number[], paint: (x: number, y: number, f: number) => number[]) => {
    const px = Buffer.alloc(w * h * 4 * n); for (let f = 0, o = 0; f < n; f++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) px.set(paint(x, y, f), o)
    const p = path.join(S, name); await sharp(px, { raw: { width: w, height: h * n, channels: 4, pageHeight: h } as any, limitInputPixels: 2e9 }).gif({ delay: Array.isArray(delay) ? delay : Array(n).fill(delay), loop: 0 }).toFile(p); return p
  }
  const ball = (w: number, h: number, step: number) => (x: number, y: number, f: number) => (Math.hypot(x - 50 - f * step, y - h / 2) < 40 ? [255, 40, 90, 255] : [0, 0, 0, 0])
  // Each file is read again and held against Twitch's rules.
  const rules = async (r: any, kind: 'emote' | 'badge') => { eq(r.files.map((f: any) => f.size), [...TWITCH[kind].sizes]); for (const f of r.files) { const m = await sharp(f.path, { animated: true }).metadata(); eq([m.width, m.pageHeight ?? m.height], [f.size, f.size], 'size'); eq(m.format, r.animated ? 'gif' : 'png'); eq(f.bytes, (await fs.stat(f.path)).size); ok(f.bytes <= (r.animated ? TWITCH.emote.gif : TWITCH[kind].png), `${f.size} is ${f.bytes} bytes`); if (r.animated) ok((m.pages ?? 1) <= 60, `${m.pages} frames`) } }
  const at = async (f: string, x: number, y: number) => { const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); const o = (y * info.width + x) * 4; return [...data.subarray(o, o + 4)] }

  const wide = path.join(S, 'wide ünï.png'); await sharp({ create: { width: 600, height: 300, channels: 4, background: '#0000' } }).composite([{ input: Buffer.from('<svg width="600" height="300"><rect x="100" width="400" height="300" fill="#2060ff"/><rect x="250" y="100" width="100" height="100" fill="#ff3366" fill-opacity="0.5"/></svg>') }]).png().toFile(wide)
  await t('emote: three PNG sizes, clear parts stay clear', async () => { const r = await makeTwitch(wide, look(), ctx()); await rules(r, 'emote'); ok(!r.opaque, 'opaque'); eq((await at(r.files[0].path, 2, 2))[3], 0, 'corner'); const c = await at(r.files[0].path, 30, 56); near(c[0], 32, 3); near(c[2], 255, 3); eq(c[3], 255) })
  await t('badge: three PNG sizes under 25 KB', async () => { const n = path.join(S, 'noise.png'); await sharp({ create: { width: 800, height: 800, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 80 } } as any }).png().toFile(n); const r = await makeTwitch(n, look({ kind: 'badge' }), ctx()); await rules(r, 'badge'); ok(r.opaque, 'should say that nothing is clear'); return r.files.map((f) => f.bytes).join(', ') + ' bytes' })
  await t('fill crops, whole keeps', async () => { const a = await makeTwitch(wide, look({ fit: 'fill' }), ctx()); eq((await at(a.files[0].path, 2, 2))[3], 255) })
  await t('half-clear edges keep their color', async () => { const p = path.join(S, 'soft.png'); await sharp({ create: { width: 400, height: 400, channels: 4, background: { r: 250, g: 20, b: 60, alpha: 0.5 } } }).png().toFile(p); const c = await at((await makeTwitch(p, look(), ctx())).files[1].path, 20, 20); near(c[0], 250, 3); near(c[1], 20, 3); near(c[3], 128, 2) })
  for (const [n, make] of [['jpeg', (s: any, p: string) => s.jpeg().toFile(p)], ['webp', (s: any, p: string) => s.webp().toFile(p)], ['tiff', (s: any, p: string) => s.tiff().toFile(p)]] as const) await t(`from ${n}, turned the right way up`, async () => { const p = path.join(S, 'in.' + n); await make(sharp({ create: { width: 90, height: 300, channels: 3, background: '#30a060' } }).withMetadata({ orientation: n === 'jpeg' ? 6 : 1 }), p); const r = await makeTwitch(p, look(), ctx()); await rules(r, 'emote'); eq((await at(r.files[0].path, 3, 56))[3] > 0, n === 'jpeg', 'direction'); ok(r.opaque, 'a photo with room around it has no clear background') })
  await t('moving emote keeps every frame, its speed and its clear parts', async () => {
    const d = [40, 80, 120, 200, 50, 60, 70, 90, 100, 110], p = await rolls('ball.gif', 300, 200, 10, d, ball(300, 200, 20)), r = await makeTwitch(p, look(), ctx()); await rules(r, 'emote'); eq([r.animated, r.had, r.frames, r.opaque], [true, 10, 10, false])
    for (const f of r.files) { const m = await sharp(f.path, { animated: true }).metadata(); eq(m.delay, d); eq(m.loop, 0) }
    for (const i of [0, 9]) { const { data } = await sharp(r.files[0].path, { page: i }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), x = Math.round((50 + i * 20) * 112 / 300), o = (56 * 112 + x) * 4; eq(data[o + 3], 255, 'ball in frame ' + i); eq(data[(56 * 112 + (i ? 4 : 100)) * 4 + 3], 0, 'trail in frame ' + i) }
  })
  await t('a long animation comes down to 60 frames and keeps its length', async () => { const p = await rolls('long.gif', 200, 200, 150, 30, ball(200, 200, 0.8)), r = await makeTwitch(p, look(), ctx()); await rules(r, 'emote'); eq([r.had, r.frames], [150, 60]); near((await sharp(r.files[2].path, { animated: true }).metadata()).delay!.reduce((a, b) => a + b), 4500, 10, 'length') })
  await t('a busy animation is squeezed under 512 KB', async () => { let k = 7; const rnd = () => (k = (k * 16807) % 2147483647) & 255, p = await rolls('busy.gif', 128, 128, 80, 40, () => [rnd(), rnd(), rnd(), 255]), r = await makeTwitch(p, look(), ctx()); await rules(r, 'emote'); return `${r.frames} frames, ${r.files.map((f) => f.bytes).join(', ')} bytes` })
  await t('frames without a delay play at the usual speed', async () => { const p = await rolls('quick.gif', 120, 120, 5, 0, ball(120, 120, 5)); eq((await sharp((await makeTwitch(p, look(), ctx())).files[0].path, { animated: true }).metadata()).delay, Array(5).fill(100)) })
  await t('moving WEBP becomes a GIF', async () => { const g = path.join(S, 'ball.gif'), p = path.join(S, 'ball.webp'); await sharp(g, { animated: true }).webp().toFile(p); const r = await makeTwitch(p, look(), ctx()); await rules(r, 'emote'); eq(r.frames, 10) })
  await t('badge from a GIF is the chosen frame', async () => { const g = path.join(S, 'ball.gif'); for (const i of [0, 9]) { const r = await makeTwitch(g, look({ kind: 'badge', frame: i }), ctx()); await rules(r, 'badge'); eq(r.animated, false); eq((await at(r.files[0].path, Math.round((50 + i * 20) * 72 / 300), 36))[3], 255, 'frame ' + i) } })
  await t('a tiny picture is noticed', async () => { const p = path.join(S, 'tiny.png'); await sharp({ create: { width: 40, height: 40, channels: 4, background: '#f00' } }).png().toFile(p); ok((await makeTwitch(p, look(), ctx())).small, 'not noticed') })
  await t('junk is explained', async () => { const p = path.join(S, 'junk.gif'); await fs.writeFile(p, 'nope'.repeat(99)); await makeTwitch(p, look(), ctx()).then(() => { throw new Error('worked') }, (e) => ok(/damaged/.test(e.message), e.message)) })
  await t('frame plan', async () => { const f = fewer(Array(100).fill(50), 60); eq(f.pick.length, 60); eq(f.delay.reduce((a, b) => a + b), 5000); eq(f.pick[0], 0); ok(f.delay.every((d) => d >= 20), 'too short'); eq(fewer([10, 20], 60).pick, [0, 1]) })
  await t('names Windows accepts', async () => { eq(['a/b:c?', 'CON', '  ', 'dots...', 'مرحبا', '../..'].map(tidy), ['a b c', 'CON_', 'picture', 'dots', 'مرحبا', '.. ..'.replace(/[. ]+$/, '') || 'picture']) })
  await t('ZIP and folder hold every size, with Arabic and repeated names', async () => {
    const e = await makeTwitch(path.join(S, 'ball.gif'), look(), ctx()), b = await makeTwitch(wide, look({ kind: 'badge' }), ctx()), items: any = [{ name: 'مرحبا', kind: 'emote', files: e.files }, { name: 'Hi', kind: 'badge', files: b.files }, { name: 'hi', kind: 'badge', files: b.files }]
    const want = ['Badges/Hi/Hi-18.png', 'Badges/Hi/Hi-36.png', 'Badges/Hi/Hi-72.png', 'Badges/hi (2)/hi (2)-18.png', 'Badges/hi (2)/hi (2)-36.png', 'Badges/hi (2)/hi (2)-72.png', 'Emotes/مرحبا/مرحبا-112.gif', 'Emotes/مرحبا/مرحبا-28.gif', 'Emotes/مرحبا/مرحبا-56.gif']
    const tree = async (d: string) => (await fs.readdir(d, { recursive: true, withFileTypes: true })).filter((x) => x.isFile()).map((x) => path.relative(d, path.join(x.parentPath, x.name)).replaceAll('\\', '/')).sort()
    const z = path.join(O, 'all.zip'), out = path.join(dir, 'unzipped'); eq(await saveTwitch(items, { zip: z }, ctx()), z); await saveTwitch(items, { zip: z }, ctx()) // named in Save As, so it is replaced
    await sh('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${z}', '${out}')`]); eq(await tree(path.join(out, 'NOVI Studio')), want.sort())
    for (const l of layout(items)) ok((await fs.readFile(path.join(out, 'NOVI Studio', l.to))).equals(await fs.readFile(l.from)), l.to + ' changed')
    const a = await saveTwitch(items, { dir: O }, ctx()), c = await saveTwitch(items, { dir: O }, ctx()); eq([path.basename(a), path.basename(c)], ['NOVI Studio', 'NOVI Studio (2)']); eq(await tree(c), want)
  })
}

;(async () => {
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(S, { recursive: true }); await fs.mkdir(O, { recursive: true })
  await ({ image: images, video: videos, errors, twitch } as any)[suite]()
  console.log(`${suite}: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})()
