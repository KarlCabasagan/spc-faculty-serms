[CmdletBinding()]
param(
	[switch]$PauseOnExit
)

$ErrorActionPreference = 'Stop'
$exitCode = 0

try {
	$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
	$taskName = 'FacultySERMSPortal'
	$port = 80
	$localDomain = 'spcfaculty.local'
	$noMdns = $false

	$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
	if ($task) {
		$taskArgs = $task.Actions[0].Arguments
		if ($taskArgs -match 'run-server\.vbs["'']?\s+(\d+)(?:\s+(\S+))?') {
			$port = [int]$Matches[1]
			if ($Matches[2]) {
				if ($Matches[2] -in @('off', 'none')) {
					$noMdns = $true
				} else {
					$localDomain = $Matches[2]
				}
			}
		}
	}

	if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
		throw 'Git is not installed or not on PATH. Install Git for Windows first.'
	}

	Write-Host 'Pulling latest updates from origin/main...' -ForegroundColor Cyan
	$safeRepo = $repoRoot -replace '\\', '/'
	Push-Location $repoRoot
	try {
		git -c "safe.directory=$safeRepo" pull --ff-only origin main
		if ($LASTEXITCODE -ne 0) {
			throw 'git pull --ff-only origin main failed. If you modified tracked files locally, stash or commit them first.'
		}
	} finally {
		Pop-Location
	}

	$installScript = Join-Path $PSScriptRoot 'install-autostart.ps1'
	$installParams = @{
		Port        = $port
		LocalDomain = $localDomain
		AutoSetup   = $true
		Rebuild     = $true
	}
	if ($noMdns) {
		$installParams.NoMdns = $true
	}

	& $installScript @installParams
	if ($LASTEXITCODE -ne 0) {
		throw 'install-autostart.ps1 reported an error during update.'
	}
} catch {
	Write-Host "`nUpdate failed: $($_.Exception.Message)" -ForegroundColor Red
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
