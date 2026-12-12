[CmdletBinding()]
param(
	[int]$Port = 80,
	[string]$LocalDomain = 'spcfaculty.local',
	[switch]$NoMdns,
	[switch]$AtStartup
)

$ErrorActionPreference = 'Stop'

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

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
	throw 'Node.js is not installed or not on PATH. Install Node.js LTS first.'
}

$ownNodePids = @(
	Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -like "*$repoRoot*scripts*server.mjs*" -or $_.CommandLine -like "*$repoRoot*build*index.js*" } |
		Select-Object -ExpandProperty ProcessId
)

$foreignListeners = @(
	Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
		Where-Object { $ownNodePids -notcontains $_.OwningProcess } |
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

if (-not (Test-Path (Join-Path $repoRoot 'config\srgb.ini'))) {
	Write-Warning 'config\srgb.ini was not found. Copy config\srgb.example.ini to config\srgb.ini before faculty sign in live.'
}

if (-not (Test-Path $buildEntry)) {
	Write-Host 'Production build not found. Building with pnpm...'
	Push-Location $repoRoot
	try {
		if (Get-Command pnpm -ErrorAction SilentlyContinue) {
			pnpm build
		} else {
			npm run build
		}
		if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
	} finally {
		Pop-Location
	}
}

if (-not (Test-Path $logsDir)) {
	New-Item -ItemType Directory -Path $logsDir | Out-Null
}

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
	[Security.Principal.WindowsBuiltInRole]::Administrator
)

$mdnsArg = if ($NoMdns) { 'off' } else { $LocalDomain }
$wscriptPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$action = New-ScheduledTaskAction -Execute $wscriptPath -Argument "//B //Nologo `"$vbsPath`" $Port $mdnsArg" -WorkingDirectory $repoRoot

if ($AtStartup -or $isAdmin) {
	$trigger = New-ScheduledTaskTrigger -AtStartup
	$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
	$triggerLabel = 'System startup (runs even before anyone logs in)'
} else {
	$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
	$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
	$triggerLabel = "User logon ($env:USERNAME)"
}

$settings = New-ScheduledTaskSettingsSet `
	-AllowStartIfOnBatteries `
	-DontStopIfGoingOnBatteries `
	-ExecutionTimeLimit ([TimeSpan]::Zero) `
	-RestartCount 3 `
	-RestartInterval (New-TimeSpan -Minutes 1) `
	-MultipleInstances IgnoreNew

Register-ScheduledTask `
	-TaskName $taskName `
	-Action $action `
	-Trigger $trigger `
	-Principal $principal `
	-Settings $settings `
	-Description 'Runs the St. Peter''s College Faculty SERMS Portal headlessly in the background.' `
	-Force | Out-Null

# Ensure any old standalone instance is stopped before starting fresh
foreach ($oldPid in $ownNodePids) {
	Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue
}

Start-ScheduledTask -TaskName $taskName

if ($isAdmin) {
	$existingRule = Get-NetFirewallRule -DisplayName $fwRuleName -ErrorAction SilentlyContinue
	if (-not $existingRule) {
		New-NetFirewallRule `
			-DisplayName $fwRuleName `
			-Direction Inbound `
			-Protocol TCP `
			-LocalPort $Port `
			-Action Allow `
			-Profile Private,Domain | Out-Null
		Write-Host "Added Windows Firewall inbound rule: $fwRuleName"
	}

	if (-not $NoMdns) {
		$existingMdnsRule = Get-NetFirewallRule -DisplayName $mdnsFwRuleName -ErrorAction SilentlyContinue
		if (-not $existingMdnsRule) {
			New-NetFirewallRule `
				-DisplayName $mdnsFwRuleName `
				-Direction Inbound `
				-Protocol UDP `
				-LocalPort 5353 `
				-Action Allow `
				-Profile Private,Domain | Out-Null
			Write-Host "Added Windows Firewall inbound rule: $mdnsFwRuleName"
		}
	}
} else {
	Write-Host ''
	Write-Host 'Note: Not running as Administrator, so the Windows Firewall rules were skipped.' -ForegroundColor Yellow
	Write-Host 'If colleagues on campus Wi-Fi cannot connect, run these once in an Administrator PowerShell:' -ForegroundColor Yellow
	Write-Host "  New-NetFirewallRule -DisplayName `"$fwRuleName`" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private,Domain" -ForegroundColor Cyan
	if (-not $NoMdns) {
		Write-Host "  New-NetFirewallRule -DisplayName `"$mdnsFwRuleName`" -Direction Inbound -Protocol UDP -LocalPort 5353 -Action Allow -Profile Private,Domain" -ForegroundColor Cyan
	}
}

$healthResponse = $null
for ($i = 0; $i -lt 20; $i++) {
	Start-Sleep -Milliseconds 500
	try {
		$resp = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 2
		if ($resp.ok) {
			$healthResponse = $resp
			break
		}
	} catch {
		# wait for Node server startup
	}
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
if ($healthResponse) {
	$dbState = if ($healthResponse.serverOnline) { 'Campus Server Online' } else { 'Campus Server Offline' }
	Write-Host "Portal is running headlessly on port $Port ($dbState)." -ForegroundColor Green
} else {
	Write-Warning "Task started, but /api/health did not respond within 10s. Check $logsDir\server.log."
}

if (-not $NoMdns) {
	Write-Host 'Share this campus local domain link with fellow faculty:'
	Write-Host "  http://$LocalDomain$portSuffix" -ForegroundColor Cyan
}

if ($lanIps) {
	Write-Host 'Campus LAN IP fallback URL(s):'
	foreach ($ip in $lanIps) {
		Write-Host "  http://$ip$portSuffix" -ForegroundColor Cyan
	}
} else {
	Write-Host "Local URL: http://localhost$portSuffix"
}
