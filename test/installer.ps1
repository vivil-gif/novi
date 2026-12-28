# Installs NOVI quietly, starts it, and uninstalls it. For GitHub's empty build PC only: it replaces and removes an installed NOVI.
#   powershell -File test/installer.ps1 <NOVI-Setup.exe>
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'This is meant for the GitHub build only.' }
$dir = Join-Path $env:RUNNER_TEMP 'NOVI'; $exe = Join-Path $dir 'NOVI.exe'
$p = Start-Process $Setup -ArgumentList '/S', "/D=$dir" -PassThru -Wait
if ($p.ExitCode -ne 0 -or -not (Test-Path $exe)) { throw "The installer ended with $($p.ExitCode)" }
$want = (Get-Content package.json -Raw | ConvertFrom-Json).version; $is = (Get-Item $exe).VersionInfo.ProductVersion
if (-not $is.StartsWith($want)) { throw "Installed $is, expected $want" }
foreach ($f in 'models\birefnet-lite\model_fp16.onnx', 'app.asar.unpacked\node_modules\ffmpeg-ffprobe-static\ffmpeg.exe', 'app.asar.unpacked\dist\novi-helper.exe') { if (-not (Test-Path (Join-Path $dir "resources\$f"))) { throw "Missing: $f" } }
$run = Start-Process $exe -ArgumentList '--hidden' -PassThru; Start-Sleep 12
if ($run.HasExited) { throw "NOVI closed by itself with $($run.ExitCode)" }
Get-Process NOVI, novi-helper -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
Start-Process (Join-Path $dir 'Uninstall NOVI.exe') -ArgumentList '/S', "_?=$dir" -Wait
if (Test-Path $exe) { throw 'The uninstaller left NOVI behind' }
"ok  installed $is, started, uninstalled"
