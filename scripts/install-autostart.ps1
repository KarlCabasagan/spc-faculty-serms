[CmdletBinding()]
param(
	[int]$Port = 3000,
	[switch]$AtStartup
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$vbsPath = Join-Path $PSScriptRoot 'run-server.vbs'
$buildEntry = Join-Path $repoRoot 'build\handler.js'
$logsDir = Join-Path $repoRoot 'logs'
$taskName = 'FacultySERMSPortal'
$fwRuleName = "Faculty SERMS Portal (TCP $Port)"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
	throw 'Node.js is not installed or not on PATH. Install Node.js LTS first.'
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

$wscriptPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$action = New-ScheduledTaskAction -Execute $wscriptPath -Argument "//B //Nologo `"$vbsPath`" $Port" -WorkingDirectory $repoRoot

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
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
	Where-Object { $_.CommandLine -like "*$repoRoot*scripts*server.mjs*" -or $_.CommandLine -like "*$repoRoot*build*index.js*" } |
	ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

[Environment]::SetEnvironmentVariable('PORT', "$Port", 'Process')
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
} else {
	Write-Host ''
	Write-Host 'Note: Not running as Administrator, so the Windows Firewall rule was skipped.' -ForegroundColor Yellow
	Write-Host 'If colleagues on campus Wi-Fi cannot connect, run this once in an Administrator PowerShell:' -ForegroundColor Yellow
	Write-Host "  New-NetFirewallRule -DisplayName `"$fwRuleName`" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private,Domain" -ForegroundColor Cyan
}

$healthy = $false
for ($i = 0; $i -lt 20; $i++) {
	Start-Sleep -Milliseconds 500
	try {
		$resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 2
		if ($resp.StatusCode -eq 200) {
			$healthy = $true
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

Write-Host ''
Write-Host "Scheduled Task '$taskName' installed ($triggerLabel)." -ForegroundColor Green
if ($healthy) {
	Write-Host "Server is running headlessly and healthy on port $Port." -ForegroundColor Green
} else {
	Write-Warning "Task started, but /api/health did not respond within 10s. Check $logsDir\server.log."
}

if ($lanIps) {
	Write-Host 'Share this campus LAN link with fellow faculty:'
	foreach ($ip in $lanIps) {
		Write-Host "  http://$ip`:$Port" -ForegroundColor Cyan
	}
} else {
	Write-Host "Local URL: http://localhost`:$Port"
}
