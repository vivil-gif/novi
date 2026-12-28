# Holds a real file in File Explorer with a simulated mouse and reads what the helper says. It takes over the mouse, so it is for GitHub's PCs only.
#   powershell -File test/hold.ps1 <folder with photo.jpg>
param([Parameter(Mandatory)][string]$Dir)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This is meant for the GitHub build only.' }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type 'using System;using System.Runtime.InteropServices;public class M{[DllImport("user32.dll")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,int x,int y,uint d,IntPtr e);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);}'
[void][M]::SetProcessDpiAwarenessContext([IntPtr]-4)
$folder = Join-Path $Dir 'held'; New-Item -ItemType Directory -Force $folder | Out-Null; Copy-Item (Join-Path $Dir 'photo.jpg') $folder -Force
$i = New-Object Diagnostics.ProcessStartInfo ((Resolve-Path 'dist/novi-helper.exe').Path), "$PID"; $i.UseShellExecute = $false; $i.RedirectStandardInput = $true; $i.RedirectStandardOutput = $true
$h = [Diagnostics.Process]::Start($i); $said = [Collections.ArrayList]::Synchronized((New-Object Collections.ArrayList))
$null = Register-ObjectEvent $h OutputDataReceived -Action { if ($EventArgs.Data) { [void]$Event.MessageData.Add($EventArgs.Data) } } -MessageData $said; $h.BeginOutputReadLine()
$h.StandardInput.WriteLine('cfg {"hold":true,"alt":false,"delay":300,"badge":true}')
function Say($ok, $what) { "$(if ($ok) { 'ok  ' } else { 'FAIL' }) $what" }
function Wait-Said($re, $ms) { $t = [Diagnostics.Stopwatch]::StartNew(); while ($t.ElapsedMilliseconds -lt $ms) { if ($said -match $re) { return $true }; Start-Sleep -Milliseconds 20 }; $false }
Start-Process explorer.exe $folder; $item = $null
for ($n = 0; $n -lt 100 -and -not $item; $n++) {
  Start-Sleep -Milliseconds 200
  $w = [Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ClassNameProperty), 'CabinetWClass'))
  if ($w) { $item = $w.FindAll('Descendants', (New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty), ([Windows.Automation.ControlType]::ListItem))) | Where-Object { $_.Current.Name -like 'photo*' } | Select-Object -First 1 }
}
if (-not $item) { 'FAIL File Explorer did not show the file'; $h.Kill(); return }
[void][M]::SetForegroundWindow([IntPtr]$w.Current.NativeWindowHandle); Start-Sleep 3
function Hold($name) {
  $r = $item.Current.BoundingRectangle; $said.Clear(); [void][M]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)); [M]::mouse_event(1, 1, 0, 0, [IntPtr]::Zero); Start-Sleep -Milliseconds 250
  $t = [Diagnostics.Stopwatch]::StartNew(); [M]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero); $ok = Wait-Said '"hold":\[.*photo\.jpg' 4000; $ms = $t.ElapsedMilliseconds
  [M]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero); Say $ok "$name, seen after $ms ms; it said: $($said -join ' ')"; Say (Wait-Said '"release":true' 3000) "$name, and let go"
}
Hold 'a held file'
Start-Sleep 1
# In its own program: the helper is told that this one is NOVI, whose own windows never count.
$said.Clear(); $f = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-STA', '-Command', "Add-Type -AssemblyName System.Windows.Forms; `$f = New-Object Windows.Forms.Form; `$f.FormBorderStyle = 'None'; `$f.StartPosition = 'Manual'; `$f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds; `$f.TopMost = `$true; `$f.Add_Shown({ `$f.Activate() }); [Windows.Forms.Application]::Run(`$f)"
Say (Wait-Said '"game":true' 25000) "a full-screen window is noticed; it said: $($said -join ' ')"; Stop-Process $f.Id; [void][M]::SetForegroundWindow([IntPtr]$w.Current.NativeWindowHandle); Start-Sleep -Milliseconds 400
Hold 'a file held right after it'
$h.StandardInput.Close(); if (-not $h.WaitForExit(3000)) { $h.Kill() }
