// Measures how much work each movement costs and how even its frames are.   node test/smooth.mjs <samples> <work> [size]
import { _electron as electron } from 'playwright-core'
import { appendFileSync, copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const [samples, work, size = '1'] = process.argv.slice(2), dir = path.resolve(work), sleep = (ms) => new Promise((r) => setTimeout(r, ms)); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
const feed = path.join(dir, 'feed'), P = path.join(dir, 'photo.jpg'); writeFileSync(feed, ''); copyFileSync(path.join(samples, 'photo.jpg'), P)
const app = await electron.launch({ args: ['.', `--user-data-dir=${dir}/profile`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: feed } })
const page = async (n) => { for (let i = 0; i < 200; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(50) } throw new Error(n + ' is missing') }
const say = (o) => appendFileSync(feed, JSON.stringify(o) + '\n')
const w = await page('wheel'); await w.waitForFunction(() => window.novi); await w.evaluate((s) => novi.setSettings({ wheelScale: s }), +size)
const rows = {}
const measure = async (name, p, ms, start, stop) => {
  const cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable'); const m = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]))
  const runs = []
  for (let i = 0; i < 5; i++) {
    const a = await m(), t0 = Date.now(), gaps = p.evaluate((ms) => new Promise((r) => { const g = [], d = []; let last = 0, was = 0, jump = 0; const disk = document.querySelector('.ringplate'); const end = performance.now() + ms, f = (t) => { if (last) g.push(t - last); last = t; const now = disk?.isConnected ? disk.getBoundingClientRect().width * outerWidth / innerWidth : 0; if (was && now) jump = Math.max(jump, Math.abs(now - was)); was = now; if (performance.now() < end) requestAnimationFrame(f); else r({ g, jump }) }; requestAnimationFrame(f); setTimeout(() => r({ g, jump }), ms + 400) }), ms)
    await start(i); await sleep(Math.max(0, ms - (Date.now() - t0))); const { g, jump } = await gaps, b = await m(); await stop?.(i); await sleep(350)
    runs.push({ busy: (b.TaskDuration - a.TaskDuration) * 1000, worst: Math.max(0, ...g.slice(1)), late: g.slice(1).filter((x) => x > 25).length, frames: g.length, jump })
  }
  const mid = (k) => runs.map((r) => r[k]).sort((x, y) => x - y)[2]; rows[name] = { busy: mid('busy'), worst: mid('worst'), late: mid('late'), frames: mid('frames'), jump: mid('jump') }; await cdp.detach()
}
await w.evaluate((p) => novi.openFiles([p]), P); await sleep(1200); const hide = () => w.evaluate(() => novi.hideWheel())
await hide(); await sleep(400)
await measure('open the wheel', w, 600, () => w.evaluate((p) => { novi.openFiles([p]) }, P), async () => { await hide(); await sleep(300) })
await w.evaluate((p) => novi.openFiles([p]), P); await sleep(700)
await measure('change the menu', w, 500, (i) => i % 2 ? w.keyboard.press('Escape') : w.evaluate(() => [...document.querySelectorAll('.seg')].find((g) => g.querySelector('text').textContent === 'CONVERT').dispatchEvent(new MouseEvent('click', { bubbles: true }))))
await hide(); await sleep(400)
const at = await app.evaluate(({ screen }) => { screen.getCursorScreenPoint = () => global.pt; global.pt = { x: 700, y: 500 }; return screen.dipToScreenPoint(global.pt) })
await measure('move while holding', w, 900, async () => { say({ hold: [P], ...at }); await sleep(300); await app.evaluate(async () => { for (let i = 0; i < 45; i++) { global.pt = { x: Math.round(700 + 55 * Math.sin(i / 7)), y: Math.round(500 + 55 * Math.cos(i / 7)) }; await new Promise((r) => setTimeout(r, 12)) } global.pt = { x: 700, y: 500 } }) }, async () => { say({ cancel: true }); await sleep(500) })
await w.evaluate((p) => { novi.openFiles([p]) }, P); await sleep(600)
await measure('resize with the slider', w, 700, async () => { for (let i = 0; i < 12; i++) { await w.evaluate((s) => novi.setSettings({ wheelScale: s }), 0.7 + 0.05 * i); await sleep(35) } })
await w.evaluate((f) => novi.openTool('edit', f), [{ path: P, id: P, name: 'photo.jpg', kind: 'image', format: 'jpeg', size: 1, width: 3000, height: 1876 }]).catch((e) => console.log(e.message)); const ed = await page('editor'); await ed.waitForSelector('.export'); await sleep(1200)
await measure('resize the editor', ed, 700, () => app.evaluate(async ({ BrowserWindow }) => { const e = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('editor')), b = e.getBounds(); for (let i = 0; i < 30; i++) { e.setSize(b.width - Math.round(120 * Math.sin((i / 30) * Math.PI)), b.height - Math.round(80 * Math.sin((i / 30) * Math.PI))); await new Promise((r) => setTimeout(r, 16)) } e.setBounds(b) }))
for (const [n, r] of Object.entries(rows)) console.log(`${n.padEnd(24)} work ${r.busy.toFixed(0).padStart(4)} ms   longest frame ${r.worst.toFixed(0).padStart(3)} ms   late frames ${r.late} of ${r.frames}${n.includes('slider') ? `   biggest jump ${r.jump.toFixed(0)} px` : ''}`)
await app.close(); process.exit()
