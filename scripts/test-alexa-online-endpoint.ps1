param(
    [Parameter(Mandatory = $true)]
    [string]$Endpoint,

    [Parameter(Mandatory = $true)]
    [string]$Token,

    [string]$Command = 'entrar'
)

$ErrorActionPreference = 'Stop'

$body = @{
    command = $Command
    payload = @{
        source = 'alexa'
    }
} | ConvertTo-Json -Depth 6 -Compress

Write-Output "A testar: $Endpoint"

$response = Invoke-WebRequest `
    -UseBasicParsing `
    -Method POST `
    -Uri $Endpoint `
    -TimeoutSec 10 `
    -Headers @{
        Authorization = "Bearer $Token"
        'Content-Type' = 'application/json'
    } `
    -Body $body

Write-Output "Status: $($response.StatusCode)"
Write-Output "Body: $($response.Content)"
