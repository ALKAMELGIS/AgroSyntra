# Writes OPENWEATHER_API_KEY into the root .env and verifies it by reading the file back.
# Usage (from any PowerShell):  powershell -ExecutionPolicy Bypass -File C:\Users\Use\Desktop\AgroSyntra\Platform\scripts\set-weather-key.ps1
$ErrorActionPreference = 'Stop'
$envFile = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) '.env'
Write-Host "Target file: $envFile"
if (-not (Test-Path -LiteralPath $envFile)) { Write-Host "FAILED: $envFile does not exist" -ForegroundColor Red; exit 1 }

$secure = Read-Host 'OpenWeatherMap API key (input hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim().Trim('"').Trim("'") }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
if ($key.Length -eq 0) { Write-Host 'FAILED: no key entered' -ForegroundColor Red; exit 1 }
$m = [regex]::Match($key, '(?i)appid=([0-9a-f]{32})(?![0-9a-f])')
if ($m.Success) { $key = $m.Groups[1].Value; Write-Host 'Pasted text was a request URL; using its appid value.' -ForegroundColor Yellow }

$lines = [IO.File]::ReadAllLines($envFile)
$found = $false
$out = foreach ($l in $lines) {
    if ($l -match '^\s*OPENWEATHER_API_KEY\s*=') { $found = $true; "OPENWEATHER_API_KEY=$key" } else { $l }
}
if (-not $found) { $out = @($out) + "OPENWEATHER_API_KEY=$key" }
[IO.File]::WriteAllLines($envFile, [string[]]$out, (New-Object Text.UTF8Encoding $false))   # UTF-8 without BOM

# Verify from disk — never trust the write call alone
$check = ([IO.File]::ReadAllLines($envFile) | Where-Object { $_ -match '^OPENWEATHER_API_KEY=' } | Select-Object -First 1) -replace '^OPENWEATHER_API_KEY=', ''
if ($check -ceq $key) {
    Write-Host ("OK: key saved and verified ({0} chars, file modified {1:HH:mm:ss})" -f $check.Length, (Get-Item -LiteralPath $envFile).LastWriteTime) -ForegroundColor Green
    if ($check -notmatch '^[0-9a-fA-F]{32}$') { Write-Host 'Note: OpenWeatherMap keys are normally 32 hex characters — double-check you copied the whole key.' -ForegroundColor Yellow }
} else {
    Write-Host 'FAILED: the file does not contain the key after writing' -ForegroundColor Red; exit 1
}
