[CmdletBinding()]
param(
	[int]$Port = 80,
	[string]$LocalDomain = 'spcfaculty.local',
	[switch]$PauseOnExit
)

try {
	$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
	$logPath = Join-Path $repoRoot 'logs\server.log'
	$taskName = 'FacultySERMSPortal'

	$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
	if ($task) {
		$info = Get-ScheduledTaskInfo -TaskName $taskName
		$taskArgs = $task.Actions[0].Arguments
		if ($taskArgs -match 'run-server\.vbs["'']?\s+(\d+)(?:\s+(\S+))?') {
			if (-not $PSBoundParameters.ContainsKey('Port')) {
				$Port = [int]$Matches[1]
			}
			if (-not $PSBoundParameters.ContainsKey('LocalDomain') -and $Matches[2]) {
				$LocalDomain = $Matches[2]
			}
		}

		Write-Host "Scheduled Task : $taskName ($($task.State))"
		Write-Host "Last Run Time  : $($info.LastRunTime)"
		Write-Host "Last Result    : $($info.LastTaskResult)"
	} else {
		Write-Host "Scheduled Task : $taskName (not installed)"
	}

	try {
		$ha = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/_ha/status" -TimeoutSec 2
		if ($ha -is [string]) { $ha = $ha | ConvertFrom-Json }
		switch ($ha.role) {
			'active' {
				$activeMs = if ($null -ne $ha.activeForMs) { [double]$ha.activeForMs } else { 0 }
				$uptimeSec = [math]::Floor($activeMs / 1000)
				Write-Host "Failover Role  : ACTIVE HOST (serving http://$LocalDomain, up ${uptimeSec}s)" -ForegroundColor Green
			}
			'standby' {
				$peerText = if ($ha.activePeer) { "$($ha.activePeer.pcName) ($($ha.activePeer.ip))" } else { 'unknown peer' }
				Write-Host "Failover Role  : STANDBY HOST (active host: $peerText)" -ForegroundColor Cyan
			}
			'probing' {
				Write-Host 'Failover Role  : PROBING (discovering peers on LAN)' -ForegroundColor Yellow
			}
			default {
				Write-Host "Failover Role  : $($ha.role)" -ForegroundColor Yellow
			}
		}
	} catch {
		Write-Host 'Failover Role  : NOT RESPONDING' -ForegroundColor Red
	}

	try {
		$resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5
		if ($resp -is [string]) { $resp = $resp | ConvertFrom-Json }
		if ($resp.serverOnline) {
			Write-Host 'Health Check   : OK (Campus Server Online)' -ForegroundColor Green
		} else {
			Write-Host 'Health Check   : OK (Campus Server Offline)' -ForegroundColor Yellow
		}
	} catch {
		Write-Host 'Health Check   : NOT RESPONDING' -ForegroundColor Red
	}

	$lanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
		Where-Object {
			$_.IPAddress -notlike '127.*' -and
			$_.IPAddress -notlike '169.254.*' -and
			$_.InterfaceAlias -notlike '*Loopback*' -and
			$_.InterfaceAlias -notlike '*WSL*' -and
			$_.InterfaceAlias -notlike '*vEthernet*'
		} |
		Select-Object -ExpandProperty IPAddress -Unique

	$portSuffix = if ($Port -eq 80) { '' } else { ":$Port" }
	$mdnsDisabled = $LocalDomain -in @('off', 'none')
	if (-not $mdnsDisabled) {
		Write-Host "Local Domain   : http://$LocalDomain$portSuffix" -ForegroundColor Cyan
	}

	if ($lanIps) {
		Write-Host 'Campus LAN URL :'
		foreach ($ip in $lanIps) {
			Write-Host "  http://$ip$portSuffix" -ForegroundColor Cyan
		}
	}

	if (Test-Path $logPath) {
		Write-Host "`nRecent server.log:"
		Get-Content $logPath -Tail 15
	} else {
		Write-Host "`nNo log file yet at $logPath"
	}
} finally {
	if ($PauseOnExit) {
		Write-Host ''
		Read-Host 'Press Enter to close this window' | Out-Null
	}
}
