// Uses every control in the settings window and checks that NOVI saved it. node test/settings.mjs <work folder>
import { _electron as electron } from 'playwright-core'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
const dir = path.resolve(process.argv[2], 'settings'); rmSync(dir, { recursive: true, force: true }); mkdirSync(path.join(dir, 'my pictures'), { recursive: true })
const app = await electron.launch({ args: [...(process.env.NOVI_EXE ? [] : ['.']), `--user-data-dir=${dir}/profile`, '--hidden'], executablePath: process.env.NOVI_EXE ?? 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: dir + '/feed' } }), sleep = (ms) => new Promise((r) => setTimeout(r, ms))
app.context().setDefaultTimeout(6000)
const find = async (n) => { for (let i = 0; i < 100; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(80) } throw new Error('no ' + n) }
const wheel = await find('wheel.html'), errs = []; let bad = 0
await wheel.evaluate(() => { novi.openSettings() }); let s = await find('settings.html'); s.on('pageerror', (e) => errs.push(e.message)); s.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await s.waitForSelector('.plate')
const saved = () => JSON.parse(readFileSync(dir + '/profile/settings.json', 'utf8')), room = (r) => s.locator(`[data-room=${r}]`)
const is = async (name, key, want, act) => { try { await act(); let v; for (let i = 0; i < 30; i++) { try { v = saved()[key] } catch {} if (JSON.stringify(v) === JSON.stringify(want)) break; await sleep(60) } if (JSON.stringify(v) !== JSON.stringify(want)) throw new Error(`${key} is ${JSON.stringify(v)}, not ${JSON.stringify(want)}`); console.log('ok    ' + name) } catch (e) { bad++; console.log('FAIL  ' + name + ': ' + e.message.split('\n')[0]) } }
const slide = (r, i, v) => room(r).locator('input[type=range]').nth(i).evaluate((e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })) }, String(v))
const pick = (r, g, i) => room(r).locator('.choice').nth(g).locator('button').nth(i).click(), flip = (r, i = 0) => room(r).locator('input[role=switch]').nth(i).click()
for (const lang of ['en', 'ar']) {
  await is(lang + ' language', 'language', lang, () => pick('language', 0, lang === 'ar' ? 1 : 0))
  const colors = ['blue', 'black', 'gray', 'pink', 'sleepy', 'grape', 'forest', 'ocean', 'cherry', 'cocoa', 'sunset'], looks = [['simple', false], ...colors.map((c) => [c, false]), ['original', false], ...colors.map((c) => [c, true])]
  const paint = (p) => p.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), document.documentElement.hasAttribute('data-shapes')])
  if (lang === 'en' && (await paint(s))[0] !== 'simple') { bad++; console.log('FAIL  a new NOVI should start simple') }
  for (const [i, [n, stars]] of [...looks.entries()].reverse()) { // ends on Simple
    await is(`${lang} look ${n}${stars ? ' with stars' : ''}`, 'theme', n, () => room('look').locator('.themes button').nth(i).click()); await is(`${lang} look ${n} stars ${stars}`, 'shapes', stars, async () => {}); await sleep(80)
    const [a, b] = [await paint(s), await paint(wheel)], w = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('settings')).getBackgroundColor()), pressed = await room('look').locator('.themes button[aria-pressed=true]').count()
    if (a[0] !== n || a[2] !== stars || a.join() !== b.join() || w.toLowerCase() !== a[1] || pressed !== 1) { bad++; console.log('FAIL  ' + n + ' does not reach every window: ' + [a, b, w, pressed].join(' | ')) }
    if (!!(await s.locator('.shapes').count()) !== stars || !!(await wheel.locator('.charms').count()) !== stars) { bad++; console.log('FAIL  ' + n + ': shapes are wrong') }
  }
  await is(lang + ' hold off', 'hold', false, () => flip('hold')); await is(lang + ' hold on', 'hold', true, () => flip('hold'))
  await is(lang + ' Alt + hold', 'holdAlt', true, () => pick('hold', 0, 1)); await is(lang + ' plain hold', 'holdAlt', false, () => pick('hold', 0, 0))
  await is(lang + ' tools first', 'holdFirst', 'tools', () => pick('hold', 1, 1)); await is(lang + ' formats first', 'holdFirst', 'formats', () => pick('hold', 1, 0))
  await is(lang + ' hold time', 'holdDelay', lang === 'en' ? 450 : 350, () => slide('hold', 0, lang === 'en' ? 450 : 350))
  await is(lang + ' logo off', 'badge', false, () => flip('badge')); await is(lang + ' logo on', 'badge', true, () => flip('badge'))
  for (const [i, p] of [[0, 0], [1, 0], [0, 1], [1, 1]].entries()) await is(`${lang} corner ${i + 1}`, 'badgePos', { x: p[0], y: p[1] }, () => room('badge').locator('.screen button').nth(i).click())
  for (const [i, v] of ['window', 'restart', 'next'].entries()) await is(`${lang} comes back: ${v}`, 'badgeAgain', v, () => pick('badge', 0, [1, 2, 0][i]))
  await is(lang + ' shortcut off', 'shortcutOn', false, () => flip('keys')); if (!(await s.locator('.keys').isDisabled())) { bad++; console.log('FAIL  keys button should rest') } await is(lang + ' shortcut on', 'shortcutOn', true, () => flip('keys'))
  await is(lang + ' new keys', 'shortcut', lang === 'en' ? 'Control+Shift+F9' : 'Control+Alt+F8', async () => { await s.locator('.keys').click(); await s.keyboard.press(lang === 'en' ? 'Control+Shift+F9' : 'Control+Alt+F8') })
  await is(lang + ' Escape keeps the keys', 'shortcut', lang === 'en' ? 'Control+Shift+F9' : 'Control+Alt+F8', async () => { await s.locator('.keys').click(); await s.keyboard.press('Escape'); await sleep(150); if (s.isClosed()) throw new Error('window closed') })
  for (const [i, v] of ['always', 'off', 'drag'].entries()) await is(`${lang} drop spot ${v}`, 'dropTarget', v, () => pick('drop', 0, [1, 2, 0][i]))
  await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }) }, path.join(dir, 'my pictures'))
  await is(lang + ' folder', 'destDir', path.join(dir, 'my pictures'), () => pick('results', 0, 1)); if (!(await room('results').getByText('my pictures').waitFor().then(() => true, () => false))) { bad++; console.log('FAIL  folder name not shown') }
  await is(lang + ' beside', 'destDir', '', () => pick('results', 0, 0)); await is(lang + ' quality', 'quality', lang === 'en' ? 70 : 90, () => slide('results', 0, lang === 'en' ? 70 : 90))
  await is(lang + ' wheel size', 'wheelScale', lang === 'en' ? 1.2 : 0.9, () => slide('app', 0, lang === 'en' ? 120 : 90))
  await is(lang + ' tray off', 'background', false, () => flip('app')); await is(lang + ' tray on', 'background', true, () => flip('app'))
  // the star: too short, then long enough
  await room('hold').scrollIntoViewIfNeeded(); await sleep(400); const b = await s.locator('.hug').boundingBox(); await s.mouse.move(b.x + 42, b.y + 42); await s.mouse.down(); await sleep(90); await s.mouse.up(); await sleep(60); const early = await s.locator('.hug').getAttribute('class'); await s.mouse.down(); await sleep(750); const won = await s.locator('.hug').getAttribute('class'); await s.mouse.up()
  if (!/early/.test(early) || !/won/.test(won)) { bad++; console.log('FAIL  ' + lang + ' try the hold: ' + early + ' / ' + won) } else console.log('ok    ' + lang + ' try the hold')
  let wrong = []; for (let i = 0; i < 8; i++) { await s.locator('nav button').nth(i).click(); await sleep(1100); const r = await s.evaluate((i) => { const x = document.querySelectorAll('main > section')[i], b = x.getBoundingClientRect(), m = document.querySelector('main').getBoundingClientRect(); return b.top < m.bottom - 80 && b.bottom > m.top + 80 && document.querySelectorAll('nav button')[i].hasAttribute('aria-current') }, i); if (!r) wrong.push(i) }
  if (wrong.length) { bad++; console.log('FAIL  ' + lang + ' menu ' + wrong) } else console.log('ok    ' + lang + ' menu')
}
await s.keyboard.press('Escape').catch(() => {}); await sleep(500); if (!s.isClosed()) { bad++; console.log('FAIL  Escape closes') } else console.log('ok    Escape closes')
if (errs.length) { bad++; console.log('FAIL  errors: ' + errs.join(' | ')) }
await app.evaluate(({ app }) => app.exit()).catch(() => {}); console.log(bad ? bad + ' problems' : 'every setting works'); process.exit(bad ? 1 : 0)
