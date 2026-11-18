' Starts the AgroSyntra servers silently when Windows starts (no browser, no windows).
Option Explicit
Dim sh, fso, root
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName)))  ' Platform\scripts -> the project folder
sh.Run "conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\Platform\scripts\start-all.ps1"" -Quiet -NoBrowser", 0, False
