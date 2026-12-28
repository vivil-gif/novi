// Quits with other windows still open, in both orders, and fails on any error in the main process. node test/quit.mjs <picture> [novi.exe]
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [pic, exe] = process.argv.slice(2), work = path.join(os.tmpdir(), 'novi-tests/quit'); mkdirSync(work, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let bad = 0
for (const open of ['nothing', 'settings', 'editor', 'settings and editor', 'editor and logo']) {
  if (exe && open.includes('logo')) { console.log('skip  quit with ' + open + ' open: the finished program ignores the stand-in helper'); continue }
  const log = path.join(work, 'error.txt'), feed = path.join(work, 'feed'); rmSync(log, { force: true }); rmSync(feed, { force: true })
  const { writeFileSync, appendFileSync } = await import('node:fs'); writeFileSync(feed, '')
  const args = [`--user-data-dir=${path.join(work, 'profile')}`, '--hidden'], env = { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: feed }
  const app = await electron.launch(exe ? { executablePath: exe, args, env } : { executablePath: 'node_modules/electron/dist/electron.exe', args: ['.', ...args], env })
  const page = async (n) => { for (let i = 0; i < 80; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await sleep(60) } throw new Error('no ' + n) }
  await app.evaluate((_, log) => { const fs = process.getBuiltinModule('fs'); process.on('uncaughtException', (e) => fs.appendFileSync(log, e.stack + '\n')); process.on('unhandledRejection', (e) => fs.appendFileSync(log, 'rejected: ' + e?.stack + '\n')) }, log)
  const wheel = await page('wheel.html')
  await wheel.evaluate(() => novi.setSettings({ dropTarget: 'always' })); await page('target.html')
  if (open.includes('logo')) { appendFileSync(feed, JSON.stringify({ view: { id: 1, kind: 'image', app: 'Photos', name: 'a.jpg', path: null, l: 100, t: 100, r: 1100, b: 800 } }) + '\n'); await page('badge.html') }
  if (open.includes('settings')) { await wheel.evaluate(() => { novi.openSettings() }); await (await page('settings.html')).waitForSelector('.plate') }
  if (open.includes('editor')) { await wheel.evaluate((x) => { novi.openTool('crop', [{ id: x, path: x, name: 'photo.jpg', kind: 'image', format: 'jpeg', size: 1, width: 3000, height: 1876 }]) }, path.resolve(pic)); await (await page('editor.html')).waitForSelector('.export') }
  await sleep(300)
  const gone = new Promise((r) => app.process().once('exit', () => r(true)))
  app.evaluate(({ app }) => { setTimeout(() => app.quit(), 20) }).catch(() => {})
  const left = await Promise.race([gone, sleep(6000)])
  if (!left) app.process().kill()
  const err = existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, 2).join(' ') : ''
  if (err || !left) bad++
  console.log(`${err || !left ? 'FAIL ' : 'ok   '} quit with ${open} open  ${err || (left ? '' : 'did not exit')}`)
}
process.exit(bad ? 1 : 0)
