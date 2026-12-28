// Makes the small pictures for NOVI's optional shapes from build/world.py's drawings.   node build/world.mjs <folder with the drawings>
import sharp from 'sharp'
import { mkdirSync, readdirSync } from 'node:fs'
const from = process.argv[2], out = import.meta.dirname + '/world'; mkdirSync(out, { recursive: true })
for (const f of readdirSync(from).filter((f) => /^(moon|cloud-[ab]|star-happy|t-\w+)\.png$/.test(f))) {
  const img = sharp(await sharp(`${from}/${f}`).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 2 }).toBuffer())
  await img.resize({ width: f.startsWith('cloud') ? 720 : 640, withoutEnlargement: true }).webp({ quality: 88, alphaQuality: 92, effort: 6 }).toFile(`${out}/${f.slice(0, -4)}.webp`)
}
