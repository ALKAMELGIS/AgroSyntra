# Keeps this AgroSyntra folder in step with GitHub (ALKAMELGIS/AgroSyntra, branch main) - no zip files to download.
#
# One-time setup (needs Git for Windows; the first run asks you to sign in to GitHub once, Git remembers it):
#   powershell -ExecutionPolicy Bypass -File Platform\scripts\auto-update.ps1
# After that start.cmd / the desktop icon start the watcher by themselves (hidden). It checks GitHub every few seconds;
# when there is a new version it replaces the changed files, then runs start-all.ps1 -Quiet -NoBrowser, which installs
# new packages, upgrades the database and restarts the API when its code changed. The web app and the site reload in the
# browser by themselves (Vite).
#
# Kept as they are: .env, Backend\.env, the database (Backend\storage), node_modules, .venv, .local - Git ignores them.
#
# -Watch: keep running and check every -Interval seconds (what start-all.ps1 launches). Without it: update once.
param([switch]$Watch, [int]$Interval = 20, [switch]$Restarted)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)  # Platform\scripts -> the project folder
Set-Location $root
$logs = Join-Path $root '.local\logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$logFile = Join-Path $logs 'auto-update.log'
$repoUrl = 'https://github.com/ALKAMELGIS/AgroSyntra.git'
$branch = 'main'

function Log([string]$msg) {
  $line = "{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg
  try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch { }
  if (-not $Watch) { Write-Host $msg }
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  if ($Watch) { Log 'Git is not installed: automatic updates are off.'; exit 0 }
  Write-Host 'Git is not installed. Install it once with:  winget install --id Git.Git -e' -ForegroundColor Yellow
  Write-Host 'then close this window, open a new PowerShell and run this script again.'
  Read-Host 'Press Enter to close'; exit 1
}

# the hidden watcher must never wait for a password prompt nobody can see
if ($Watch) { $env:GIT_TERMINAL_PROMPT = '0'; $env:GCM_INTERACTIVE = 'never' }

function Invoke-Git([string[]]$a) {
  $out = & git -C $root @a 2>&1
  if ($LASTEXITCODE -ne 0) { throw "git $($a -join ' '): $out" }
  return $out
}

# first run: turn the folder into a copy of the GitHub repository without touching ignored files (.env, database, packages)
if (-not (Test-Path (Join-Path $root '.git'))) {
  Log 'Connecting this folder to GitHub...'
  Invoke-Git @('init', '-q') | Out-Null
  Invoke-Git @('remote', 'add', 'origin', $repoUrl) | Out-Null
}
$remote = (& git -C $root remote get-url origin 2>$null)
if (-not $remote) { Invoke-Git @('remote', 'add', 'origin', $repoUrl) | Out-Null }
elseif ($remote -notlike '*ALKAMELGIS/AgroSyntra*' -and $remote -notlike '*ALKAMELGIS/agrosyntra*') { Invoke-Git @('remote', 'set-url', 'origin', $repoUrl) | Out-Null }

function Update-Once {
  # never wait on a stalled connection or a sign-in prompt nobody sees
  try { Invoke-Git @('-c', 'credential.interactive=false', '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=30', 'fetch', '-q', 'origin', $branch) | Out-Null } catch { Log "GitHub could not be reached ($($_.Exception.Message.Split("`n")[0])). Trying again later."; return $false }
  $new = (Invoke-Git @('rev-parse', "origin/$branch")).Trim()
  $old = (& git -C $root rev-parse -q --verify HEAD 2>$null)
  if ($old) { $old = "$old".Trim() }
  if ($old -eq $new) { return $false }

  # service keys typed into .env.example are moved into .env by start-all.ps1: keep them until that has happened
  $example = Join-Path $root '.env.example'
  $keep = $null
  if ((Test-Path $example) -and $old -and (& git -C $root status --porcelain -- .env.example)) { $keep = [IO.File]::ReadAllText($example) }

  Invoke-Git @('reset', '-q', '--hard', "origin/$branch") | Out-Null
  if ($keep) { [IO.File]::WriteAllText($example, $keep, (New-Object Text.UTF8Encoding $false)) }
  # a folder left behind by an old zip that the app no longer has
  $stale = Join-Path $root 'Frontend\src\features\landing'
  if (Test-Path $stale) { Remove-Item $stale -Recurse -Force -ErrorAction SilentlyContinue }

  $msg = (Invoke-Git @('log', '-1', '--format=%h %s')) -join ' '
  Log "Updated to $msg"
  return $true
}

function Apply-Update {
  # packages, database migrations, API restart - start-all.ps1 already knows when each one is needed
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'start-all.ps1') -Quiet -NoBrowser
}

if (-not $Watch) {
  $changed = Update-Once
  if (-not $changed) { Write-Host 'Already up to date.' -ForegroundColor Green }
  Write-Host 'Starting AgroSyntra (automatic updates are on from now on)...' -ForegroundColor Green
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'start-all.ps1') -Quiet
  exit 0
}

# watcher: one copy only
$me = $PID
$others = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ProcessId -ne $me -and $_.CommandLine -like '*auto-update.ps1*-Watch*' }
if ($others -and -not $Restarted) { exit 0 }
Log "Watching GitHub for updates every $Interval s."
$selfStamp = (Get-Item $PSCommandPath).LastWriteTimeUtc
while ($true) {
  try {
    if (Update-Once) {
      Apply-Update
      # this script itself changed: continue with the new version
      if ((Get-Item $PSCommandPath).LastWriteTimeUtc -ne $selfStamp) {
        Log 'The updater itself changed: restarting it.'
        Start-Process conhost.exe -WorkingDirectory $root -WindowStyle Hidden -ArgumentList '--headless', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', """$PSCommandPath""", '-Watch', '-Restarted'
        exit 0
      }
    }
  } catch { Log "Update failed: $($_.Exception.Message)" }
  # heartbeat: start-all.ps1 and phone-link.ps1 restart a watcher that stopped beating
  try { Set-Content -Path (Join-Path $root '.local\updater-heartbeat.txt') -Value (Get-Date -Format o) } catch { }
  Start-Sleep -Seconds $Interval
}
