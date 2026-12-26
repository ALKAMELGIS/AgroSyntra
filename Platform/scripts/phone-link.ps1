# Makes AgroSyntra reachable from the AgroSyntra phone app anywhere (mobile data or any Wi-Fi), with nothing to set up:
#  1. builds the web app for phones (fast to load over mobile data) into Frontend\dist-phone, again after every update;
#  2. serves it on 127.0.0.1:5180 with the public site (landing page) at / (Platform/scripts/online-server.mjs; /api is
#     forwarded to the API on this computer);
#  3. opens a Cloudflare quick tunnel to it (cloudflared, downloaded once into .local\bin) - a private https address;
#  4. announces that address on the app's own channel (ntfy.sh topic from Mobile\android\channel.txt), so the phone app
#     finds it by itself, also after the computer restarts and the address changes.
# Started hidden by start-all.ps1 (one copy). Log: .local\logs\phone-link.log
param([int]$Port = 5180)
$ErrorActionPreference = 'Stop'
$env:npm_config_yes = 'true'  # npm / npx never stop to ask a question nobody sees (this script runs hidden)
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is many times slower with its progress bar
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)  # Platform\scripts -> the project folder
Set-Location $root
$logs = Join-Path $root '.local\logs'
$bin = Join-Path $root '.local\bin'
New-Item -ItemType Directory -Force -Path $logs, $bin | Out-Null
$logFile = Join-Path $logs 'phone-link.log'
function Log([string]$msg) { try { Add-Content -Path $logFile -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $msg) -Encoding UTF8 } catch { } }

# one copy only
$others = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*phone-link.ps1*' }
if ($others) { exit 0 }

$channelFile = Join-Path $root 'Mobile\android\channel.txt'
if (-not (Test-Path $channelFile)) { Log 'Mobile\android\channel.txt is missing: phone link off.'; exit 0 }
$channel = (Get-Content $channelFile -Raw).Trim()

$cf = Join-Path $bin 'cloudflared.exe'
# a tunnel left by an earlier copy of this script (replaced after an update)
Get-Process cloudflared -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $cf } | Stop-Process -Force -ErrorAction SilentlyContinue
function Ensure-Cloudflared {
  if (Test-Path $cf) { return $true }
  try {
    Log 'Downloading cloudflared (once)...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile "$cf.part"
    Move-Item -Force "$cf.part" $cf
    return $true
  } catch { Log "cloudflared download failed: $($_.Exception.Message)"; return $false }
}

$front = Join-Path $root 'Frontend'
$dist = Join-Path $front 'dist-phone'
$stampFile = Join-Path $root '.local\phone-build.txt'
function Source-Stamp {
  $site = Join-Path $root 'Frontend\site'
  $files = @(Get-ChildItem (Join-Path $front 'src'), (Join-Path $front 'public'), (Join-Path $site 'src'), (Join-Path $site 'public') -Recurse -File -ErrorAction SilentlyContinue) +
    @(Get-Item (Join-Path $front 'package.json'), (Join-Path $front 'next.config.ts'), (Join-Path $site 'package.json'), (Join-Path $site 'next.config.ts'), (Join-Path $root 'Platform\scripts\online-server.mjs') -ErrorAction SilentlyContinue)
  "$(($files | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum.Ticks)-$($files.Count)"
}
function Build-App {
  $stamp = Source-Stamp
  $siteDist = Join-Path $root 'Frontend\site\dist-online'
  if ((Test-Path (Join-Path $dist 'index.html')) -and (Test-Path (Join-Path $siteDist 'index.html')) -and (Get-Content $stampFile -ErrorAction SilentlyContinue) -eq $stamp) { return $false }
  Log 'Building the app and the site for the online link...'
  # the app's home links lead to the site at /site/ on the same address; the site's Sign in leads to the app's /login
  Push-Location $front
  & cmd.exe /c "set VITE_SITE_URL=/site&& node scripts\build.mjs --outDir dist-phone > ""$logs\phone-build.log"" 2>&1"
  $ok = $LASTEXITCODE -eq 0
  Pop-Location
  Push-Location (Join-Path $root 'Frontend\site')
  & cmd.exe /c "set VITE_APP_URL=/&& set VITE_API_URL=&& node ..\scripts\build.mjs --cwd . --base /site/ --outDir dist-online > ""$logs\site-build.log"" 2>&1"
  if ($LASTEXITCODE -ne 0) { Log 'Site build failed (see site-build.log): the link opens the sign-in page.' }
  Pop-Location
  if ($ok) { Set-Content -Path $stampFile -Value $stamp; Log 'Build done.' } else { Log "Build failed (see phone-build.log)." }
  return $ok
}

function Test-Port([int]$p) { try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $p); $c.Close(); return $true } catch { return $false } }
$preview = $null
function Start-Preview {
  if ($script:preview -and -not $script:preview.HasExited) { try { Stop-Process -Id $script:preview.Id -Force } catch { } }
  Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  $script:preview = Start-Process cmd.exe -WorkingDirectory $root -WindowStyle Hidden -PassThru -ArgumentList '/c', "node Platform\scripts\online-server.mjs $Port > ""$logs\phone-preview.log"" 2>&1"
  for ($i = 0; $i -lt 60 -and -not (Test-Port $Port); $i++) { Start-Sleep -Seconds 1 }
}

$tunnel = $null
$url = $null
function Start-Tunnel {
  if ($script:tunnel -and -not $script:tunnel.HasExited) { try { Stop-Process -Id $script:tunnel.Id -Force } catch { } }
  $tlog = Join-Path $logs 'phone-tunnel.log'
  Remove-Item $tlog -ErrorAction SilentlyContinue
  $script:tunnel = Start-Process $cf -WindowStyle Hidden -PassThru -ArgumentList 'tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$Port", '--logfile', """$tlog"""
  $script:url = $null
  $script:tunnelFails = 0
  for ($i = 0; $i -lt 60 -and -not $script:url; $i++) {
    Start-Sleep -Seconds 1
    $m = Select-String -Path $tlog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($m) { $script:url = $m.Matches[0].Value }
  }
  if ($script:url) { Log "Phone address: $($script:url)"; Announce } else { Log 'The tunnel did not give an address (see phone-tunnel.log).' }
}
# a quick tunnel can be dropped by Cloudflare while cloudflared keeps running ("Tunnel not found"): the process looks
# alive but the address is dead. Seen in its log, or three failed visits in a row (about 90 s), it is replaced.
$tunnelFails = 0
function Tunnel-Alive {
  $tlog = Join-Path $logs 'phone-tunnel.log'
  $tail = Get-Content $tlog -Tail 6 -ErrorAction SilentlyContinue
  if ($tail -match 'Tunnel not found') { return $false }
  # ask the API itself through the tunnel: 2xx-4xx (401 when signed out) is our server answering. A 5xx is not: Cloudflare
  # answers 502 / 530 (error 1033) for a quick tunnel that lost its connection, and those pages used to count as alive,
  # so a dead address stayed announced for hours and the web app said "server not reachable".
  $code = 0
  try { $code = [int](Invoke-WebRequest -UseBasicParsing -Uri "$($script:url)/api/v1/auth/me" -TimeoutSec 15).StatusCode }
  catch { if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode } }
  if ($code -gt 0 -and $code -lt 500) { $script:tunnelFails = 0; return $true }
  # our own server is down behind a working tunnel: restart it rather than the tunnel
  if (-not (Test-Port $Port)) { Log 'The phone server stopped: restarting it.'; Start-Preview }
  $script:tunnelFails++
  return $script:tunnelFails -lt 3
}
$announced = [datetime]::MinValue
function Announce {
  if (-not $script:url) { return }
  try {
    Invoke-RestMethod -Method Post -Uri "https://ntfy.sh/$channel" -Body $script:url -Headers @{ 'Cache' = 'yes'; 'Title' = 'AgroSyntra' } | Out-Null
    $script:announced = Get-Date
    Set-Content -Path (Join-Path $root '.local\phone-address.txt') -Value "Phone app address: $($script:url)"
  } catch { Log "Could not announce the address: $($_.Exception.Message)" }
}

# once the cloud server runs (deploy/cloud), the phone app uses it and this computer's link is not needed
function Server-Active {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "https://ntfy.sh/$channel/json?poll=1&since=12h" -TimeoutSec 15
    foreach ($line in ($r.Content -split "`n")) { if ($line -match '"title":"server"') { return $true } }
  } catch { }
  return $false
}
$standby = $false
function Stand-Down {
  if (-not $script:standby) { Log 'The AgroSyntra cloud server is running: the phone app uses it, this computer stops serving phones.' }
  $script:standby = $true
  if ($script:tunnel -and -not $script:tunnel.HasExited) { try { Stop-Process -Id $script:tunnel.Id -Force } catch { } }
  if ($script:preview -and -not $script:preview.HasExited) { try { Stop-Process -Id $script:preview.Id -Force } catch { } }
}

# the web app on GitHub Pages (https://alkamelgis.github.io/AgroSyntra-Management/): a build for that address,
# pushed to the gh-pages branch of the public AgroSyntra-Management repository with this computer's GitHub sign-in
# (its main branch is not touched). It finds the server like the phone app does.
$pagesRepo = 'https://github.com/ALKAMELGIS/AgroSyntra-Management.git'
$pagesBase = '/AgroSyntra-Management/'
$pagesDir = Join-Path $root '.local\pages'
$pagesStamp = Join-Path $root '.local\pages-published.txt'
$pagesTried = [datetime]::MinValue
$revived = [datetime]::MinValue
function Publish-Pages {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { return }
  $stamp = Get-Content $stampFile -ErrorAction SilentlyContinue
  if (-not $stamp -or (Get-Content $pagesStamp -ErrorAction SilentlyContinue) -eq "$pagesBase $stamp") { return }
  if (((Get-Date) - $script:pagesTried).TotalMinutes -lt 5) { return }  # after a failure, try again every 5 minutes
  $script:pagesTried = Get-Date
  try {
    $env:GIT_TERMINAL_PROMPT = '0'
    # the public copy carries no service keys: the Mapbox token stays out (GitHub's push protection refuses it, and a public
    # token on a public site could be used by anyone); the map there falls back to the free imagery
    Set-Content -Path (Join-Path $root '.env.pages') -Value "VITE_MAPBOX_ACCESS_TOKEN=" -Encoding ASCII
    Push-Location $front
    & cmd.exe /c "set AGS_PUBLIC_BUILD=1&& node scripts\build.mjs --base $pagesBase --outDir dist-pages > ""$logs\pages-build.log"" 2>&1"
    $ok = $LASTEXITCODE -eq 0
    Pop-Location
    if (-not $ok) { Log 'GitHub Pages build failed (see pages-build.log).'; return }
    # on top of the published branch (the repository's rules refuse a force push)
    if (Test-Path $pagesDir) { Remove-Item $pagesDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $pagesDir | Out-Null
    & git -C $pagesDir init -q 2>&1 | Out-Null
    & git -C $pagesDir config core.autocrlf false 2>&1 | Out-Null
    & git -C $pagesDir fetch -q --depth 1 $pagesRepo gh-pages 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { & git -C $pagesDir checkout -q -B gh-pages FETCH_HEAD 2>&1 | Out-Null } else { & git -C $pagesDir checkout -q -b gh-pages 2>&1 | Out-Null }
    Get-ChildItem $pagesDir -Force | Where-Object { $_.Name -ne '.git' } | Remove-Item -Recurse -Force
    Copy-Item -Path (Join-Path $front 'dist-pages\*') -Destination $pagesDir -Recurse -Force
    Copy-Item (Join-Path $pagesDir 'index.html') (Join-Path $pagesDir '404.html') -Force  # every app address opens the app
    Set-Content -Path (Join-Path $pagesDir '.nojekyll') -Value ''
    & git -C $pagesDir add -A 2>&1 | Out-Null
    & git -C $pagesDir -c user.name='AgroSyntra' -c user.email='pages@agrosyntra.app' commit -q -m "AgroSyntra web app $stamp" 2>&1 | Out-Null
    $out = & git -C $pagesDir push -q $pagesRepo gh-pages 2>&1
    if ($LASTEXITCODE -eq 0) { Set-Content -Path $pagesStamp -Value "$pagesBase $stamp"; Log 'Published the web app to GitHub Pages.' }
    else { Log "GitHub Pages publish failed: $((@($out) | Where-Object { $_ -notmatch '^warning:' }) -join ' ')" }
  } catch { Log "GitHub Pages publish failed: $($_.Exception.Message)" }
}

Build-App | Out-Null
if (-not (Test-Path (Join-Path $dist 'index.html'))) { Log 'No phone build: phone link off.'; exit 0 }
Publish-Pages
if (Server-Active) { Stand-Down }
else {
  if (-not (Ensure-Cloudflared)) { exit 0 }
  Start-Preview
  Start-Tunnel
  Log 'Phone link running.'
}

while ($true) {
  Start-Sleep -Seconds 30
  try {
    # an update changed the app: build again, publish it, serve the new build (same tunnel, same address)
    $built = Build-App
    Publish-Pages
    # the update watcher stopped beating: start-all replaces it (and this script, when it changed)
    $beat = Get-Item (Join-Path $root '.local\updater-heartbeat.txt') -ErrorAction SilentlyContinue
    if ($beat -and ((Get-Date) - $beat.LastWriteTime).TotalMinutes -gt 10 -and ((Get-Date) - $script:revived).TotalMinutes -gt 15) {
      $script:revived = Get-Date; Log 'The update watcher stopped: starting it again.'
      Start-Process conhost.exe -WorkingDirectory $root -WindowStyle Hidden -ArgumentList '--headless', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', """$root\Platform\scripts\start-all.ps1""", '-Quiet', '-NoBrowser'
    }
    if (Server-Active) { Stand-Down; continue }
    if ($standby) { $standby = $false; Log 'The cloud server is gone: this computer serves phones again.' }
    if ($built) { Start-Preview }
    if (-not $preview -or $preview.HasExited -or -not (Test-Port $Port)) { Log 'Restarting the phone server.'; Start-Preview }
    if (-not (Test-Path $cf)) { Ensure-Cloudflared | Out-Null }
    if (-not $tunnel -or $tunnel.HasExited -or -not $url) { Log 'Restarting the tunnel.'; Start-Tunnel }
    elseif (-not (Tunnel-Alive)) { Log "The tunnel address stopped working ($url): opening a new one."; Start-Tunnel }
    # ntfy keeps a message for 12 hours: say it again well before that
    if (((Get-Date) - $announced).TotalHours -gt 4) { Announce }
  } catch { Log "Phone link: $($_.Exception.Message)" }
}
