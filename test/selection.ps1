# Selects two files in a real Explorer window and asks the helper what is selected.
param([string]$Folder)
$ErrorActionPreference = 'Stop'
$Folder = (Resolve-Path $Folder).Path
Start-Process explorer.exe "`"$Folder`""
$shell = New-Object -ComObject Shell.Application
$w = $null
for ($i = 0; $i -lt 60 -and -not $w; $i++) { Start-Sleep -Milliseconds 200; $w = $shell.Windows() | Where-Object { $_.Document -and $_.Document.Folder.Self.Path -eq $Folder } | Select-Object -First 1 }
if (-not $w) { throw 'Explorer did not open' }
try {
  $items = @($w.Document.Folder.Items() | Where-Object { $_.Path -match '\.(jpg|png)$' }) | Select-Object -First 2
  $w.Document.SelectItem($items[0], 1 + 4 + 8 + 16); $w.Document.SelectItem($items[1], 1)
  Add-Type -Namespace T -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);'
  $h = [IntPtr]$w.HWND
  [void][T.U]::ShowWindow($h, 6); Start-Sleep -Milliseconds 300; [void][T.U]::ShowWindow($h, 9); [void][T.U]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 700
  "explorer in front: $([T.U]::GetForegroundWindow() -eq $h); selected: $($w.Document.SelectedItems().Count)"
  $p = New-Object Diagnostics.Process
  $p.StartInfo.FileName = (Resolve-Path "$PSScriptRoot\..\dist\novi-helper.exe").Path
  $p.StartInfo.UseShellExecute = $false; $p.StartInfo.RedirectStandardInput = $true; $p.StartInfo.RedirectStandardOutput = $true
  [void]$p.Start(); $p.StandardInput.WriteLine('sel'); $p.StandardInput.Flush()
  $line = $p.StandardOutput.ReadLineAsync(); [void]$line.Wait(5000); $line.Result
  $p.StandardInput.Close(); [void]$p.WaitForExit(2000)
} finally { $w.Quit() }
