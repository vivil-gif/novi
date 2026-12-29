// Checks what only the Store version does. It has to run inside the installed test package:
//   Invoke-CommandInDesktopPackage -PackageFamilyName <family> -AppId NOVI -PreventBreakaway -Command node -Args "test/store.mjs <NOVI.exe> <picture> <work>"
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
const [exe, pic, workDir] = process.argv.slice(2), dir = path.resolve(workDir, 'store'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (v, m) => { if (!v) throw new Error(m) }
const app = await electron.launch({ executablePath: exe, args: [`--user-data-dir=${dir}/profile`, '--hidden'] })
const page = async (n) => { for (let i = 0; i < 150; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await sleep(100) } throw new Error('no ' + n) }
let bad = 0
const t = async (n, fn) => { const t0 = Date.now(); try { const r = await fn(); console.log(`ok    ${n}  ${Date.now() - t0}ms  ${r ?? ''}`) } catch (e) { bad++; console.log(`FAIL  ${n}  ${e.message}`) } }
const wheel = await page('wheel.html'), get = () => wheel.evaluate(() => novi.getSettings())
const until = async (fn, m) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await sleep(100) } throw new Error(m) }
await t('runs as a Store app', async () => ok(await app.evaluate(() => process.windowsStore), 'no package identity'))
await t('starts its helper', () => until(() => app.evaluate(() => process.getBuiltinModule('child_process').execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='novi-helper.exe'").ProcessId`]).toString().trim() !== ''), 'no helper'))
await t('Start with Windows turns on and off', async () => {
  const first = (await get()).launchAtLogin; ok(!first, 'on from the start')
  await wheel.evaluate(() => novi.setSettings({ launchAtLogin: true })); await sleep(1500); const on = await get()
  ok(on.launchAtLogin && !on.startupBlocked, `Windows did not turn it on ${JSON.stringify([on.launchAtLogin, on.startupBlocked])}`)
  await wheel.evaluate(() => novi.setSettings({ launchAtLogin: false })); await sleep(1500); ok(!(await get()).launchAtLogin, 'did not turn off')
})
await t('REMOVE BG saves a transparent PNG', async () => {
  const p = path.join(dir, 'photo.jpg'), o = path.join(dir, 'photo-cutout.png'); copyFileSync(pic, p)
  await wheel.evaluate((x) => { novi.openFiles([x]) }, p); await wheel.waitForSelector('.facts', { state: 'attached' }); await sleep(450)
  const s = wheel.getByRole('menuitem', { name: 'REMOVE BG.' }); if (!(await s.count())) { await wheel.mouse.move(300, 300); await wheel.mouse.wheel(0, 120); await sleep(500) }
  await s.click(); await until(() => existsSync(o), 'no file').catch(() => until(() => existsSync(o), 'no file')).catch(() => until(() => existsSync(o), 'no file after 24 s'))
  await sleep(300); ok((await sharp(o).metadata()).hasAlpha, 'no transparency')
})
await app.evaluate(({ app }) => { setTimeout(() => app.quit(), 20) }).catch(() => {})
await Promise.race([new Promise((r) => app.process().once('exit', r)), sleep(5000)])
process.exit(bad ? 1 : 0)
