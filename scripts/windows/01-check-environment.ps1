[CmdletBinding()]
param()
$ErrorActionPreference = 'Continue'

$os = Get-CimInstance Win32_OperatingSystem
$computer = Get-CimInstance Win32_ComputerSystem
$memoryGb = [math]::Round($computer.TotalPhysicalMemory / 1GB, 1)
$report = [ordered]@{
    OperatingSystem = $os.Caption
    Version = $os.Version
    Build = $os.BuildNumber
    Architecture = $os.OSArchitecture
    LogicalProcessors = $computer.NumberOfLogicalProcessors
    MemoryGB = $memoryGb
    Drives = @((Get-Volume | Where-Object DriveLetter | ForEach-Object {
        [pscustomobject]@{ Drive = $_.DriveLetter; SizeGB = [math]::Round($_.Size / 1GB, 1); FreeGB = [math]::Round($_.SizeRemaining / 1GB, 1) }
    }))
    IPv4 = @((Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
        $_.IPAddress -notlike '127.*' -and $_.PrefixOrigin -ne 'WellKnown'
    } | Select-Object InterfaceAlias,IPAddress,PrefixLength))
    Python = (& python --version 2>&1 | Out-String).Trim()
    Node = (& node --version 2>&1 | Out-String).Trim()
    DockerCli = (& docker --version 2>&1 | Out-String).Trim()
}

$wsl = (& wsl --version 2>&1 | Out-String).Trim()
$wslDistros = (& wsl --list --verbose 2>&1 | Out-String).Trim()
$report.WSL = $wsl
$report.WSLDistributions = $wslDistros

$docker = Start-Process -FilePath 'docker' -ArgumentList 'info' -NoNewWindow -PassThru -RedirectStandardOutput "$env:TEMP\audit360-docker-info.out" -RedirectStandardError "$env:TEMP\audit360-docker-info.err"
if (-not $docker.WaitForExit(8000)) {
    Stop-Process -Id $docker.Id -Force -ErrorAction SilentlyContinue
    $report.DockerEngine = 'Not responding within 8 seconds'
} elseif ($docker.ExitCode -eq 0) {
    $dockerInfo = (Get-Content "$env:TEMP\audit360-docker-info.out" -Raw).Trim()
    $report.DockerEngine = if ($dockerInfo) { ($dockerInfo -split "`r?`n" | Select-Object -First 2) -join ' ' } else { 'Running' }
} else {
    $report.DockerEngine = 'Not available: ' + (Get-Content "$env:TEMP\audit360-docker-info.err" -Raw).Trim()
}

$report | ConvertTo-Json -Depth 5
if ($memoryGb -lt 8) { Write-Warning 'Host memory is below Docker Desktop published 8 GB WSL2 minimum.' }
if ($os.Caption -match 'Home') { Write-Warning 'Docker Desktop current published WSL2 requirements do not list Windows Home; confirm support before production use.' }
