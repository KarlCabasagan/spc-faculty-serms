[CmdletBinding()]
param(
	[int]$Port = 80,
	[string]$LocalDomain = 'spcfaculty.local',
	[switch]$NoMdns,
	[switch]$AtStartup,
	[switch]$AutoSetup,
	[switch]$Rebuild,
	[switch]$PauseOnExit
)

$ErrorActionPreference = 'Stop'
$exitCode = 0

function Refresh-SessionPath {
	$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
	$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
	$parts = @()
	if (Test-Path 'C:\Program Files\nodejs') { $parts += 'C:\Program Files\nodejs' }
	$npmGlobal = Join-Path $env:APPDATA 'npm'
	if (Test-Path $npmGlobal) { $parts += $npmGlobal }
	if ($machinePath) { $parts += $machinePath }
	if ($userPath) { $parts += $userPath }
	$env:Path = ($parts | Where-Object { $_ } | Select-Object -Unique) -join ';'
}

function Get-NodeMajorVersion {
	$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
	if (-not $nodeCmd) { return 0 }
	try {
		$ver = (& $nodeCmd.Source -p "process.versions.node.split('.')[0]" 2>$null)
		return [int]$ver
	} catch {
		return 0
	}
}

function Stop-OwnPortalProcesses {
	param(
		[string]$TaskName,
		[string]$RepoRoot
	)

	$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
	if ($task) {
		Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
		Start-Sleep -Milliseconds 400
	}

	Get-CimInstance Win32_Process -Filter "Name = 'wscript.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like '*run-server.vbs*' -and $_.CommandLine -like "*$RepoRoot*" } |
		ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

	Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like "*$RepoRoot*supervisor.mjs*" } |
		ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

	Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like "*$RepoRoot*server.mjs*" -or $_.CommandLine -like "*$RepoRoot*build*index.js*" } |
		ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

	Start-Sleep -Milliseconds 600
}

try {
	$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
	$vbsPath = Join-Path $PSScriptRoot 'run-server.vbs'
	$buildEntry = Join-Path $repoRoot 'build\handler.js'
	$logsDir = Join-Path $repoRoot 'logs'
	$taskName = 'FacultySERMSPortal'
	$fwRuleName = "Faculty SERMS Portal (TCP $Port)"
	$mdnsFwRuleName = 'Faculty SERMS Portal (mDNS UDP 5353)'

	if (-not $NoMdns) {
		$LocalDomain = $LocalDomain.Trim().TrimEnd('.').ToLowerInvariant()
		if (-not $LocalDomain) {
			$LocalDomain = 'spcfaculty.local'
		} elseif (-not $LocalDomain.EndsWith('.local')) {
			$LocalDomain = "$LocalDomain.local"
		}
		if ($LocalDomain -notmatch '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$') {
			throw "Invalid LocalDomain '$LocalDomain'. Use letters, digits, hyphens, and '.local' (e.g. spcfaculty.local)."
		}
	}

	Refresh-SessionPath

	$nodeMajor = Get-NodeMajorVersion
	if ($nodeMajor -lt 20) {
		if ($AutoSetup -and (Get-Command winget -ErrorAction SilentlyContinue)) {
			Write-Host 'Node.js 20+ not found. Installing Node.js LTS via winget...' -ForegroundColor Cyan
			winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements --silent
			Refresh-SessionPath
			$nodeMajor = Get-NodeMajorVersion
		}
		if ($nodeMajor -lt 20) {
			throw 'Node.js 20+ (LTS) is required but could not be found or auto-installed. Install Node.js LTS from https://nodejs.org and run Setup-AutoStart.bat again.'
		}
	}

	$nodeExe = (Get-Command node).Source

	if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
		Write-Host 'pnpm not found. Setting up pnpm...' -ForegroundColor Cyan
		if (Get-Command corepack -ErrorAction SilentlyContinue) {
			try {
				corepack enable | Out-Null
			} catch {
				# fall back to npm install -g pnpm
			}
		}
		Refresh-SessionPath
		if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
			npm install -g pnpm
			if ($LASTEXITCODE -ne 0) { throw 'Failed to install pnpm.' }
			Refresh-SessionPath
		}
	}

	$iniPath = Join-Path $repoRoot 'config\srgb.ini'
	$iniExamplePath = Join-Path $repoRoot 'config\srgb.example.ini'
	if (-not (Test-Path $iniPath)) {
		if (Test-Path $iniExamplePath) {
			Copy-Item $iniExamplePath $iniPath
			Write-Host "Created config\srgb.ini from config\srgb.example.ini." -ForegroundColor Green
		} else {
			Write-Warning 'config\srgb.ini was not found. Configure database settings before faculty sign in live.'
		}
	}

	$nodeModulesPath = Join-Path $repoRoot 'node_modules'
	if ($AutoSetup -or -not (Test-Path $nodeModulesPath)) {
		Write-Host 'Installing project dependencies...' -ForegroundColor Cyan
		Push-Location $repoRoot
		try {
			pnpm install --frozen-lockfile
			if ($LASTEXITCODE -ne 0) {
				Write-Warning 'Frozen lockfile install failed; retrying standard pnpm install...'
				pnpm install
				if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed.' }
			}
		} finally {
			Pop-Location
		}
	}

	if ($AutoSetup -or $Rebuild -or -not (Test-Path $buildEntry)) {
		Write-Host 'Building production portal...' -ForegroundColor Cyan
		Push-Location $repoRoot
		try {
			pnpm build
			if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
		} finally {
			Pop-Location
		}
	}

	if (-not (Test-Path $logsDir)) {
		New-Item -ItemType Directory -Path $logsDir | Out-Null
	}

	Stop-OwnPortalProcesses -TaskName $taskName -RepoRoot $repoRoot

	$foreignListeners = @(
		Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
			Select-Object -ExpandProperty OwningProcess -Unique
	)

	if ($foreignListeners.Count -gt 0) {
		$blockerSummary = ($foreignListeners | ForEach-Object {
			$procId = $_
			$proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
			$hint = if ($procId -eq 4) { ' (System / IIS / HTTP.sys / SQL Reporting Services)' } else { '' }
			if ($proc) { "$($proc.ProcessName) [PID $procId]$hint" } else { "PID $procId$hint" }
		}) -join ', '
		Write-Warning "Port $Port is already in use by: $blockerSummary"
		Write-Host "Free port $Port or run with a fallback port: .\scripts\install-autostart.ps1 -Port 3000" -ForegroundColor Yellow
		throw "Port $Port is unavailable because another process is listening on it."
	}

	$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
		[Security.Principal.WindowsBuiltInRole]::Administrator
	)

	$mdnsArg = if ($NoMdns) { 'off' } else { $LocalDomain }
	$wscriptPath = Join-Path $env:WINDIR 'System32\wscript.exe'
	$action = New-ScheduledTaskAction `
		-Execute $wscriptPath `
		-Argument "//B //Nologo `"$vbsPath`" $Port $mdnsArg `"$nodeExe`"" `
		-WorkingDirectory $repoRoot

	if ($AtStartup -or $isAdmin) {
		$trigger = New-ScheduledTaskTrigger -AtStartup
		$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
		$triggerLabel = 'System startup (runs forever, even before anyone logs in)'
	} else {
		$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
		$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
		$triggerLabel = "User logon ($env:USERNAME)"
	}

	$settings = New-ScheduledTaskSettingsSet `
		-AllowStartIfOnBatteries `
		-DontStopIfGoingOnBatteries `
		-ExecutionTimeLimit ([TimeSpan]::Zero) `
		-RestartCount 5 `
		-RestartInterval (New-TimeSpan -Minutes 1) `
		-MultipleInstances IgnoreNew `
		-StartWhenAvailable

	Register-ScheduledTask `
		-TaskName $taskName `
		-Action $action `
		-Trigger $trigger `
		-Principal $principal `
		-Settings $settings `
		-Description 'Runs the St. Peter''s College Faculty SERMS Portal headlessly with automatic multi-PC failover.' `
		-Force | Out-Null

	if ($isAdmin) {
		Get-NetFirewallRule -DisplayName $fwRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
		New-NetFirewallRule `
			-DisplayName $fwRuleName `
			-Direction Inbound `
			-Protocol TCP `
			-LocalPort $Port `
			-Action Allow `
			-Profile Any | Out-Null
		Write-Host "Configured Windows Firewall rule (All profiles): $fwRuleName"

		if (-not $NoMdns) {
			Get-NetFirewallRule -DisplayName $mdnsFwRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
			New-NetFirewallRule `
				-DisplayName $mdnsFwRuleName `
				-Direction Inbound `
				-Protocol UDP `
				-LocalPort 5353 `
				-Action Allow `
				-Profile Any | Out-Null
			Write-Host "Configured Windows Firewall rule (All profiles): $mdnsFwRuleName"
		}
	} else {
		Write-Host ''
		Write-Host 'Note: Not running as Administrator, so Windows Firewall rules were skipped.' -ForegroundColor Yellow
		Write-Host 'Run Setup-AutoStart.bat (or an Administrator PowerShell) for full boot auto-start and firewall access.' -ForegroundColor Yellow
	}

	Start-ScheduledTask -TaskName $taskName

	$haStatus = $null
	$healthResponse = $null
	for ($i = 0; $i -lt 30; $i++) {
		Start-Sleep -Milliseconds 500
		try {
			$ha = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/_ha/status" -TimeoutSec 2
			if ($ha -is [string]) { $ha = $ha | ConvertFrom-Json }
			if ($ha.ok) {
				$haStatus = $ha
				if ($ha.role -ne 'probing') {
					break
				}
			}
		} catch {
			# wait for server startup
		}
	}

	try {
		$healthResponse = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5
		if ($healthResponse -is [string]) { $healthResponse = $healthResponse | ConvertFrom-Json }
	} catch {
		# handled below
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

	Write-Host ''
	Write-Host "Scheduled Task '$taskName' installed ($triggerLabel)." -ForegroundColor Green

	if ($haStatus) {
		switch ($haStatus.role) {
			'active' {
				Write-Host "Failover Role  : ACTIVE HOST (currently serving http://$LocalDomain$portSuffix)" -ForegroundColor Green
			}
			'standby' {
				$peerLabel = if ($haStatus.activePeer) { "$($haStatus.activePeer.pcName) ($($haStatus.activePeer.ip))" } else { 'another PC' }
				Write-Host "Failover Role  : STANDBY HOST (auto-promotes if $peerLabel shuts down)" -ForegroundColor Cyan
			}
			'probing' {
				Write-Host 'Failover Role  : PROBING (discovering peers on campus LAN...)' -ForegroundColor Yellow
			}
			default {
				Write-Host "Failover Role  : $($haStatus.role)" -ForegroundColor Yellow
			}
		}
	}

	if ($healthResponse) {
		$dbState = if ($healthResponse.serverOnline) { 'Campus Server Online' } else { 'Campus Server Offline' }
		Write-Host "Portal Health  : Running headlessly on port $Port ($dbState)" -ForegroundColor Green
	} else {
		Write-Warning "Task started, but /api/health did not respond within 15s. Check $logsDir\server.log."
	}

	if (-not $NoMdns) {
		Write-Host 'Faculty URL    :'
		Write-Host "  http://$LocalDomain$portSuffix" -ForegroundColor Cyan
	}

	if ($lanIps) {
		Write-Host 'Direct LAN IP(s):'
		foreach ($ip in $lanIps) {
			Write-Host "  http://$ip$portSuffix" -ForegroundColor Cyan
		}
	} else {
		Write-Host "Local URL: http://localhost$portSuffix"
	}
} catch {
	Write-Host "`nSetup failed: $($_.Exception.Message)" -ForegroundColor Red
	$exitCode = 1
} finally {
	if ($PauseOnExit) {
		Write-Host ''
		Read-Host 'Press Enter to close this window' | Out-Null
	}
}

exit $exitCode
