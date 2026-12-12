[CmdletBinding()]
param(
	[int]$Port = 80,
	[switch]$PauseOnExit
)

$ErrorActionPreference = 'Stop'
$exitCode = 0

try {
	$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
	$taskName = 'FacultySERMSPortal'

	$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
	if ($task) {
		$taskArgs = $task.Actions[0].Arguments
		if (-not $PSBoundParameters.ContainsKey('Port') -and $taskArgs -match 'run-server\.vbs["'']?\s+(\d+)') {
			$Port = [int]$Matches[1]
		}
		Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
		Start-Sleep -Milliseconds 400
		Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
		Write-Host "Removed Scheduled Task '$taskName'." -ForegroundColor Green
	} else {
		Write-Host "Scheduled Task '$taskName' was not registered."
	}

	$stoppedCount = 0

	Get-CimInstance Win32_Process -Filter "Name = 'wscript.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like '*run-server.vbs*' -and $_.CommandLine -like "*$repoRoot*" } |
		ForEach-Object {
			Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
			$stoppedCount++
		}

	Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like "*$repoRoot*supervisor.mjs*" } |
		ForEach-Object {
			Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
			$stoppedCount++
		}

	Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
		Where-Object {
			$_.CommandLine -like "*$repoRoot*server.mjs*" -or
			$_.CommandLine -like "*$repoRoot*build*index.js*"
		} |
		ForEach-Object {
			Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
			$stoppedCount++
		}

	Write-Host "Stopped $stoppedCount background server/supervisor process(es)."

	$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
		[Security.Principal.WindowsBuiltInRole]::Administrator
	)
	if ($isAdmin) {
		Get-NetFirewallRule -DisplayName 'Faculty SERMS Portal (*)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
		Get-NetFirewallRule -DisplayName "Faculty SERMS Portal (TCP $Port)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
		Write-Host 'Removed Faculty SERMS Portal Windows Firewall rules.'
	} else {
		Write-Host 'Note: Not running as Administrator; firewall rules (if any) were not modified.' -ForegroundColor Yellow
	}

	Write-Host ''
	Write-Host 'Auto-start uninstall complete.' -ForegroundColor Green
} catch {
	Write-Host "`nUninstall failed: $($_.Exception.Message)" -ForegroundColor Red
	$exitCode = 1
} finally {
	if ($PauseOnExit) {
		Write-Host ''
		Read-Host 'Press Enter to close this window' | Out-Null
	}
}

if ($exitCode -ne 0) {
	exit $exitCode
}
