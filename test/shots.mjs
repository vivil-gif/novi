// Opens the real app and captures the wheel and every editor. node test/shots.mjs <samples> <output>
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
const [samples, out, only] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const ud = path.join(out, 'profile'); rmSync(ud, { recursive: true, force: true })
const app = await electron.launch({ args: ['.', `--user-data-dir=${ud}`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe' })
app.process().stderr.on('data', (d) => { const s = d.toString(); if (/error/i.test(s) && !/DevTools|gpu|cache/i.test(s)) console.log('stderr', s.slice(0, 300)) })
const page = async (n) => { for (let i = 0; i < 80; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await new Promise((r) => setTimeout(r, 100)) } throw new Error('no window ' + n) }
const wheel = await page('wheel.html')
const watch = (p, n) => { p.on('pageerror', (e) => console.log(n, 'PAGE ERROR', e.message)); p.on('console', (m) => m.type() === 'error' && console.log(n, 'console', m.text())) }
watch(wheel, 'wheel')
const snap = async (p, n, bg) => { const b = await p.screenshot({ omitBackground: !!bg }); await (bg ? sharp(b).flatten({ background: bg }) : sharp(b)).png().toFile(path.join(out, n + '.png')) }
const f = (n) => path.join(samples, n)
const open = async (...files) => { await wheel.evaluate((x) => novi.openFiles(x), files); await wheel.waitForSelector('.facts', { state: 'attached' }); await wheel.waitForTimeout(600) }
const want = (n) => !only || only.split(',').includes(n)
const seg = (l) => wheel.getByRole('menuitem', { name: l + '.' })
if (want('wheel')) {
  await wheel.evaluate(() => novi.openFiles([])); await wheel.waitForTimeout(700); await snap(wheel, 'w-home', '#0a0a0e')
  await open(f('photo.jpg')); await snap(wheel, 'w-image', '#0a0a0e')
  await seg('ANNOTATE').hover(); await wheel.waitForTimeout(300); await snap(wheel, 'w-image-hover', '#0a0a0e')
  await seg('CONVERT').click(); await wheel.waitForTimeout(600); await snap(wheel, 'w-convert', '#0a0a0e')
  await seg('PNG').click(); await wheel.waitForSelector('.badge'); await wheel.waitForTimeout(700); await snap(wheel, 'w-done', '#0a0a0e')
  await seg('UNDO').click(); await wheel.waitForTimeout(700); await snap(wheel, 'w-undone', '#0a0a0e')
  await open(f('clip.mp4')); await snap(wheel, 'w-video', '#e9edf2')
  await open(f('photo.jpg'), f('alpha.png'), f('clip.mp4')); await snap(wheel, 'w-mixed', '#0a0a0e')
}
if (want("wheel")) await wheel.mouse.move(5, 700)
for (const [kind, file, tools] of [['i', 'photo.jpg', ['edit', 'resize', 'crop', 'compress', 'convert', 'metadata', 'redact', 'annotate', 'addbg']], ['v', 'clip.mp4', ['edit', 'trim', 'resize', 'compress', 'crop', 'convert', 'extract', 'annotate', 'metadata', 'speed']]]) for (const t of tools) {
  if (!want(kind + '-' + t) && !want(kind)) continue
  await open(f(file)); const files = await wheel.evaluate((x) => 0)
  const lab = { addbg: 'ADD BG', extract: 'EXTRACT', convert: 'CONVERT', speed: 'SPEED' }[t] ?? t.toUpperCase()
  await seg(lab).click(); await wheel.waitForTimeout(200)
  if (t === 'convert') await wheel.getByText('Quality and more options').click()
  if (t === 'extract') await seg('FRAME').click()
  if (t === 'speed') await seg('CUSTOM').click()
  await new Promise((r) => setTimeout(r, 300))
  const ed = await page('editor.html'); watch(ed, kind + '-' + t)
  await ed.waitForSelector('.export'); await ed.waitForTimeout(t === 'compress' && kind === 'v' ? 5000 : 1800)
  await snap(ed, `${kind}-${t}`)
  await ed.evaluate(() => { novi.editorClose() }).catch(() => {}); await new Promise((r) => setTimeout(r, 350))
}
await app.evaluate(({ app }) => app.quit()).catch(() => {})
