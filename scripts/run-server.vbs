Option Explicit

Dim fso, shell, scriptDir, repoDir, logsDir, env, cmd, argPort, argDomain
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoDir = fso.GetParentFolderName(scriptDir)
logsDir = fso.BuildPath(repoDir, "logs")

If Not fso.FolderExists(logsDir) Then
  fso.CreateFolder(logsDir)
End If

argPort = ""
If WScript.Arguments.Count > 0 Then
  argPort = Trim(WScript.Arguments(0))
End If

argDomain = ""
If WScript.Arguments.Count > 1 Then
  argDomain = Trim(WScript.Arguments(1))
End If

Set env = shell.Environment("PROCESS")
If env("HOST") = "" Then env("HOST") = "0.0.0.0"
If argPort <> "" Then
  env("PORT") = argPort
ElseIf env("PORT") = "" Then
  env("PORT") = "80"
End If

If LCase(argDomain) = "off" Or LCase(argDomain) = "none" Then
  env("MDNS_ENABLED") = "0"
ElseIf argDomain <> "" Then
  env("MDNS_HOSTNAME") = argDomain
ElseIf env("MDNS_HOSTNAME") = "" Then
  env("MDNS_HOSTNAME") = "spcfaculty.local"
End If

shell.CurrentDirectory = repoDir
cmd = "cmd.exe /c ""node scripts\server.mjs >> logs\server.log 2>&1"""

' Window style 0 = hidden (no console window), False = do not block WScript
shell.Run cmd, 0, False
