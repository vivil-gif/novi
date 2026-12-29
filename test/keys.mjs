// Chooses new shortcut keys in the settings window in every way. node test/keys.mjs <work folder>
// On GitHub the shortcuts are real and real keys are pressed. On a person's own PC they are only pretended, so nothing they type is taken.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const real = !!process.env.GITHUB_ACTIONS, dir = path.resolve(process.argv[2], 'keys'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir + '/profile', { recursive: true })
writeFileSync(dir + '/profile/settings.json', JSON.stringify({ shortcut: 'Control+Alt+W', shortcutOn: true }))
const app = await electron.launch({ args: ['.', `--user-data-dir=${dir}/profile`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: dir + '/feed' } }), sleep = (ms) => new Promise((r) => setTimeout(r, ms))
app.context().setDefaultTimeout(6000)
const find = async (n) => { for (let i = 0; i < 100; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(80) } throw new Error('no ' + n) }
const wheel = await find('wheel.html'), errs = []; let bad = 0
await app.evaluate(({ globalShortcut: g }, real) => {
  g.unregisterAll(); globalThis.on = new Map(); const reg = g.register.bind(g), un = g.unregisterAll.bind(g)
  g.register = (k, f) => { if (k === 'F12') return false; const ok = real ? reg(k, f) : true; if (ok) globalThis.on.set(k, f); return ok } // F12 plays the key that Windows refuses
  g.unregisterAll = () => { globalThis.on.clear(); if (real) un() }
}, real)
await wheel.evaluate(() => { novi.openSettings() }); let s = await find('settings.html'); s.on('pageerror', (e) => errs.push(e.message)); s.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await s.waitForSelector('.keys')
if (!real) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setIgnoreMouseEvents(true)))
const active = () => app.evaluate(() => [...globalThis.on.keys()].join()), saved = () => JSON.parse(readFileSync(dir + '/profile/settings.json', 'utf8')).shortcut, waiting = () => s.locator('.keys').evaluate((e) => e.classList.contains('rec'))
const until = async (f, want, what) => { let v; for (let i = 0; i < 40; i++) { v = await f(); if (v === want) return; await sleep(25) } throw new Error(`${what} is ${v}, not ${want}`) }
const t = async (name, f) => { try { await f(); console.log('ok    ' + name) } catch (e) { bad++; console.log('FAIL  ' + name + ': ' + e.message.split('\n')[0]) } }
const listen = async () => { await s.locator('.keys').click(); await until(waiting, true, 'waiting'); await until(active, '', 'the old keys while waiting') }
const became = async (want) => { await until(waiting, false, 'waiting'); await until(saved, want, 'saved'); await until(active, want, 'working keys') }
await wheel.evaluate(() => novi.setSettings({ shortcut: 'Control+Alt+W' })); await until(active, 'Control+Alt+W', 'start')

// Pressed once, used at once: [what is pressed, what it must become]
for (const [press, want, show] of [['Control+Alt+KeyW', 'Control+Alt+W', 'Ctrl + Alt + W'], ['KeyG', 'G', 'G'], ['Digit7', '7', '7'], ['Space', 'Space', 'Space'], ['Enter', 'Enter', 'Enter'], ['F8', 'F8', 'F8'], ['Shift+Digit1', 'Shift+1', 'Shift + 1'], ['Control+Comma', 'Control+,', 'Ctrl + ,'], ['Control+Equal', 'Control+=', 'Ctrl + ='], ['Alt+ArrowUp', 'Alt+Up', 'Alt + Up'], ['Control+NumpadAdd', 'Control+numadd', 'Ctrl + Num +'], ['Delete', 'Delete', 'Delete'], ['Tab', 'Tab', 'Tab'], ['Alt+Shift+Backspace', 'Alt+Shift+Backspace', 'Alt + Shift + Backspace'], ['Control+Shift+F9', 'Control+Shift+F9', 'Ctrl + Shift + F9']])
  await t(show + ' works after one press', async () => { await listen(); await s.keyboard.press(press); await became(want); await until(() => s.locator('.keys').innerText(), show, 'the button') })
// Every name NOVI can produce must be one that Electron knows. (Tab is tried alone above: Windows keeps Tab with helpers for itself.)
if (real) await t('Electron knows every key', async () => { const no = await app.evaluate(({ globalShortcut: g }) => { const r = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', ...";=,-./`[\\]'", ...Array.from({ length: 24 }, (_, i) => 'F' + (i + 1)).filter((k) => k !== 'F12'), ...Array.from({ length: 10 }, (_, i) => 'num' + i), ...'nummult numadd numsub numdec numdiv Backspace Enter Capslock Escape Space PageUp PageDown End Home Left Up Right Down PrintScreen Insert Delete Numlock Scrolllock VolumeMute VolumeDown VolumeUp MediaNextTrack MediaPreviousTrack MediaStop MediaPlayPause'.split(' ')]; const keep = [...globalThis.on]; const no = r.filter((k) => { g.unregisterAll(); try { return !g.register('Control+Alt+Shift+' + k, () => {}) } catch { return true } }); g.unregisterAll(); for (const [k, f] of keep) g.register(k, f); return no }); if (no.length) throw new Error(no.join(' ')) })

const fire = (type, o) => s.evaluate(([type, o]) => dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...o })), [type, o])
await t('an Arabic keyboard gives the same keys', async () => { await listen(); await fire('keydown', { key: 'ص', code: 'KeyW', keyCode: 87, ctrlKey: true, shiftKey: true }); await became('Control+Shift+W'); await listen(); await fire('keydown', { key: 'ج', code: 'BracketLeft', keyCode: 219, ctrlKey: true }); await became('Control+[') })
await t('the number pad', async () => { await listen(); await fire('keydown', { key: '5', code: 'Numpad5', keyCode: 101 }); await became('num5'); await until(() => s.locator('.keys').innerText(), 'Num 5', 'the button') })
await t('Print Screen, which only tells when let go', async () => { await listen(); await fire('keyup', { key: 'PrintScreen', code: 'PrintScreen', keyCode: 44, ctrlKey: true }); await became('Control+PrintScreen') })
await t('held helpers show, and alone they explain', async () => { await listen(); await s.keyboard.down('Control'); await s.keyboard.down('Shift'); await until(() => s.locator('.keys').innerText(), 'Ctrl + Shift + …', 'the button'); await s.keyboard.up('Shift'); await s.keyboard.up('Control'); await s.getByText('Press one more key with it!').waitFor(); await s.keyboard.press('Control+KeyM'); await became('Control+M') })
await t('a key that cannot be used says so and keeps waiting', async () => { await listen(); await fire('keydown', { key: 'Pause', code: 'Pause', keyCode: 19 }); await s.getByText('I can’t use that key').waitFor(); await s.keyboard.press('F7'); await became('F7') })
await t('refused keys: the old ones come back', async () => { await listen(); await s.keyboard.press('F12'); await until(waiting, false, 'waiting'); await s.getByText('Windows or another program already uses those keys. Try others!').waitFor(); await became('F7') })
if (real) await t('keys that Windows keeps for itself: the old ones come back', async () => { await listen(); await s.keyboard.press('Control+Shift+Escape'); await s.getByText('Windows or another program already uses those keys. Try others!').waitFor(); await became('F7') })
await t('Escape keeps the keys and the window', async () => { await listen(); await s.keyboard.press('Escape'); await became('F7'); await sleep(150); if (s.isClosed()) throw new Error('window closed') })
await t('a click elsewhere stops waiting', async () => { await listen(); await s.locator('[data-room=keys] h2').click(); await became('F7') })
await t('a second click stops waiting', async () => { await listen(); await s.locator('.keys').click(); await became('F7') })
await t('leaving the window stops waiting', async () => { await listen(); await s.evaluate(() => dispatchEvent(new Event('blur'))); await became('F7') })
await t('switching it off while waiting', async () => { await listen(); await s.locator('[data-room=keys] input[role=switch]').click(); await until(waiting, false, 'waiting'); await until(active, '', 'keys'); await s.locator('[data-room=keys] input[role=switch]').click(); await became('F7') })
await t('twenty changes in a row', async () => { for (let i = 0; i < 20; i++) { const k = 'ABCDEFGHIJKLMNOPQRST'[i]; await listen(); await s.keyboard.press('Control+Alt+Key' + k); await became('Control+Alt+' + k) } })
await t('single keys come with a note, two helpers do not', async () => { if (await s.getByText('these keys only call me').count()) throw new Error('note without need'); await listen(); await s.keyboard.press('KeyB'); await became('B'); await s.getByText('these keys only call me').waitFor(); await s.locator('[data-room=keys]').screenshot({ path: dir + '/en.png' }) })
await t('Arabic', async () => { await wheel.evaluate(() => novi.setSettings({ language: 'ar' })); await s.waitForSelector('html[dir=rtl], html[lang=ar]'); await listen(); await sleep(100); await s.locator('[data-room=keys]').screenshot({ path: dir + '/ar-waiting.png' }); const x = await s.locator('[data-room=keys] .row').innerText(); if (/[A-Za-z]{4}/.test(x)) throw new Error('English: ' + x); await s.keyboard.press('Control+KeyQ'); await became('Control+Q'); await s.locator('[data-room=keys]').screenshot({ path: dir + '/ar.png' }); await wheel.evaluate(() => novi.setSettings({ language: 'en' })) })

const open = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('wheel.html')).isVisible())
if (real) {
  const type = (ms, ...vk) => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type 'using System;using System.Runtime.InteropServices;public class K{[DllImport("user32.dll")]public static extern void keybd_event(byte k,byte s,uint f,IntPtr e);}'; ${vk.map((k) => `[K]::keybd_event(${k},0,0,0)`).join(';')}; for ($i=0; $i -lt ${Math.floor(ms / 40)}; $i++) { Start-Sleep -Milliseconds 40; [K]::keybd_event(${vk.at(-1)},0,0,0) }; ${[...vk].reverse().map((k) => `[K]::keybd_event(${k},0,2,0)`).join(';')}`])
  const front = async () => { await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('settings')); w.setAlwaysOnTop(true); w.show(); w.focus() }); await until(() => s.evaluate(() => document.hasFocus()), true, 'focus') }
  await t('real keys: the shortcut that is already in use can be chosen again', async () => { await wheel.evaluate(() => novi.setSettings({ shortcut: 'Control+Alt+W' })); await front(); await listen(); type(0, 17, 18, 87); await became('Control+Alt+W'); if (await open()) throw new Error('the wheel opened') })
  await t('real keys: holding the new key does not open the wheel', async () => { await front(); await listen(); type(1200, 75); await became('K'); await sleep(300); if (await open()) throw new Error('the wheel opened') })
  await t('real keys: the new key opens the wheel at once, without a restart', async () => { type(0, 75); await until(open, true, 'the wheel') })
} else await t('the new keys open the wheel at once, without a restart', async () => { await listen(); await s.keyboard.press('KeyK'); await became('K'); await app.evaluate(() => { globalThis.on.get('K')() }); await until(open, true, 'the wheel') })
if (errs.length) { bad++; console.log('FAIL  errors: ' + errs.join(' | ')) }
await app.evaluate(({ app }) => app.exit()).catch(() => {}); console.log(bad ? bad + ' problems' : 'every key works'); process.exit(bad ? 1 : 0)
