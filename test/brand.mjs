// Captures every place the logo appears into one sheet. node test/brand.mjs <picture> <output folder>
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [pic, out] = process.argv.slice(2); mkdirSync(out, { recursive: true })
const app = await electron.launch({ executablePath: 'node_modules/electron/dist/electron.exe', args: ['.', `--user-data-dir=${path.join(os.tmpdir(), 'novi-tests/brand')}`, '--hidden'], env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: path.join(out, 'feed') } })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const page = async (n) => { for (let i = 0; i < 80; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await sleep(80) } throw new Error('no ' + n) }
const shot = async (p, bg) => { const b = await p.screenshot({ omitBackground: true }); return sharp(b).flatten({ background: bg }).png().toBuffer() }
const wheel = await page('wheel.html'), got = {}
const loaded = async (p) => { await p.waitForSelector('img[src^="logo"]', { state: 'attached' }); if (!(await p.evaluate(() => [...document.querySelectorAll('img[src^="logo"]')].every((i) => i.complete && i.naturalWidth >= 128)))) throw new Error('logo did not load') }
await wheel.evaluate(() => { novi.openFiles([]) }); await sleep(900); await loaded(wheel); got.wheel = await shot(wheel, '#20232a')
await wheel.evaluate(() => { novi.setSettings({ dropTarget: 'always' }) }); const target = await page('target.html'); await sleep(500); await loaded(target); got.target = await shot(target, '#e9edf2')
await wheel.evaluate(() => { novi.openSettings() }); const set = await page('settings.html'); await sleep(700); await loaded(set); got.settings = await shot(set, '#000')
await set.locator('.about').scrollIntoViewIfNeeded(); await sleep(200); got.about = await shot(set, '#000')
await wheel.evaluate((x) => { novi.openTool('crop', [{ id: x, path: x, name: 'photo.jpg', kind: 'image', format: 'jpeg', size: 1, width: 3000, height: 1876 }]) }, path.resolve(pic)).catch(() => {})
const ed = await page('editor.html'); await ed.waitForSelector('.export'); await sleep(900); await loaded(ed); got.editor = await shot(ed, '#000')
const names = await app.evaluate(({ app, BrowserWindow }) => [app.getName(), app.getPath('userData').includes('novi-tests'), ...BrowserWindow.getAllWindows().map((w) => w.getTitle())]); console.log(names.join(' | '))
await app.evaluate(({ app }) => app.quit()).catch(() => {})
const icons = await Promise.all(['#ffffff', '#202020', '#e8a040'].flatMap((bg, r) => [16, 20, 24, 32, 48, 128].map(async (s, c) => ({ input: await sharp('build/logo.png').resize(s).flatten({ background: bg }).png().toBuffer(), left: 10 + [0, 26, 56, 90, 132, 190][c], top: 10 + r * 138 }))))
const base = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#808890' } })
const fit = async (n, w) => sharp(got[n]).resize(w).png().toBuffer()
await base(1500, 1330).composite([{ input: await fit('wheel', 480), left: 10, top: 10 }, { input: await fit('settings', 480), left: 500, top: 10 }, { input: await fit('about', 480), left: 1000, top: 10 }, { input: await fit('editor', 960), left: 10, top: 640 }, { input: await fit('target', 140), left: 1000, top: 650 }, { input: await sharp('build/sidebar.bmp').png().toBuffer().catch(async () => sharp('build/logo.png').resize(100).png().toBuffer()), left: 1330, top: 650 }, ...icons.map((i) => ({ ...i, left: i.left + 990, top: i.top + 860 }))]).png().toFile(path.join(out, 'brand.png'))
