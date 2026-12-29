// node test/run.mjs engine | app [suite]   Runs the suites side by side and prints a summary.
import { spawn } from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
const work = path.join(os.tmpdir(), 'novi-tests')
// On GitHub a failure also becomes a note on the build's page, which can be read without signing in.
const tell = (args, code, out) => {
  if (!process.env.GITHUB_ACTIONS) return
  for (const l of out.split(/\r?\n/).filter((l) => /^ok .*(mean difference|% of one core|seen after|frames per second)/.test(l))) console.log(`::notice title=${path.basename(args[0], path.extname(args[0]))} ${args[1]}::${l.slice(0, 300).replaceAll('%', '%25')}`)
  if (!code) return
  const lines = out.split(/\r?\n/).filter((l) => l.startsWith('FAIL')), note = lines.length ? lines.slice(0, 8) : [`ended with ${code}: ` + out.trim().split(/\r?\n/).slice(-6).join(' | ')]
  for (const l of note) console.log(`::error title=${path.basename(args[0], path.extname(args[0]))} ${args[1]}::${l.slice(0, 900).replaceAll('%', '%25')}`)
}
const go = (args, env = {}) => new Promise((res) => { let o = ''; const p = spawn('node', args, { env: { ...process.env, ...env } }); p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', (c) => { console.log(o); tell(args, c, o); res(c) }) })
// Four at a time: more real windows and encoders than that slow each other past their time limits.
const pool = async (jobs) => { const r = []; let n = 0; await Promise.all([1, 2, 3, 4].map(async () => { while (n < jobs.length) { const i = n++; r[i] = await jobs[i]() } })); return r }
let codes
if (process.argv[2] === 'app') {
  const s = path.join(work, 'samples'); mkdirSync(s, { recursive: true })
  const ff = (...a) => execFileSync('node_modules/ffmpeg-ffprobe-static/ffmpeg.exe', ['-v', 'error', '-y', ...a])
  if (!existsSync(path.join(s, 'clip.mp4'))) {
    ff('-f', 'lavfi', '-i', 'mandelbrot=s=3000x1876', '-frames:v', '1', '-q:v', '2', path.join(s, 'photo.jpg'))
    ff('-f', 'lavfi', '-i', 'gradients=s=1920x1080:d=8:r=30:c0=#274060:c1=#d98f5c:speed=0.02:seed=7,format=yuv420p', '-f', 'lavfi', '-i', 'sine=f=330:d=8', '-c:v', 'libx264', '-crf', '14', '-c:a', 'aac', '-shortest', path.join(s, 'clip.mp4'))
    await sharp({ create: { width: 640, height: 480, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg width="640" height="480"><circle cx="320" cy="240" r="150" fill="#ff3366"/></svg>') }]).png().toFile(path.join(s, 'alpha.png'))
  }
  codes = await pool([['image'], ['video', 'TRIM|GIF|EXTRACT|EDIT|ANNOTATE|CROP|RESIZE'], ['video', 'COMPRESS|one-click|cannot'], ['wheel'], ['hold', 'around|scrolling|middle|WEBP|leaves by|CROP|Windows drags|past the wheel|Escape'], ['hold', 'edge|every monitor|five pages|several|damaged|shrink'], ['hold', 'REMOVE BG'], ['hold', 'logo|covered|unknown folder|switches|settings show'], ['update'], ['rest'], ['game'], ['arabic', 'wheel'], ['arabic', 'image'], ['arabic', 'video'], ['twitch', 'en'], ['twitch', 'ar'], ['keys'], ['settings']].filter(([n]) => !process.argv[3] || n === process.argv[3]).map(([n, only], i) => () => n === 'keys' || n === 'settings' ? go([`test/${n}.mjs`, path.join(work, n)]) : n === 'twitch' ? go(['test/twitch.mjs', s, path.join(work, 'twitch'), only]) : n === 'game' ? go(['test/game.mjs', path.join(work, 'game')]) : n === 'rest' ? go(['test/rest.mjs', s, path.join(work, 'rest')]) : n === 'update' ? go(['test/update.mjs', path.join(work, 'update')]) : n === 'arabic' ? go(['test/arabic.mjs', s, path.join(work, 'arabic-' + only), only]) : go(['test/e2e.mjs', n, s, path.join(work, 'run' + i)], only ? { ONLY: only } : {})))
} else codes = await Promise.all(['image', 'video', 'errors', 'twitch'].map((n) => go(['dist/test-engine.js', n, path.join(work, 'engine')])))
process.exit(codes.some(Boolean) ? 1 : 0)
