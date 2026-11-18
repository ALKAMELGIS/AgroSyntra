' Moved to Platform\scripts\autostart.vbs; kept until this computer's Startup shortcut points there (start-all.ps1 does that).
CreateObject("WScript.Shell").Run "wscript.exe """ & CreateObject("Scripting.FileSystemObject").GetParentFolderName(CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)) & "\Platform\scripts\autostart.vbs""", 0, False
