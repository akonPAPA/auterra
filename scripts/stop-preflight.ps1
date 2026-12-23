param([switch]$IncludePostgres)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $root '.runtime-preflight\state-runtime.json'
if (-not (Test-Path $statePath)) { Write-Host 'No recorded preflight services to stop.'; exit 0 }
$loaded = Get-Content $statePath -Raw | ConvertFrom-Json
$state = @{}
$loaded.PSObject.Properties | ForEach-Object { $state[$_.Name] = [int]$_.Value }
$order = @('portal', 'brain', 'vision', 'n8n-worker', 'n8n-main', 'valkey', 'keycloak')
foreach ($name in $order) {
    if (-not $state.ContainsKey($name)) { continue }
    $procId = [int]$state[$name]
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p) {
        Write-Host "Stopping $name (pid $procId)..."
        if ($name -ieq 'keycloak' -or $name -like 'n8n-*') { & taskkill.exe /PID $procId /T /F 2>$null | Out-Null }
        else { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue }
    }
    $state.Remove($name)
}
$state | ConvertTo-Json | Set-Content -Path $statePath -Encoding utf8
if ($IncludePostgres) {
    Write-Host 'Stopping PostgreSQL via scripts/postgres.mjs...'
    & node (Join-Path $root 'scripts\postgres.mjs') stop
}
Write-Host 'Preflight services stopped. PostgreSQL left running unless -IncludePostgres was specified.'
