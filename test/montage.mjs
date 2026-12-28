import sharp from 'sharp'
const [out, w, cols, ...files] = process.argv.slice(2)
const W = +w, C = +cols
const t = await Promise.all(files.map((f) => sharp(f).resize(W).png().toBuffer({ resolveWithObject: true })))
const H = Math.max(...t.map((x) => x.info.height)) + 6
await sharp({ create: { width: C * (W + 6), height: Math.ceil(t.length / C) * H, channels: 3, background: '#a0a' } }).composite(t.map((x, i) => ({ input: x.data, left: (i % C) * (W + 6), top: Math.floor(i / C) * H }))).png().toFile(out)
