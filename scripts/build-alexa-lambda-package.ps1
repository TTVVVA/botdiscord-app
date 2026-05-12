$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$alexaDir = Join-Path $repoRoot 'alexa'
$handlerPath = Join-Path $alexaDir 'lambda-handler.js'
$buildDir = Join-Path $alexaDir 'build'
$zipPath = Join-Path $buildDir 'lambda-handler.zip'

if (-not (Test-Path -LiteralPath $handlerPath)) {
    throw "Handler nao encontrado: $handlerPath"
}

New-Item -ItemType Directory -Path $buildDir -Force | Out-Null
if (Test-Path -LiteralPath $zipPath) {
    Remove-Item -LiteralPath $zipPath -Force
}

Compress-Archive -LiteralPath $handlerPath -DestinationPath $zipPath -CompressionLevel Optimal

Write-Output "ZIP criado: $zipPath"
Write-Output 'No AWS Lambda, usa Handler = lambda-handler.handler'
