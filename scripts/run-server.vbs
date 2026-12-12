Option Explicit

Dim fso, shell, scriptDir, repoDir, logsDir, supervisorPath, env, cmd, argPort, argDomain, argNodeExe, nodeExe
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repoDir = fso.GetParentFolderName(scriptDir)
logsDir = fso.BuildPath(repoDir, "logs")
supervisorPath = fso.BuildPath(scriptDir, "supervisor.mjs")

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

argNodeExe = ""
If WScript.Arguments.Count > 2 Then
  argNodeExe = Trim(WScript.Arguments(2))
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

nodeExe = "node"
If argNodeExe <> "" And fso.FileExists(argNodeExe) Then
  nodeExe = argNodeExe
ElseIf fso.FileExists("C:\Program Files\nodejs\node.exe") Then
  nodeExe = "C:\Program Files\nodejs\node.exe"
End If

shell.CurrentDirectory = repoDir
cmd = """" & nodeExe & """ """ & supervisorPath & """"

' Window style 0 = hidden (no console window), True = wait so Task Scheduler tracks supervisor health
shell.Run cmd, 0, True
