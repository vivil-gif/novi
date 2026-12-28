// The logo with the real helper and real viewers. Opens the sample files given, so windows appear on the desktop.
// node test/viewers.mjs <picture> <video> [other picture in the same folder]
import { _electron as electron } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
const [pic, vid] = process.argv.slice(2), exe = process.env.NOVI_EXE
const args = [`--user-data-dir=${path.join(os.tmpdir(), 'novi-tests/viewers')}`, '--hidden']
const app = await electron.launch(exe ? { executablePath: exe, args } : { executablePath: 'node_modules/electron/dist/electron.exe', args: ['.', ...args] })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const page = async (n) => { for (let i = 0; i < 60; i++) { const p = app.windows().find((w) => w.url().includes(n)); if (p) return p; await sleep(50) } throw new Error(n + ' missing') }
const win = (n) => app.evaluate(({ BrowserWindow, screen }, n) => { const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(n)); return w?.isVisible() ? screen.dipToScreenRect(w, w.getBounds()) : null }, n)
const wait = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await sleep(60) } return -1 }
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim()
let bad = 0
const shut = (h) => h && ps(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $w=[System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]${h}); if($w.Current.ClassName -match 'ApplicationFrameWindow|WinUIDesktopWin32WindowClass'){ try { $w.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close() } catch {} }`) // a full-screen window has no close pattern
const say = (ok, n, more = '') => { if (!ok) bad++; console.log(`${ok ? 'ok   ' : 'FAIL '} ${n}  ${more}`) }
const wheel = await page('wheel.html')
for (const [kind, f] of [['picture', pic], ['video', vid]]) {
  if (f === '-') continue
  const name = path.basename(f)
  const other = kind === 'video' && process.env.PLAYER // a program that opens the file in a player other than the default one
  spawn(other || 'explorer.exe', other ? ['Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', path.normalize(f)] : [path.normalize(f)], { detached: true, stdio: 'ignore' }).unref() // what a double-click does
  const ms = await wait(async () => (await win('badge')) && (await (await page('badge.html')).evaluate(() => document.getElementById('b').title)).includes(name), 12000)
  say(ms >= 0, `${kind}: logo appears`, `${ms} ms after opening`)
  if (ms < 0) { console.log('      front window: ' + ps(`Add-Type 'using System;using System.Runtime.InteropServices;public class F{[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);}'; $h=[F]::GetForegroundWindow(); $p=0; [void][F]::GetWindowThreadProcessId($h,[ref]$p); (Get-Process -Id $p).ProcessName`)); continue }
  await sleep(700)
  const b = await win('badge')
  const top = ps(`Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class T{[StructLayout(LayoutKind.Sequential)]public struct P{public int x,y;}[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,int f);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);public static string At(int x,int y){SetProcessDpiAwarenessContext(new IntPtr(-4));var s=new StringBuilder(200);GetWindowText(GetAncestor(WindowFromPoint(new P{x=x,y=y}),2),s,200);return s.ToString();}}'; [T]::At(${b.x + b.width / 2},${b.y + b.height / 2})`)
  say(top === 'NOVI logo', `${kind}: logo is really in front of the viewer`, `window at that spot: ${top}`)
  await (await page('badge.html')).locator('#b').click()
  await wheel.waitForFunction((n) => document.querySelector('.pill')?.innerText.replace(/\s/g, '') === n && document.querySelector('.facts'), name, { timeout: 8000 }).then(() => say(true, `${kind}: click opens the wheel on ${name}`), () => say(false, `${kind}: wheel shows the wrong file`))
  await wheel.evaluate(() => { novi.hideWheel() })
  say(await wait(async () => !(await win('wheel')), 2000) >= 0, `${kind}: wheel closes`)
  await sleep(300)
  const hit = ps(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; Add-Type 'using System;using System.Runtime.InteropServices;public class G{[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();}'; [void][G]::SetProcessDpiAwarenessContext([IntPtr](-4)); $w=[System.Windows.Automation.AutomationElement]::FromHandle([G]::GetForegroundWindow()); $r=$w.Current.BoundingRectangle; 'handle ' + $w.Current.NativeWindowHandle; 'window ' + $r.ToString(); $w.FindAll('Descendants',(New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsInvokePatternAvailableProperty,$true))) | % { $c=$_.Current.BoundingRectangle; if($c.Left -lt ${b.x + b.width} -and $c.Right -gt ${b.x} -and $c.Top -lt ${b.y + b.height} -and $c.Bottom -gt ${b.y}){ 'covers ' + $_.Current.Name } }`)
  say(!/covers/.test(hit), `${kind}: logo covers no viewer button`, `logo ${b.x},${b.y} ${b.width}px, ${hit.replace(/\r?\n/g, '; ')}`)
  shut(/handle (\d+)/.exec(hit)?.[1]) // only the window this test opened
}
await app.evaluate(({ app }) => app.quit()).catch(() => {})
process.exit(bad ? 1 : 0)
