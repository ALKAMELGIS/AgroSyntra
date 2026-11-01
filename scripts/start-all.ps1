# Starts AgroSyntra locally and opens it: database check, migrations, API (:8000), web app (:5173), public site (:5174).
# Usage: double-click start.cmd in the project folder, or:  powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Test-Port([int]$port) {
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $port); $c.Close(); return $true } catch { return $false }
}
function Wait-Port([int]$port, [int]$seconds) {
  for ($i = 0; $i -lt $seconds; $i++) { if (Test-Port $port) { return $true }; Start-Sleep -Seconds 1 }
  return $false
}

# 1) database on :5432 - portable PostgreSQL in .local, a Windows service, or Docker
if (-not (Test-Port 5432)) {
  $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
  $pgctl = Join-Path $root '.local\pgsql\pgsql\bin\pg_ctl.exe'
  $data = @("$root\.local\pgdata", "$env:LOCALAPPDATA\AgroSyntra\pgdata", "$env:USERPROFILE\pgdata") | Where-Object { Test-Path (Join-Path $_ 'PG_VERSION') } | Select-Object -First 1
  if ($svc) { Write-Host "Starting service $($svc.Name)..."; Start-Service $svc.Name }
  elseif ((Test-Path $pgctl) -and $data) { Write-Host "Starting PostgreSQL from $data..."; & $pgctl -D $data -l "$data\server.log" start | Out-Null }
  elseif (Get-Command docker -ErrorAction SilentlyContinue) { Write-Host 'Starting the database container...'; docker compose up -d db | Out-Null }
  if (-not (Wait-Port 5432 40)) { Write-Host 'Database is not running on port 5432. Start PostgreSQL, then run this again.' -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
}
Write-Host 'Database: OK' -ForegroundColor Green

# 2) migrations
$py = Join-Path $root 'Backend\.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Write-Host 'Backend\.venv is missing. Run: cd Backend; python -m venv .venv; .venv\Scripts\pip install -r requirements-dev.txt' -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
Push-Location Backend; & $py -m alembic upgrade head; Pop-Location

# 3) dependencies for the two web apps (only when something is missing)
if (-not (Test-Path 'Frontend\node_modules')) { Push-Location Frontend; npm install; Pop-Location }
if (-not (Test-Path 'HomePage\node_modules\cobe') -or -not (Test-Path 'HomePage\node_modules\@fontsource\instrument-serif')) { Push-Location HomePage; npm install; Pop-Location }

# 4) servers, each in its own window. Anything already listening on these ports (an older copy) is stopped first,
#    so what opens is always the current code.
foreach ($port in 8000, 5173, 5174) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "Stopping the old server on port $port (pid $($_.OwningProcess))..."
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}
Start-Sleep -Seconds 1
if (-not (Test-Port 8000)) { Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\Backend'; `$host.UI.RawUI.WindowTitle='AgroSyntra API'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000" }
if (-not (Test-Port 5173)) { Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\Frontend'; `$host.UI.RawUI.WindowTitle='AgroSyntra web'; npm run dev -- --host 127.0.0.1 --port 5173" }
if (-not (Test-Port 5174)) { Start-Process powershell -ArgumentList '-NoExit', '-Command', "Set-Location '$root\HomePage'; `$host.UI.RawUI.WindowTitle='AgroSyntra site'; npm run dev -- --host 127.0.0.1" }

$ok = (Wait-Port 8000 60) -and (Wait-Port 5173 60) -and (Wait-Port 5174 60)
if ($ok) {
  Write-Host 'API http://127.0.0.1:8000  |  App http://127.0.0.1:5173  |  Site http://127.0.0.1:5174' -ForegroundColor Green
  Write-Host 'If the browser still shows the old look, press Ctrl+F5 once to clear its cache.' -ForegroundColor Yellow
  Start-Process ('http://127.0.0.1:5174/?v=' + [DateTimeOffset]::Now.ToUnixTimeSeconds())
  Start-Process 'http://127.0.0.1:5173'
} else { Write-Host 'A server did not start; check its window for the error.' -ForegroundColor Yellow }
Read-Host 'Press Enter to close this window (the servers keep running in theirs)'
