@echo off
rem Stops the AgroSyntra servers (API 8000, app 5173, site 5174). The database keeps running.
powershell -NoProfile -Command "foreach ($p in 8000,5173,5174) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }; Write-Host 'AgroSyntra stopped.'"
timeout /t 2 >nul
