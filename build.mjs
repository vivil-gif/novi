import { build, context } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'

const only = process.argv[2]
mkdirSync('dist', { recursive: true })
const node = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', packages: 'external', logLevel: 'warning', sourcemap: false }
const jobs = {
  main: () => build({ ...node, packages: 'bundle', entryPoints: { main: 'src/main/main.ts' }, outdir: 'dist', external: ['electron'] }), // carries the updater inside,
  preload: () => build({ ...node, entryPoints: { preload: 'src/main/preload.ts' }, outdir: 'dist', external: ['electron'] }),
  engine: () => build({ ...node, entryPoints: { engine: 'src/engine/index.ts' }, outdir: 'dist' }),
  test: () => build({ ...node, entryPoints: { 'test-engine': 'test/engine.ts' }, outdir: 'dist' }),
  ui: async () => {
    await build({
      bundle: true, minify: true, target: 'chrome130', format: 'esm', jsx: 'automatic', logLevel: 'warning', outdir: 'dist/ui',
      entryPoints: { wheel: 'src/renderer/wheel.tsx', editor: 'src/renderer/editor.tsx', settings: 'src/renderer/settings.tsx', twitch: 'src/renderer/twitch.tsx', target: 'src/renderer/target.ts', badge: 'src/renderer/badge.ts' },
      loader: { '.woff2': 'file' }, define: { 'process.env.NODE_ENV': '"production"' },
    })
    for (const n of ['wheel', 'editor', 'settings', 'twitch', 'target', 'badge']) cpSync(`src/renderer/${n}.html`, `dist/ui/${n}.html`)
    for (const f of ['logo', 'logo-small']) cpSync(`build/${f}.png`, `dist/ui/${f}.png`)
    cpSync('build/world', 'dist/ui/world', { recursive: true })
  },
  // The helper watches for holds and drags in Explorer and finds the file an open viewer shows. csc.exe ships with every Windows 10 and 11.
  helper: () => {
    const src = 'native/helper.cs', out = 'dist/novi-helper.exe'
    if (existsSync(out) && statSync(out).mtimeMs > statSync(src).mtimeMs) return
    const net = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET\\Framework64\\v4.0.30319'), csc = path.join(net, 'csc.exe')
    const refs = ['System.Web.Extensions.dll', 'System.Management.dll', 'Microsoft.CSharp.dll', 'Accessibility.dll', ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map((n) => path.join(net, 'WPF', `${n}.dll`)), ...['System.Runtime', 'System.Runtime.WindowsRuntime'].map((n) => path.join(net, `${n}.dll`)), ...['Windows.Media', 'Windows.Foundation', 'Windows.ApplicationModel'].map((n) => path.join(process.env.WINDIR ?? 'C:\\Windows', 'System32\\WinMetadata', `${n}.winmd`))]
    const r = spawnSync(csc, ['/nologo', '/optimize', '/target:winexe', '/platform:x64', `/out:${path.normalize(out)}`, ...refs.map((r) => `/r:${r}`), path.normalize(src)], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stdout + r.stderr)
  },
}
const names = only ? only.split(',') : ['main', 'preload', 'engine', 'ui', 'helper']
await Promise.all(names.map((n) => jobs[n]()))
