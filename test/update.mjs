// Plays with the Updates page against a made-up release on this PC. Nothing is installed; test/update-real.mjs does that on GitHub.   node test/update.mjs <work>
import { _electron as electron } from 'playwright-core'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { serve } from './release-server.mjs'
const dir = path.resolve(process.argv[2]); rmSync(dir, { recursive: true, force: true }); for (const d of ['release', 'cache', 'profile']) mkdirSync(path.join(dir, d), { recursive: true })
const site = await serve(path.join(dir, 'release')), now = JSON.parse(readFileSync('package.json', 'utf8')).version
const release = (version, { wrong } = {}) => { const b = randomBytes(6e6), n = `NOVI-Setup-${version}.exe`, sha512 = createHash('sha512').update(wrong ? 'x' : b).digest('base64'); writeFileSync(path.join(dir, 'release', n), b); writeFileSync(path.join(dir, 'release/latest.yml'), `version: ${version}\nfiles:\n  - url: ${n}\n    sha512: ${sha512}\n    size: ${b.length}\npath: ${n}\nsha512: ${sha512}\nreleaseDate: '2026-12-28T00:00:00.000Z'\n`) }
writeFileSync(path.join(dir, 'updates.yml'), `provider: generic\nurl: ${site.url}\nuseMultipleRangeRequest: false\nupdaterCacheDirName: novi-updater\n`)
const app = await electron.launch({ args: ['.', `--user-data-dir=${dir}/profile`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_UPDATES: path.join(dir, 'updates.yml'), LOCALAPPDATA: path.join(dir, 'cache') } })
app.context().setDefaultTimeout(12000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), problems = []
const find = async (n) => { for (let i = 0; i < 100; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(100) } throw new Error(n + ' did not open') }
let bad = 0; const ok = (v, m) => { if (!v) throw new Error(m) }
const t = async (n, fn) => { try { await fn(); console.log('ok   ', n) } catch (e) { bad++; console.log(`FAIL  ${n}: ${e.message.split('\n').slice(0, 3).join(' | ')}`) } }
const wheel = await find('wheel.html'); await wheel.waitForFunction(() => window.novi); await wheel.evaluate(() => { novi.openSettings() })
const set = await find('settings.html'); set.on('pageerror', (e) => problems.push(e.message)); await set.waitForSelector('[data-room=update]')
const room = set.locator('[data-room=update]'), says = (x) => room.locator('[role=status]', { hasText: x }).waitFor(), press = (n) => room.getByRole('button', { name: n, exact: true }).click(), shot = async (n) => { await room.scrollIntoViewIfNeeded(); await sleep(250); await set.screenshot({ path: path.join(dir, n + '.png') }) }
const pending = () => { const p = path.join(dir, 'cache/novi-updater/pending'); return existsSync(p) ? readdirSync(p).filter((f) => f.endsWith('.exe') && !f.startsWith('temp-')) : [] }
await t('nothing is asked before a check', async () => { await says('You have NOVI ' + now); ok(!site.requests.length, 'asked ' + JSON.stringify(site.requests)) })
await t('no answer is explained', async () => { site.down = true; await press('Check for updates'); await says('I couldn’t check'); site.down = false })
await t('the same version is the newest', async () => { release(now); await press('Try again'); await says('You have the newest NOVI') })
await t('an older release is not offered', async () => { release('0.9.0'); await press('Check for updates'); await sleep(300); await says('You have the newest NOVI') })
await t('a check carries nothing personal', async () => { const h = site.requests.at(-1).headers; ok(/^0[0-]+$/.test(h['x-user-staging-id']), 'id ' + h['x-user-staging-id']); ok(!h.cookie && !JSON.stringify(h).toLowerCase().includes((process.env.USERNAME ?? '?').toLowerCase()), JSON.stringify(h)); ok(!readdirSync(path.join(dir, 'profile')).includes('.updaterId'), 'an id was saved') })
await t('a new version is offered and announced once', async () => { release('9.8.0', { wrong: true }); await press('Check for updates'); await says('NOVI 9.8.0 is here!'); await set.locator('nav .dot').waitFor(); ok(JSON.parse(readFileSync(path.join(dir, 'profile/settings.json'), 'utf8')).updateTold === '9.8.0', 'not remembered'); await shot('available') })
await t('a changed file is refused', async () => { await press('Update now'); await says('the update didn’t finish'); ok(!pending().length, 'kept ' + pending()); await shot('failed') })
await t('cancel stops the download', async () => { release('9.9.0'); site.slow = 60; await press('Try again'); await says('Bringing you NOVI 9.9.0'); await room.locator('[role=progressbar][aria-valuenow]:not([aria-valuenow="0"])').waitFor(); await shot('downloading'); await press('Cancel'); await says('NOVI 9.9.0 is here!'); ok(!pending().length, 'kept ' + pending()); site.slow = 0 })
await t('a good download is ready to install', async () => { await press('Update now'); await says('NOVI 9.9.0 is ready!'); ok(pending().length === 1, 'files ' + pending()); await room.getByRole('button', { name: 'Restart NOVI' }).waitFor() })
await t('an open editor holds the restart back', async () => { const png = path.join(dir, 'a.png'); writeFileSync(png, readFileSync('build/logo-small.png')); await wheel.evaluate((p) => { novi.openFiles([p]) }, png); await wheel.waitForSelector('.facts', { state: 'attached' }); await sleep(450); await wheel.getByRole('menuitem', { name: 'EDIT.' }).click(); await (await find('editor.html')).waitForSelector('.export'); await press('Restart NOVI'); await says('You still have something open'); await shot('ready') })
await t('Arabic', async () => { await set.locator('[data-room=language]').getByRole('button', { name: 'العربية' }).click(); await says('\u2066NOVI \u20689.9.0\u2069\u2069 جاهز!'); const w = await room.innerText(); ok(!/[a-z]{2,}/i.test(w.replace(/NOVI|GitHub/g, '')), w); await shot('arabic') })
await t('no errors in the window', async () => ok(!problems.length, problems.join(' | ')))
console.log(`update: ${bad} failed`); await app.close(); site.close(); process.exit(bad ? 1 : 0)
