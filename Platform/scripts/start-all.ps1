# Starts AgroSyntra locally and opens it: database check, migrations, API (:8000), web app (:5173), public site (:5174).
# Usage: double-click start.cmd in the project folder, or:  powershell -ExecutionPolicy Bypass -File Platform\scripts\start-all.ps1
# -Quiet: no console windows at all (servers run hidden, output goes to .local\logs), servers already running are kept,
#         problems are shown in a small message box. Used by the AgroSyntra desktop icon and the start-with-Windows launcher.
# -NoBrowser: start (or keep) the servers without opening the browser (start-with-Windows).
param([switch]$Quiet, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)  # Platform\scripts -> the project folder
Set-Location $root
$logs = Join-Path $root '.local\logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
if ($Quiet) {
  # an earlier launcher that got stuck (still running, invisible) must not block this one
  Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*start-all.ps1*-Quiet*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  # one log per run, so a file still held open by another process can never stop the launcher
  Get-ChildItem $logs -Filter 'launcher-*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -Skip 9 | Remove-Item -ErrorAction SilentlyContinue
  try { Start-Transcript -Path (Join-Path $logs ("launcher-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))) -Force | Out-Null } catch { }
}

function Fail([string]$msg) {
  if ($Quiet) { (New-Object -ComObject WScript.Shell).Popup($msg, 0, 'AgroSyntra', 48) | Out-Null; try { Stop-Transcript | Out-Null } catch { }; exit 1 }
  Write-Host $msg -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1
}
# any unexpected error: say so (a message box in quiet mode) instead of stopping silently
trap { Fail ("AgroSyntra could not start: " + $_.Exception.Message + "`nDetails: $logs") }

function Open-App {
  if ($NoBrowser) { return }
  # the system's front door is the public site (its Sign in leads into the app on :5173)
  Start-Process 'http://127.0.0.1:5174/'
}

function Test-Port([int]$port) {
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $c.Close(); return $true } catch { return $false }
}
function Test-Api {
  # the port alone is not enough: a crashed app behind uvicorn's reloader still holds :8000 and answers 500
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 4; return $r.StatusCode -eq 200 } catch { return $false }
}
function Wait-Api([int]$seconds) {
  for ($i = 0; $i -lt $seconds; $i++) { if (Test-Api) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}
function Stop-Port([int]$port) {
  # whatever listens on the port, and the reloader that started it
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" -ErrorAction SilentlyContinue
    if ($p -and $p.ParentProcessId) { Stop-Process -Id $p.ParentProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 1
}
function Wait-Port([int]$port, [int]$seconds) {
  for ($i = 0; $i -lt $seconds; $i++) { if (Test-Port $port) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}

function Need-Install([string]$dir) {
  # true when a dependency in package.json is missing from node_modules (added by an update) or older than the version
  # package.json asks for (upgraded by an update, e.g. MapLibre 4 -> 6)
  $pkg = Get-Content (Join-Path $root "$dir\package.json") -Raw | ConvertFrom-Json
  foreach ($sec in 'dependencies', 'devDependencies') {
    if (-not $pkg.$sec) { continue }
    foreach ($p in $pkg.$sec.PSObject.Properties) {
      $file = Join-Path $root "$dir\node_modules\$($p.Name)\package.json"
      if (-not (Test-Path $file)) { return $true }
      $want = ($p.Value -replace '^[\^~>=\s]+', '') -replace '[^0-9.].*$', ''
      $have = ((Get-Content $file -Raw | ConvertFrom-Json).version) -replace '[^0-9.].*$', ''
      try { if ($want -and $have -and ([version]$have -lt [version]$want)) { return $true } } catch { }
    }
  }
  return $false
}
# the folders were reorganised (HomePage -> Landing -> Frontend\site, AndroidApp -> Mobile\android, scripts/deploy/docs/e2e/ML -> Platform).
# Git moves the code; what Git does not track stays behind in the old folders: packages are carried over (no
# reinstall), the rest goes to .local\old-folders (nothing is deleted), and the Windows shortcuts are pointed at the new
# launcher. Does nothing on a folder that already has the new layout.
function Move-Layout {
  # the site's dev server was started inside HomePage or Landing: it keeps that folder open (and serves files that are gone)
  if ((Test-Path (Join-Path $root 'HomePage')) -or (Test-Path (Join-Path $root 'Landing'))) {
    Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 2
  }
  $carry = @{ 'HomePage\node_modules' = 'Frontend\site\node_modules'; 'HomePage\dist-online' = 'Frontend\site\dist-online';
              'Landing\node_modules' = 'Frontend\site\node_modules'; 'Landing\dist-online' = 'Frontend\site\dist-online'; 'e2e\node_modules' = 'Platform\e2e\node_modules' }
  foreach ($k in $carry.Keys) {
    $from = Join-Path $root $k; $to = Join-Path $root $carry[$k]
    if ((Test-Path $from) -and -not (Test-Path $to)) { try { Move-Item $from $to -ErrorAction Stop; Write-Host "Moved $k to $($carry[$k])" } catch { } }
  }
  $old = Join-Path $root '.local\old-folders'
  foreach ($d in 'HomePage', 'Landing', 'AndroidApp', 'DesignSystem', 'ML', 'e2e', 'docs', 'deploy', 'scripts', 'AgroSyntra-update', 'Mobile\build', 'Mobile\.dart_tool') {
    $p = Join-Path $root $d
    if (-not (Test-Path $p)) { continue }
    if (& git -C $root ls-files -- ($d -replace '\\', '/') 2>$null) { continue }  # still holds tracked files: not a leftover
    New-Item -ItemType Directory -Force -Path $old | Out-Null
    try { Move-Item $p (Join-Path $old ($d -replace '\\', '-')) -Force -ErrorAction Stop; Write-Host "Moved the old $d folder to .local\old-folders" } catch { }
  }
  $sh = New-Object -ComObject WScript.Shell
  foreach ($lnkPath in (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AgroSyntra.lnk'), (Join-Path ([Environment]::GetFolderPath('Startup')) 'AgroSyntra.lnk')) {
    if (-not (Test-Path $lnkPath)) { continue }
    $l = $sh.CreateShortcut($lnkPath)
    if ($l.Arguments -like "*$root\scripts\*" -or $l.IconLocation -like "*$root\scripts\*") {
      $l.Arguments = $l.Arguments.Replace("$root\scripts\", "$root\Platform\scripts\")
      $l.IconLocation = $l.IconLocation.Replace("$root\scripts\", "$root\Platform\scripts\")
      $l.Save()
    }
    Write-Host "Shortcut $(Split-Path -Leaf (Split-Path -Parent $lnkPath)): $($l.Arguments)"
  }
}
try { Move-Layout } catch { }
$installs = @('Frontend', 'Frontend\site') | Where-Object { Need-Install $_ }

# automatic updates from GitHub (set up once with Platform\scripts\auto-update.ps1): keep its hidden watcher running
function Start-Updater {
  if (-not (Test-Path (Join-Path $root '.git')) -or -not (Get-Command git -ErrorAction SilentlyContinue)) { return }
  $running = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*auto-update.ps1*-Watch*' }
  # a watcher that stopped beating (stuck) is replaced
  $beat = Get-Item (Join-Path $root '.local\updater-heartbeat.txt') -ErrorAction SilentlyContinue
  if ($running -and (-not $beat -or ((Get-Date) - $beat.LastWriteTime).TotalMinutes -gt 10)) {
    $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; $running = $null
  }
  if ($running) { return }
  Start-Process conhost.exe -WorkingDirectory $root -WindowStyle Hidden -ArgumentList '--headless', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', """$root\Platform\scripts\auto-update.ps1""", '-Watch'
}
Start-Updater

# the phone app: AgroSyntra over a private https address, found by the app by itself (Platform\scripts\phone-link.ps1)
function Start-PhoneLink {
  if (-not (Test-Path (Join-Path $root 'Mobile\android\channel.txt'))) { return }
  $running = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*phone-link.ps1*' }
  # an update changed the script: replace the running copy
  $changed = (Get-Item (Join-Path $root 'Platform\scripts\phone-link.ps1')).LastWriteTime
  $old = $running | Where-Object { $_.CreationDate -lt $changed }
  foreach ($p in $old) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($running -and -not $old) { return }
  if ($old) { Start-Sleep -Seconds 1 }
  Start-Process conhost.exe -WorkingDirectory $root -WindowStyle Hidden -ArgumentList '--headless', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', """$root\Platform\scripts\phone-link.ps1"""
}
Start-PhoneLink

# the API runs without auto-reload (on Windows a reload can hang it): restart it when its code changed since it started
$apiStamp = Join-Path $root '.local\api-code.txt'
$apiCode = "$((Get-ChildItem "$root\Backend\app" -Recurse -Filter *.py -ErrorAction SilentlyContinue | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum.Ticks)"
$apiStale = -not (Test-Path $apiStamp) -or ((Get-Content $apiStamp -ErrorAction SilentlyContinue) -ne $apiCode)
function Test-Lan([int]$port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in '0.0.0.0', '::' }) }
if ($Quiet -and -not $installs -and -not $apiStale -and (Test-Api) -and (Test-Port 5173) -and (Test-Port 5174) -and (Test-Lan 5173) -and (Test-Lan 5174)) { Open-App; try { Stop-Transcript | Out-Null } catch { }; exit 0 }

# 1) database: SQLite by default (one file, Backend\storage\agrosyntra.db - nothing to start).
#    PostgreSQL only when DATABASE_URL in Backend\.env points to it: portable PostgreSQL in .local or a Windows service (no Docker)
$dbUrl = ''
foreach ($envFile in @("$root\Backend\.env", "$root\.env")) {
  if (Test-Path $envFile) {
    $line = Get-Content $envFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=\s*\S' } | Select-Object -First 1
    if ($line) { $dbUrl = ($line -split '=', 2)[1].Trim().Trim('"'); break }
  }
}
$usePg = $dbUrl -like 'postgres*'
if ($usePg -and -not (Test-Port 5432)) {
  $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
  $pgctl = Join-Path $root '.local\pgsql\pgsql\bin\pg_ctl.exe'
  $data = @("$root\.local\pgdata", "$env:LOCALAPPDATA\AgroSyntra\pgdata", "$env:USERPROFILE\pgdata") | Where-Object { Test-Path (Join-Path $_ 'PG_VERSION') } | Select-Object -First 1
  if ($svc) { Write-Host "Starting service $($svc.Name)..."; Start-Service $svc.Name }
  elseif ((Test-Path $pgctl) -and $data) {
    # started detached: piping or waiting on pg_ctl hangs, because the server it spawns keeps the output handle open
    Write-Host "Starting PostgreSQL from $data..."
    Start-Process -FilePath $pgctl -ArgumentList '-D', """$data""", '-l', """$data\server.log""", '-W', 'start' -WindowStyle Hidden
  }
  if (-not (Wait-Port 5432 40)) { Fail 'The database is not running on port 5432. Start PostgreSQL, then open AgroSyntra again.' }
}
if ($usePg) { Write-Host 'Database: PostgreSQL OK' -ForegroundColor Green } else { Write-Host 'Database: SQLite (Backend\storage\agrosyntra.db)' -ForegroundColor Green }

# 1b) service keys typed into .env.example (a template no program reads, and one that is pushed to GitHub):
#     move them into the real settings files (.env for the web app, Backend\.env for the API) and blank them in the template.
$keys = 'SENTINEL_HUB_CLIENT_ID', 'SENTINEL_HUB_CLIENT_SECRET', 'SENTINEL_HUB_INSTANCE_ID', 'VITE_MAPBOX_ACCESS_TOKEN', 'OPENWEATHER_API_KEY',
        'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SMTP_PASSWORD', 'TWENTYFIRST_API_KEY'
function Set-EnvValue([string]$file, [string]$key, [string]$value) {
  $lines = @(); if (Test-Path $file) { $lines = @(Get-Content $file -Encoding UTF8) }
  $hit = $false
  $lines = $lines | ForEach-Object { if ($_ -match "^\s*$key\s*=") { $hit = $true; "$key=$value" } else { $_ } }
  if (-not $hit) { $lines = @($lines) + "$key=$value" }
  [IO.File]::WriteAllLines($file, [string[]]$lines, (New-Object Text.UTF8Encoding $false))  # no BOM: dotenv readers choke on it
}
$example = Join-Path $root '.env.example'
if (Test-Path $example) {
  $text = Get-Content $example -Raw -Encoding UTF8
  $found = @{}
  foreach ($k in $keys) { if ($text -match "(?m)^[ \t]*$k[ \t]*=[ \t]*([^\s#]+)[ \t]*\r?$") { $found[$k] = $Matches[1] } }
  # a Mapbox token pasted into the commented "MAPBOX_ACCESS_TOKEN=" hint still counts
  if (-not $found['VITE_MAPBOX_ACCESS_TOKEN'] -and $text -match 'MAPBOX_ACCESS_TOKEN[ \t]*=[ \t]*(pk\.[A-Za-z0-9_-][A-Za-z0-9._-]+)') { $found['VITE_MAPBOX_ACCESS_TOKEN'] = $Matches[1] }
  if ($found.Count -gt 0) {
    foreach ($k in $found.Keys) {
      Set-EnvValue (Join-Path $root '.env') $k $found[$k]
      Set-EnvValue (Join-Path $root 'Backend\.env') $k $found[$k]
      $text = $text -replace "(?m)^([ \t]*$k[ \t]*=)[^\r\n]*", '$1'
    }
    $text = $text -replace 'MAPBOX_ACCESS_TOKEN[ \t]*=[ \t]*pk\.[A-Za-z0-9_-][A-Za-z0-9._-]+', 'MAPBOX_ACCESS_TOKEN=<your-mapbox-token>'
    [IO.File]::WriteAllText($example, $text, (New-Object Text.UTF8Encoding $false))
    Write-Host "Moved $($found.Count) key(s) from .env.example into .env and Backend\.env: $($found.Keys -join ', ')" -ForegroundColor Yellow
  }
}

# 2) migrations
$py = Join-Path $root 'Backend\.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Fail 'Backend\.venv is missing. Run: cd Backend; python -m venv .venv; .venv\Scripts\pip install -r requirements-dev.txt' }
Push-Location Backend
# Python packages an update added (e.g. cryptography): install what is missing before the API imports them
& $py ensure_deps.py
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail 'Some Python packages could not be installed. Check the internet connection, then open AgroSyntra again.' }
& $py -m alembic upgrade head
Pop-Location

# 3) dependencies for the two web apps: install when any package is missing (also after an update adds one), and
#    restart that app's dev server so it picks the new packages up
$ports = @{ 'Frontend' = 5173; 'Frontend\site' = 5174 }
foreach ($d in $installs) {
  Write-Host "Installing packages for $d..."
  Push-Location $d; npm install --no-audit --no-fund; Pop-Location
  Get-NetTCPConnection -LocalPort $ports[$d] -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}

# 4) servers. Visible mode: each in its own window, and anything already listening on these ports (an older copy) is
#    stopped first so what opens is always the current code. Quiet mode: hidden, logging to .local\logs, and a server
#    that already answers is kept (the API reloads itself on code changes; Vite does too).
if (-not $Quiet) {
  foreach ($port in 8000, 5173, 5174) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
      Write-Host "Stopping the old server on port $port (pid $($_.OwningProcess))..."
      Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Seconds 1
}
function Start-Server([string]$title, [string]$dir, [string]$cmd, [string]$log) {
  if ($Quiet) {
    # conhost --headless: no window at all, even where Windows Terminal is the default console (it ignores -WindowStyle Hidden)
    Start-Process conhost.exe -WorkingDirectory $dir -WindowStyle Hidden -ArgumentList '--headless', 'cmd.exe', '/c', "$cmd > ""$logs\$log"" 2>&1"
  } else {
    Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$dir'; `$host.UI.RawUI.WindowTitle='$title'; $cmd"
  }
}
if ((Test-Port 8000) -and -not (Test-Api)) { Write-Host 'The API is not answering: restarting it...'; Stop-Port 8000 }
elseif ((Test-Port 8000) -and $apiStale) { Write-Host 'The API was updated: restarting it...'; Stop-Port 8000 }
if (-not (Test-Port 8000)) { Set-Content -Path $apiStamp -Value $apiCode }
if (-not (Test-Port 8000)) { Start-Server 'AgroSyntra API' "$root\Backend" '.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000' 'api.log' }
# the web app must not start its own API (this script runs it): set here, inherited by both the PowerShell and the cmd window
$env:AGS_NO_API_AUTOSTART = '1'
# the web app and the site listen on the local network too, so the AgroSyntra phone app (same Wi-Fi) can open them; the
# API stays on this computer only (the web app forwards /api to it). A server from before this change listened on
# 127.0.0.1 only: restart it once.
foreach ($port in 5173, 5174) {
  $l = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($l -and -not ($l | Where-Object { $_.LocalAddress -in '0.0.0.0', '::' })) { $l | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 1 }
}
if (-not (Test-Port 5173)) { Start-Server 'AgroSyntra web' "$root\Frontend" 'npm run dev -- --host 0.0.0.0 --port 5173' 'web.log' }
if (-not (Test-Port 5174)) { Start-Server 'AgroSyntra site' "$root\Frontend\site" 'npm run dev -- --host 0.0.0.0' 'site.log' }

# the address to type in the phone app (it can also find it by itself)
$lan = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -in 'Dhcp', 'Manual' } |
  Sort-Object { if ($_.InterfaceAlias -match 'Wi-?Fi|Wireless|WLAN') { 0 } else { 1 } } | Select-Object -First 1 -ExpandProperty IPAddress
if ($lan) { Set-Content -Path (Join-Path $root '.local\phone-address.txt') -Value "Phone app address: $($lan):5173" }

$ok = (Wait-Api 90) -and (Wait-Port 5173 90) -and (Wait-Port 5174 90)
if ($ok) {
  Write-Host 'API http://127.0.0.1:8000  |  App http://127.0.0.1:5173  |  Site http://127.0.0.1:5174' -ForegroundColor Green
  if ($lan) { Write-Host "Phone app (same Wi-Fi): $($lan)" -ForegroundColor Green }
  Open-App
} else {
  $down = @(@{p=8000; n='API (api.log)'}, @{p=5173; n='web app (web.log)'}, @{p=5174; n='site (site.log)'} | Where-Object { if ($_.p -eq 8000) { -not (Test-Api) } else { -not (Test-Port $_.p) } } | ForEach-Object { $_.n }) -join ', '
  if ($Quiet) { Fail "AgroSyntra could not start: $down. The details are in $logs." }
  Write-Host 'A server did not start; check its window for the error.' -ForegroundColor Yellow
}
if ($Quiet) { try { Stop-Transcript | Out-Null } catch { }; exit 0 }
Read-Host 'Press Enter to close this window (the servers keep running in theirs)'
