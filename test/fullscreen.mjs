// The shortcut over a full-screen Store player. Needs a default video player that opens in full screen. node test/fullscreen.mjs <video>
import { _electron as electron } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
const vid = path.normalize(process.argv[2]), sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ executablePath: 'node_modules/electron/dist/electron.exe', args: ['.', `--user-data-dir=${path.join(os.tmpdir(), 'novi-tests/full')}`, '--hidden'] })
const ps = (s) => execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim()
const front = (x, y) => ps(`Add-Type 'using System;using System.Text;using System.Runtime.InteropServices;public class T{[StructLayout(LayoutKind.Sequential)]public struct P{public int x,y;}[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(P p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,int f);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);static string N(IntPtr h){var s=new StringBuilder(200);GetWindowText(h,s,200);string t=s.ToString();return t.StartsWith("NOVI")||t.Contains("Movies")||t.Contains("Media Player")?t:"another window";}public static string At(int x,int y){SetProcessDpiAwarenessContext(new IntPtr(-4));return "keyboard: "+N(GetForegroundWindow())+", on top at the wheel: "+N(GetAncestor(WindowFromPoint(new P{x=x,y=y}),2));}}'; [T]::At(${x},${y})`)
let wheel; for (let i = 0; i < 50 && !wheel; i++) { wheel = app.windows().find((w) => w.url().includes('wheel')); await sleep(60) }
await app.evaluate(({ globalShortcut }) => { const r = globalShortcut.register.bind(globalShortcut); globalShortcut.register = (a, f) => { globalThis.pressed = f; return r(a, f) } })
await wheel.evaluate(() => novi.setSettings({ shortcut: 'Control+Alt+W' }))
spawn('explorer.exe', [vid], { detached: true, stdio: 'ignore' }).unref()
await sleep(4500)
console.log('before  ' + front(960, 500))
await app.evaluate(() => globalThis.pressed()); await sleep(1800)
const b = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('wheel')); return w.isVisible() && screen.dipToScreenRect(w, w.getBounds()) })
const s = b ? front(Math.round(b.x + b.width / 2), Math.round(b.y + b.height * 0.45)) : 'no wheel'
console.log('after   ' + s + ', file: ' + (await wheel.evaluate(() => document.querySelector('.pill')?.innerText.replace(/\s/g, ''))))
await app.evaluate(({ app }) => app.quit()).catch(() => {})
process.exit(/keyboard: NOVI, on top at the wheel: NOVI/.test(s) ? 0 : 1)
