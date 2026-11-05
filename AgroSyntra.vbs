' AgroSyntra: double-click to start the system silently and open it in the browser.
' The first run also puts an "AgroSyntra" icon on the desktop. Problems appear in a small message box;
' details are in .local\logs.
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
  lnk.IconLocation = root & "\scripts\agrosyntra.ico"
  lnk.Description = "Start AgroSyntra"
  lnk.Save
End If

cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\scripts\start-all.ps1"" -Quiet"
sh.Run cmd, 0, False
