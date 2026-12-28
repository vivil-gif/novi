// Runs the app hidden with the real helper and logs what its windows do, for checking by hand. node test/live.mjs <seconds> <log> [novi.exe]
import { _electron as electron } from 'playwright-core'
import { appendFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const [secs, log, exe] = process.argv.slice(2), t0 = Date.now()
writeFileSync(log, '')
const args = [`--user-data-dir=${path.join(os.tmpdir(), 'novi-tests/live')}`, '--hidden']
const app = await electron.launch(exe ? { executablePath: exe, args } : { executablePath: 'node_modules/electron/dist/electron.exe', args: ['.', ...args] })
let last = ''
const say = (s) => appendFileSync(log, `${String(Date.now() - t0).padStart(6)} ${s}\n`)
say('ready')
while (Date.now() - t0 < secs * 1000) {
  try {
    const w = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => { const b = w.getBounds(); return `${w.webContents.getURL().split('/').pop()} at ${b.x},${b.y} ${b.width}x${b.height}${w.isFocused() ? ' focused' : ''}` }))
    const p = app.windows().find((w) => w.url().includes('wheel'))
    const d = w.some((x) => x.startsWith('wheel')) ? await p.evaluate(() => `${document.querySelector('.stage').className.replace('stage opening', '').trim()} [${[...document.querySelectorAll('.seg text')].map((t) => t.textContent).join(' ')}] on=${document.querySelector('.seg.on text')?.textContent ?? '-'} pill=${document.querySelector('.pill')?.innerText.replace(/\s/g, '') ?? '-'} foot=${document.querySelector('.foot').innerText.slice(0, 90)}`) : ''
    const s = w.join(' + ') + ' ' + d
    if (s !== last) { last = s; say(s) }
  } catch (e) { say('? ' + e.message.split('\n')[0]) }
  await new Promise((r) => setTimeout(r, 25))
}
await app.evaluate(({ app }) => app.quit()).catch(() => {})
process.exit(0)
