[CmdletBinding()]
param(
	[int]$Port = 80
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskName = 'FacultySERMSPortal'

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
	Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
	Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
	Write-Host "Removed Scheduled Task '$taskName'."
} else {
	Write-Host "Scheduled Task '$taskName' was not registered."
}

$stoppedCount = 0
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
	Where-Object { $_.CommandLine -like "*$repoRoot*scripts*server.mjs*" -or $_.CommandLine -like '*scripts\server.mjs*' -or $_.CommandLine -like "*$repoRoot*build*index.js*" -or $_.CommandLine -like '*build\index.js*' } |
	ForEach-Object {
		Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
		$stoppedCount++
	}
Write-Host "Stopped $stoppedCount background server process(es)."

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
	[Security.Principal.WindowsBuiltInRole]::Administrator
)
if ($isAdmin) {
	Get-NetFirewallRule -DisplayName 'Faculty SERMS Portal (*)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
	Get-NetFirewallRule -DisplayName "Faculty SERMS Portal (TCP $Port)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}
