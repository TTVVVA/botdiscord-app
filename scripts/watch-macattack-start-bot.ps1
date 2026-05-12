$ErrorActionPreference = 'Stop'

$botDir = 'D:\botdiscord'
$botScript = 'D:\botdiscord\index.js'
$botSupervisorScript = 'D:\botdiscord\scripts\run-bot-supervisor.ps1'
$macAttackPyw = 'F:\MacAttack-main\MacAttack-main\MacAttack.pyw'
$checkIntervalSeconds = 3

$nodeExe = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
if (-not $nodeExe) {
    $fallbackNode = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path $fallbackNode) {
        $nodeExe = $fallbackNode
    }
}
if (-not $nodeExe) {
    throw 'Node.js nao encontrado. Instale o Node.js e garanta que "node" esta disponivel no PATH do utilizador.'
}

$botDirLower = $botDir.ToLowerInvariant()
$botScriptLower = $botScript.ToLowerInvariant()
$botSupervisorScriptLower = $botSupervisorScript.ToLowerInvariant()
$macAttackPywLower = $macAttackPyw.ToLowerInvariant()
$macAttackPywFileLower = [System.IO.Path]::GetFileName($macAttackPywLower)

function Test-MacAttackRunning {
    $processes = Get-CimInstance Win32_Process -Filter "Name='MacAttack.exe' OR Name='python.exe' OR Name='pythonw.exe' OR Name='pyw.exe'" -ErrorAction SilentlyContinue
    foreach ($process in $processes) {
        if ($process.Name -ieq 'MacAttack.exe') {
            return $true
        }

        $cmd = [string]$process.CommandLine
        if (-not [string]::IsNullOrWhiteSpace($cmd)) {
            $cmdLower = $cmd.ToLowerInvariant()
            if ($cmdLower.Contains($script:macAttackPywLower) -or $cmdLower.Contains($script:macAttackPywFileLower)) {
                return $true
            }
        }
    }

    return $false
}

function Test-BotRunning {
    $processes = Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='powershell.exe'" -ErrorAction SilentlyContinue
    foreach ($process in $processes) {
        $cmd = [string]$process.CommandLine
        if ([string]::IsNullOrWhiteSpace($cmd)) {
            continue
        }

        $cmdLower = $cmd.ToLowerInvariant()
        $cmdNormalized = $cmdLower.Replace('"', '')
        if ($cmdLower.Contains($script:botSupervisorScriptLower)) {
            return $true
        }

        if ($cmdLower.Contains($script:botScriptLower)) {
            return $true
        }

        if ($cmdNormalized -match '\bnode(\.exe)?\s+index\.js\b' -or ($cmdNormalized -match '\bindex\.js\b' -and $cmdLower.Contains($script:botDirLower))) {
            return $true
        }
    }

    return $false
}

function Start-Bot {
    Start-Process -FilePath 'powershell.exe' -ArgumentList @(
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        $script:botSupervisorScript
    ) -WorkingDirectory $script:botDir -WindowStyle Hidden | Out-Null
}

while ($true) {
    try {
        if ((Test-MacAttackRunning) -and -not (Test-BotRunning)) {
            Start-Bot
        }
    }
    catch {
        # Ignore transient process-query errors and keep watching.
    }

    Start-Sleep -Seconds $checkIntervalSeconds
}
