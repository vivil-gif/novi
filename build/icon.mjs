// Renders the logo drawn in logo.mjs for the app icon, the windows and the installer.
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'
import { svg } from './logo.mjs'
// Below 64 pixels the name cannot be read, so small icons show the star alone.
const fit = (s, small = s < 64) => sharp(Buffer.from(svg('silver', small)), { density: 144 }).resize(s, s, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const png = await Promise.all(sizes.map((s) => fit(s)))
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4)
let off = head.length
sizes.forEach((s, i) => { const o = 6 + i * 16; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(png[i].length, o + 8); head.writeUInt32LE(off, o + 12); off += png[i].length })
mkdirSync('dist', { recursive: true })
for (const f of ['dist/icon.ico', 'build/icon.ico']) writeFileSync(f, Buffer.concat([head, ...png]))
writeFileSync('build/logo.png', await fit(384))
writeFileSync('build/logo-small.png', await fit(128, true))
// The installer's side picture has to be a 24-bit BMP, stored bottom row first.
const W = 164, H = 314, row = (W * 3 + 3) & ~3
const px = await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } }).composite([{ input: await fit(148), left: 8, top: 70 }]).removeAlpha().raw().toBuffer()
const bmp = Buffer.alloc(54 + row * H); bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(W, 18); bmp.writeInt32LE(H, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28)
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3, o = 54 + (H - 1 - y) * row + x * 3; bmp[o] = px[i + 2]; bmp[o + 1] = px[i + 1]; bmp[o + 2] = px[i] }
writeFileSync('build/sidebar.bmp', bmp)
// Store and Start menu pictures. "unplated" ones keep Windows from drawing a colored square behind the star.
mkdirSync('build/appx', { recursive: true })
const tile = async (name, w, h, s, small) => writeFileSync(`build/appx/${name}.png`, await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await fit(s, small) }]).png().toBuffer())
for (const k of [100, 200]) {
  const p = (n) => Math.round(n * k / 100), at = `.scale-${k}`
  await tile('StoreLogo' + at, p(50), p(50), p(50)); await tile('Square44x44Logo' + at, p(44), p(44), p(44), true)
  await tile('SmallTile' + at, p(71), p(71), p(56), true); await tile('Square150x150Logo' + at, p(150), p(150), p(110))
  await tile('Wide310x150Logo' + at, p(310), p(150), p(120)); await tile('LargeTile' + at, p(310), p(310), p(220))
}
for (const s of [16, 20, 24, 32, 40, 48, 64, 256]) for (const alt of ['', '_altform-unplated', '_altform-lightunplated']) await tile(`Square44x44Logo.targetsize-${s}${alt}`, s, s, s)
console.log('logo drawn')
