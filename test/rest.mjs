// Checks that NOVI stays small and out of the way while a game fills the screen.   node test/rest.mjs <samples> <work>
// On GitHub it also covers the screen with a real window and measures the helper; on somebody's own PC that would be in the way.
import { _electron as electron } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const [samples, work] = process.argv.slice(2), dir = path.resolve(work); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), feed = path.join(dir, 'feed'); writeFileSync(feed, '')
let bad = 0; const ok = (v, m) => { if (!v) throw new Error(m) }
const t = async (n, fn) => { try { console.log('ok   ', n, (await fn()) ?? '') } catch (e) { bad++; console.log(`FAIL  ${n}: ${e.message.split('\n').slice(0, 3).join(' | ')}`) } }
const until = async (f, m, ms = 9000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await f()) return; await sleep(50) } throw new Error('timed out: ' + m) }
const P = path.join(dir, 'photo.jpg'); copyFileSync(path.join(samples, 'photo.jpg'), P)

const app = await electron.launch({ args: ['.', `--user-data-dir=${dir}/profile`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: feed } })
const say = (o) => appendFileSync(feed, JSON.stringify(o) + '\n')
const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ n: /(\w+)\.html/.exec(w.webContents.getURL())?.[1], v: w.isVisible(), l: w.webContents.isLoading() })))
const has = async (n, v) => (await windows()).some((w) => w.n === n && !w.l && (v === undefined || w.v === v))
const kinds = () => app.evaluate(({ app }) => app.getAppMetrics().map((m) => m.type + (m.name ? ' ' + m.name : '')))
const page = async (n) => { for (let i = 0; i < 100; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(50) } throw new Error(n + ' is missing') }
await until(() => has('wheel'), 'start'); await (await page('wheel')).waitForFunction(() => window.novi)
await t('at rest there is one hidden window and no processing', async () => { const w = await windows(), k = await kinds(); ok(w.length === 1 && !w[0].v, JSON.stringify(w)); ok(!k.some((x) => /processing/i.test(x)), k.join()); return k.join(', ') })
await t('the drop spot is made when a drag starts', async () => { say({ drag: true, files: [P], held: false }); await until(() => has('target', true), 'no drop spot'); ok(await (await page('target')).evaluate(async () => { for (let i = 0; i < 40 && !document.body.classList.contains('dragging'); i++) await new Promise((r) => setTimeout(r, 50)); return document.body.classList.contains('dragging') }), 'it does not know about the drag'); say({ drag: false }); await until(() => has('target', false), 'still there') })
await t('a game closes every window', async () => { await (await page('wheel')).evaluate(() => novi.setSettings({ dropTarget: 'always' })); await until(() => has('target', true), 'no drop spot'); say({ game: true }); await until(async () => !(await windows()).length, 'left: ' + JSON.stringify(await windows())); await until(async () => !(await kinds()).some((x) => /Tab|processing/i.test(x)), 'left: ' + (await kinds())); return (await kinds()).join(', ') })
await t('holding a file on a second screen still works during a game', async () => {
  const at = await app.evaluate(({ screen }) => { screen.getCursorScreenPoint = () => ({ x: 600, y: 420 }); return screen.dipToScreenPoint({ x: 600, y: 420 }) })
  say({ hold: [P], ...at }); await until(() => has('wheel', true), 'wheel did not open'); await (await page('wheel')).waitForSelector('.held .seg', { timeout: 8000 }); say({ release: true, ...at, dragged: false }); await until(() => has('wheel', false), 'wheel stayed')
})
await t('a file let go before the wheel is ready opens nothing', async () => { say({ game: false }); say({ game: true }); await until(async () => !(await windows()).length, 'windows left'); say({ hold: [P], x: 600, y: 420 }); say({ release: true, x: 600, y: 420, dragged: false }); await until(() => has('wheel'), 'not made'); await sleep(500); ok(await has('wheel', false), 'opened') })
await t('after the game everything is ready again', async () => { say({ game: false }); await until(async () => (await has('wheel', false)) && (await has('target', true)), JSON.stringify(await windows())) })
await t('an open window stops moving behind a game', async () => {
  const w = await page('wheel'); await w.waitForFunction(() => window.novi); await w.evaluate(() => { novi.setSettings({ shapes: true }); novi.openSettings() }); const s = await page('settings.html'); await s.waitForSelector('.plate')
  const moving = () => s.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).length); await until(async () => (await moving()) > 0, 'nothing moves to begin with')
  say({ game: true }); await until(async () => !(await moving()), 'still moving'); say({ game: false }); await until(async () => (await moving()) > 0, 'does not move again'); await s.evaluate(() => window.close()); await until(async () => !(await windows()).some((x) => x.n === 'settings'), 'settings stayed')
})
await t('exports leave games the first place', async () => {
  const w = await page('wheel'); await w.waitForFunction(() => window.novi); const job = w.evaluate((p) => novi.engine('previewImage', { path: p }), P); await job
  const pid = await app.evaluate(({ app }) => app.getAppMetrics().find((m) => /processing/i.test(m.name ?? ''))?.pid); ok(pid, 'engine not found: ' + await kinds())
  const c = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PriorityClass`], { encoding: 'utf8' }).trim(); ok(c === 'BelowNormal', c); return c
})
await app.close()

if (process.env.GITHUB_ACTIONS) {
  const h = spawn('dist/novi-helper.exe', [String(process.pid)], { stdio: ['pipe', 'pipe', 'ignore'] }); let log = ''; h.stdout.on('data', (d) => (log += d)); h.stdin.write('cfg {"hold":true,"alt":false,"delay":300,"badge":true}\n')
  const cpu = async (s) => { const f = () => +execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${h.pid}).TotalProcessorTime.TotalMilliseconds`], { encoding: 'utf8' }); const a = f(), t0 = Date.now(); await sleep(s * 1000); return ((f() - a) / (Date.now() - t0)) * 100 }
  let game
  await sleep(4000)
  await t('the helper notices a window that covers the screen', async () => {
    game = spawn('powershell', ['-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $f.TopMost = $true; $f.Add_Shown({ $f.Activate() }); [Windows.Forms.Application]::Run($f)"], { stdio: 'ignore' })
    await until(() => /"game":true/.test(log), 'it said ' + log.slice(-300), 25000)
  })
  await t('and then uses next to nothing', async () => { const c = await cpu(25); ok(c < 0.4, c.toFixed(2) + '% of one core'); return c.toFixed(2) + '% of one core' })
  game?.kill(); await t('and notices the end', () => until(() => /"game":false/.test(log), 'it said ' + log.slice(-300), 15000)); h.stdin.end()
}
// Presses a real file in a real File Explorer, first with nothing else going on and then right after a full-screen window.
if (process.env.GITHUB_ACTIONS) {
  const out = await new Promise((r) => { let o = ''; const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'test/hold.ps1', dir]); p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', () => r(o)) })
  console.log(out); const n = (out.match(/^ok /gm) ?? []).length; await t('the real helper sees files being held in File Explorer', () => ok(n === 5 && !/^FAIL/m.test(out), out.trim().split(/\r?\n/).slice(-6).join(' / ')))
}
console.log(`rest: ${bad} failed`); process.exit(bad ? 1 : 0)
