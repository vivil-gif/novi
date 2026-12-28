// Compares how fast a full-screen 3D program runs with and without NOVI. It covers the screen for two minutes, so it is for GitHub's PCs.
//   node test/game.mjs <work>      A PC without a graphics card draws everything with the processor, where a background program hurts most.
import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const dir = path.resolve(process.argv[2]), exe = path.resolve('node_modules/electron/dist/electron.exe'), sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)); rmSync(dir, { recursive: true, force: true }); mkdirSync(path.join(dir, 'game'), { recursive: true })
const log = path.join(dir, 'frames'); writeFileSync(log, '')
writeFileSync(path.join(dir, 'game/package.json'), '{"name":"game","main":"main.js"}')
writeFileSync(path.join(dir, 'game/index.html'), `<body style="margin:0;background:#000"><canvas style="width:100vw;height:100vh"></canvas><script>
const c = document.querySelector('canvas'), g = c.getContext('webgl'); c.width = 640; c.height = 360
const s = (t, x) => { const h = g.createShader(t); g.shaderSource(h, x); g.compileShader(h); return h }, p = g.createProgram()
g.attachShader(p, s(g.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}')); g.attachShader(p, s(g.FRAGMENT_SHADER, 'precision highp float;uniform float t;void main(){vec2 z=gl_FragCoord.xy/360.-vec2(1.2,.5),k=vec2(cos(t),sin(t))*.75;float n=0.;for(int i=0;i<24;i++){z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+k;n+=exp(-dot(z,z));}gl_FragColor=vec4(n/24.,n/40.,.4,1);}'))
g.linkProgram(p); g.useProgram(p); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1,-1,3,-1,-1,3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0)
const u = g.getUniformLocation(p, 't'), one = new Uint8Array(4); let n = 0, slow = 0, last = performance.now(), from = last
const draw = (now) => { g.viewport(0, 0, c.width, c.height); g.uniform1f(u, now / 3000); g.drawArrays(g.TRIANGLES, 0, 3); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, one); n++; const t = performance.now(); slow = Math.max(slow, t - last); last = t; if (t - from >= 1000) { document.title = (n * 1000 / (t - from)).toFixed(1) + ' ' + slow.toFixed(0); n = slow = 0; from = t } requestAnimationFrame(draw) }; requestAnimationFrame(draw)
</script>`)
writeFileSync(path.join(dir, 'game/main.js'), `const { app, BrowserWindow } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(dir, 'game-profile'))}); app.commandLine.appendSwitch('disable-gpu-vsync'); app.commandLine.appendSwitch('disable-frame-rate-limit'); app.commandLine.appendSwitch('ignore-gpu-blocklist'); app.commandLine.appendSwitch('enable-unsafe-swiftshader')
app.whenReady().then(() => { const w = new BrowserWindow({ fullscreen: true, frame: false }); w.on('page-title-updated', (_e, t) => require('fs').appendFileSync(${JSON.stringify(log)}, Date.now() + ' ' + t + '\\n')); w.loadFile('index.html'); w.focus() })`)
const game = spawn(exe, [path.join(dir, 'game')], { stdio: 'ignore' }), kill = (p) => { try { execFileSync('taskkill', ['/PID', p.pid, '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } }
const seconds = async (s) => { const from = Date.now(); await sleep(s); return readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split(' ').map(Number)).filter((l) => l[0] > from && l[1] > 0) }
const mid = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1] }
const off = [], on = []; let bad = 0
try {
  await sleep(8)
  for (let i = 0; i < 2; i++) {
    off.push(...await seconds(12))
    const novi = spawn(exe, ['.', `--user-data-dir=${path.join(dir, 'profile')}`, '--hidden'], { stdio: 'ignore' })
    await sleep(28) // it has started and had its 20 seconds to notice the game
    on.push(...await seconds(12)); kill(novi); await sleep(4)
  }
  off.push(...await seconds(12))
  if (off.length < 10 || on.length < 10) throw new Error(`the game did not run: ${off.length} and ${on.length} seconds`)
  const a = mid(off.map((x) => x[1])), b = mid(on.map((x) => x[1])), change = (b / a - 1) * 100
  const text = `a full-screen 3D program: ${a.toFixed(1)} frames per second without NOVI, ${b.toFixed(1)} with it (${change.toFixed(1)}%); longest frame ${mid(off.map((x) => x[2]))} ms and ${mid(on.map((x) => x[2]))} ms`
  if (change < -5) { bad = 1; console.log('FAIL  ' + text) } else console.log('ok    ' + text)
} catch (e) { bad = 1; console.log('FAIL  ' + e.message) } finally { kill(game) }
process.exit(bad)
