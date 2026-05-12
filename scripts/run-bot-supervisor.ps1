$ErrorActionPreference = 'Stop'

$botDir = 'D:\botdiscord'
$botScript = 'D:\botdiscord\index.js'
$pidFile = 'D:\botdiscord\bot-supervisor.pid'
$logFile = 'D:\botdiscord\bot-supervisor.log'
$checkIntervalSeconds = 5

$nodeExe = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
if (-not $nodeExe) {
    $fallbackNode = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path -LiteralPath $fallbackNode) {
        $nodeExe = $fallbackNode
    }
}
if (-not $nodeExe) {
    throw 'Node.js nao encontrado. Instala Node.js e garante que "node" existe no PATH.'
}

function Get-TrackedPid {
    if (-not (Test-Path -LiteralPath $script:pidFile)) {
        return $null
    }

    try {
        $raw = Get-Content -LiteralPath $script:pidFile -Raw -ErrorAction Stop
        $trackedPidValue = [int]($raw.Trim())
        if ($trackedPidValue -gt 0) { return $trackedPidValue }
    } catch {
        return $null
    }

    return $null
}

function Write-SupervisorLog {
    param([string]$Message)

    $line = ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message)
    try {
        Add-Content -LiteralPath $script:logFile -Value $line -Encoding UTF8
    } catch {
        # Ignore logging failures.
    }
}

function IsTrackedBotAlive {
    $trackedPid = Get-TrackedPid
    if (-not $trackedPid) {
        return $false
    }

    try {
        $proc = Get-Process -Id $trackedPid -ErrorAction Stop
        return $proc.ProcessName -ieq 'node'
    } catch {
        return $false
    }
}

function Start-TrackedBot {
    $proc = Start-Process -FilePath $script:nodeExe -ArgumentList @($script:botScript) -WorkingDirectory $script:botDir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $script:botDir "bot.out.log") -RedirectStandardError (Join-Path $script:botDir "bot.err.log")
    Set-Content -LiteralPath $script:pidFile -Value $proc.Id -Encoding ASCII
    Write-SupervisorLog "Started node process PID=$($proc.Id)"
}

while ($true) {
    try {
        if (-not (IsTrackedBotAlive)) {
            Write-SupervisorLog 'Tracked bot not running; starting...'
            Start-TrackedBot
            Start-Sleep -Seconds 3
        }
    } catch {
        Write-SupervisorLog ("Supervisor error: " + ($_.Exception.Message))
        # Keep supervisor alive despite transient failures.
    }

    Start-Sleep -Seconds $checkIntervalSeconds
}
