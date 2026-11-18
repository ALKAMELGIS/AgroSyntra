' AgroSyntra: double-click to start the system silently and open it in the browser.
' The first run also puts an "AgroSyntra" icon on the desktop and makes the servers start quietly with Windows
' (delete "AgroSyntra" from the Startup folder - Win+R, shell:startup - to turn that off).
' Problems appear in a small message box; details are in .local\logs.
Option Explicit
Dim sh, fso, root, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(WScript.ScriptFullName)

Dim desk, lnk
desk = sh.SpecialFolders("Desktop")
If Not fso.FileExists(desk & "\AgroSyntra.lnk") Then
  Set lnk = sh.CreateShortcut(desk & "\AgroSyntra.lnk")
  lnk.TargetPath = "wscript.exe"
  lnk.Arguments = """" & root & "\AgroSyntra.vbs"""
  lnk.WorkingDirectory = root
  lnk.IconLocation = root & "\Platform\scripts\agrosyntra.ico"
  lnk.Description = "Start AgroSyntra"
  lnk.Save
End If

Dim startup
startup = sh.SpecialFolders("Startup")
If Not fso.FileExists(startup & "\AgroSyntra.lnk") Then
  Set lnk = sh.CreateShortcut(startup & "\AgroSyntra.lnk")
  lnk.TargetPath = "wscript.exe"
  lnk.Arguments = """" & root & "\Platform\scripts\autostart.vbs"""
  lnk.WorkingDirectory = root
  lnk.IconLocation = root & "\Platform\scripts\agrosyntra.ico"
  lnk.Description = "Start the AgroSyntra servers with Windows"
  lnk.Save
End If

cmd = "conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\Platform\scripts\start-all.ps1"" -Quiet"
sh.Run cmd, 0, False
