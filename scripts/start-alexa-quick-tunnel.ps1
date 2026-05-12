param(
    [string]$BaseUrl = 'http://127.0.0.1:8787',
    [string]$CloudflaredPath = 'C:\Program Files (x86)\cloudflared\cloudflared.exe',
    [string]$LogPath = 'D:\botdiscord\cloudflared.log',
    [string]$InfoPath = 'D:\botdiscord\alexa\build\quick-tunnel.json',
    [int]$StartupTimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $CloudflaredPath)) {
    throw "cloudflared nao encontrado: $CloudflaredPath"
}

$infoDir = Split-Path -Parent $InfoPath
if ($infoDir -and -not (Test-Path -LiteralPath $infoDir)) {
    New-Item -ItemType Directory -Path $infoDir -Force | Out-Null
}

if (Test-Path -LiteralPath $LogPath) {
    Remove-Item -LiteralPath $LogPath -Force
}

$proc = Start-Process `
    -FilePath $CloudflaredPath `
    -ArgumentList @('tunnel', '--url', $BaseUrl, '--logfile', $LogPath) `
    -PassThru `
    -WindowStyle Hidden

$deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
$url = $null

while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 1

    try {
        $running = Get-Process -Id $proc.Id -ErrorAction Stop
    } catch {
        break
    }

    if (-not (Test-Path -LiteralPath $LogPath)) {
        continue
    }

    $content = Get-Content -LiteralPath $LogPath -Raw -ErrorAction SilentlyContinue
    if (-not $content) {
        continue
    }

    $match = [regex]::Match($content, 'https://[a-z0-9.-]+\.trycloudflare\.com', 'IgnoreCase')
    if ($match.Success) {
        $url = $match.Value
        break
    }
}

if (-not $url) {
    try {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    } catch {}
    throw "Nao consegui obter o URL do Quick Tunnel. Verifica $LogPath"
}

$info = [pscustomobject]@{
    url = $url
    pid = $proc.Id
    startedAt = (Get-Date).ToString('o')
    baseUrl = $BaseUrl
    logPath = $LogPath
}

$info | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $InfoPath -Encoding UTF8
Set-Content -LiteralPath (Join-Path $infoDir 'quick-tunnel-url.txt') -Value $url -Encoding ASCII

Write-Output "Quick tunnel ativo: $url"
Write-Output "PID: $($proc.Id)"
Write-Output "Info: $InfoPath"
