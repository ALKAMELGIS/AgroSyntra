# Moved to Platform\scripts\auto-update.ps1. This forwarder keeps a computer that still runs the old path working during
# the move to the new folder layout; it is removed once that computer runs from Platform\scripts.
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path (Split-Path -Parent $PSScriptRoot) 'Platform\scripts\auto-update.ps1') @args
