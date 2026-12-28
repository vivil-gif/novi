// Installs an older NOVI and lets it update itself to the installer in a folder, as it will for people. For GitHub's empty PCs only: it installs and removes NOVI.
//   node test/update-real.mjs <folder with NOVI-Setup-x.y.z.exe, its .blockmap and latest.yml>
import { _electron as electron } from 'playwright-core'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { serve } from './release-server.mjs'
if (!process.env.GITHUB_ACTIONS) throw new Error('This is meant for the GitHub build only.')
const from = path.resolve(process.argv[2]), tmp = path.join(process.env.RUNNER_TEMP, 'novi-update'), home = path.join(tmp, 'My NOVI'), exe = path.join(home, 'NOVI.exe'); mkdirSync(tmp, { recursive: true })
const pkg = JSON.parse(readFileSync('package.json', 'utf8')), setup = `NOVI-Setup-${pkg.version}.exe`, sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (m) => { console.log('::error title=update::' + m.replaceAll('\n', ' | ').slice(0, 900)); process.exitCode = 1; throw new Error(m) }, ok = (v, m) => (v ? console.log('ok   ', m) : fail(m))
const version = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim()
const running = () => execFileSync('powershell', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process -Filter \"Name='NOVI.exe'\" | Where-Object { $_.CommandLine -notmatch '--type=' }).CommandLine"], { encoding: 'utf8' }).trim()

// What people will get: the numbers in latest.yml must fit the installer, and the app inside must ask NOVI's own releases.
const yml = readFileSync(path.join(from, 'latest.yml'), 'utf8'), bytes = readFileSync(path.join(from, setup))
ok(yml.includes(`version: ${pkg.version}`) && yml.includes(createHash('sha512').update(bytes).digest('base64')), 'latest.yml names this version and its SHA-512')
ok(existsSync(path.join(from, setup + '.blockmap')), 'the block map is there')
const own = readFileSync(path.join(from, 'win-unpacked/resources/app-update.yml'), 'utf8'); ok(/provider: github/.test(own) && /owner: vivil-gif/.test(own) && /repo: novi/.test(own), 'the app asks its own releases')

const site = await serve(from), conf = path.join(tmp, 'old.json'), old = path.join(tmp, 'old')
writeFileSync(conf, JSON.stringify({ ...pkg.build, directories: { ...pkg.build.directories, output: old }, extraMetadata: { version: '1.0.0' }, publish: { provider: 'generic', url: site.url, useMultipleRangeRequest: false } }))
const b = spawnSync('node', ['node_modules/electron-builder/cli.js', '--win', 'nsis', '--x64', '--publish', 'never', '--config', conf], { encoding: 'utf8' }); if (b.status) fail('building the old version: ' + (b.stdout + b.stderr).slice(-700))
copyFileSync(path.join(old, 'NOVI-Setup-1.0.0.exe.blockmap'), path.join(from, 'NOVI-Setup-1.0.0.exe.blockmap')) // every release keeps its own list of parts online
const inst = spawnSync(path.join(old, 'NOVI-Setup-1.0.0.exe'), ['/S', `/D=${home}`], { windowsVerbatimArguments: true }); ok(inst.status === 0 && existsSync(exe) && version().startsWith('1.0.0'), 'the old version is installed')

const app = await electron.launch({ executablePath: exe, args: ['--hidden'] }); app.context().setDefaultTimeout(30000)
const find = async (n) => { for (let i = 0; i < 200; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await sleep(100) } fail(n + ' did not open') }
const wheel = await find('wheel.html'); await wheel.waitForFunction(() => window.novi); await wheel.evaluate(async () => { await novi.setSettings({ quality: 71 }); await novi.openSettings() })
const room = (await find('settings.html')).locator('[data-room=update]'); await room.getByRole('button', { name: 'Check for updates' }).click()
await room.locator('[role=status]', { hasText: `NOVI ${pkg.version} is here!` }).waitFor(); await room.getByRole('button', { name: 'Update now' }).click()
const t0 = Date.now(), said = []
while (!existsSync(exe) || !(() => { try { return version().startsWith(pkg.version) && running() } catch { return false } })()) {
  const s = await Promise.race([room.locator('[role=status]').innerText({ timeout: 500 }).catch(() => ''), sleep(700).then(() => '')]); if (s && s !== said.at(-1)) said.push(s)
  if (Date.now() - t0 > 240000 || /didn’t finish/.test(s)) fail(`no update after ${Math.round((Date.now() - t0) / 1000)} s; it said ${JSON.stringify(said.slice(-4))}; now ${existsSync(exe) ? version() : 'missing'}; running ${running()}`)
  await sleep(1500)
}
ok(true, `it closed, updated to ${version()} and opened again by itself in ${Math.round((Date.now() - t0) / 1000)} s`)
ok(running().includes('--updated'), 'it knows it was updated')
const part = site.bytes / statSync(path.join(from, setup)).size; console.log(`downloaded ${(site.bytes / 1e6).toFixed(1)} MB of ${(bytes.length / 1e6).toFixed(1)} MB`)
ok(part < 0.5, `only the changed parts were downloaded (${(part * 100).toFixed(1)}%)`)
ok(JSON.parse(readFileSync(path.join(process.env.APPDATA, 'NOVI/settings.json'), 'utf8')).quality === 71, 'the settings are kept')
ok(existsSync(path.join(home, 'resources/models/birefnet-lite/model_fp16.onnx')) && existsSync(path.join(home, 'Uninstall NOVI.exe')), 'it is complete, in the same folder')
await sleep(6000); ok(running(), 'it keeps running')
spawnSync('taskkill', ['/IM', 'NOVI.exe', '/T', '/F']); await sleep(2000)
spawnSync(path.join(home, 'Uninstall NOVI.exe'), ['/S', `_?=${home}`], { windowsVerbatimArguments: true }); ok(!existsSync(exe), 'it uninstalls')
rmSync(path.join(from, 'NOVI-Setup-1.0.0.exe.blockmap')); site.close(); process.exit()
