param([switch]$NoAutomation, [switch]$EnableInference)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$pidDir = Join-Path $root '.runtime-preflight'
New-Item -ItemType Directory -Path $pidDir -Force | Out-Null
$statePath = Join-Path $pidDir 'state-runtime.json'
$state = @{}
if (Test-Path $statePath) {
    try {
        $loaded = Get-Content $statePath -Raw | ConvertFrom-Json
        $loaded.PSObject.Properties | ForEach-Object { $state[$_.Name] = [int]$_.Value }
    } catch { $state = @{} }
}
function Save-State { $state | ConvertTo-Json | Set-Content -Path $statePath -Encoding utf8 }
function Get-Owner([int]$port) {
    $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return [int]$c.OwningProcess }
    return $null
}
function Test-Port([int]$port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync('127.0.0.1', $port)
        if ($task.Wait(700)) { return $client.Connected }
    } catch { } finally { $client.Close() }
    return $false
}
function Wait-Port([int]$port, [int]$timeoutSec = 60, [int]$a = 1, [int]$b = 1) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (Get-Owner $port) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}
function Wait-Http([string]$url, [int]$timeoutSec = 60) {
    $deadline = (Get-Date).AddSeconds($timeoutSec)
    while ((Get-Date) -lt $deadline) {
        try { $r = Invoke-WebRequest -Uri $url -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop; if ($r.StatusCode -eq 200) { return $true } } catch { }
        Start-Sleep -Milliseconds 700
    }
    return $false
}
function Load-Env([string]$file) {
    if (-not (Test-Path $file)) { return }
    Get-Content $file -Encoding utf8 | ForEach-Object {
        if ($_ -match '^([A-Z0-9_]+)=(.*)$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process') }
    }
}
function Register-Running([string]$name, [int]$port) {
    $owner = Get-Owner $port
    $state[$name] = $owner
    Save-State
    Write-Host "  $name already running on 127.0.0.1:$port (pid $owner)"
}
function Start-PythonService([string]$name, [string]$module, [string]$workdir, [int]$port, [string]$envFile) {
    if (Get-Owner $port) { Register-Running $name $port; return }
    if ($envFile) { Load-Env $envFile }
    if ($name -eq 'brain' -and (Test-Path (Join-Path $root 'data\n8n-integration.env'))) { Load-Env (Join-Path $root 'data\n8n-integration.env') }
    if ($EnableInference) {
        if (Test-Path (Join-Path $root 'data\inference.env')) { Load-Env (Join-Path $root 'data\inference.env') }
        $env:AUTERRA_BRAIN_INFERENCE_ENABLED = 'true'
    } else {
        $env:AUTERRA_BRAIN_INFERENCE_ENABLED = 'false'
        Remove-Item Env:AUTERRA_BRAIN_LOCAL_INFERENCE_URL, Env:AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL, Env:AUTERRA_BRAIN_LOCAL_INFERENCE_API_KEY -ErrorAction SilentlyContinue
    }
    $proc = Start-Process -FilePath 'python' -ArgumentList '-m', $module -WorkingDirectory $workdir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir "$name.log") -RedirectStandardError (Join-Path $pidDir "$name.err.log")
    if (-not (Wait-Port $port 40)) {
        if ($proc.HasExited) { throw "Service $name exited early (code $($proc.ExitCode)). See data\preflight\$name.err.log" }
        throw "Service $name did not listen on 127.0.0.1:$port in time. See data\preflight\$name.err.log"
    }
    $owner = Get-Owner $port
    $state[$name] = $owner
    Save-State
    Write-Host "  started $name on 127.0.0.1:$port (pid $owner, inference disabled)"
}
function Start-NodeService([string]$name, [string]$script, [string[]]$argsList, [string]$workdir, [int]$waitPort, [int]$timeoutSec) {
    if (Get-Owner $waitPort) { Register-Running $name $waitPort; return }
    $proc = Start-Process -FilePath 'node.exe' -ArgumentList (@($script) + $argsList) -WorkingDirectory $workdir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir "$name.log") -RedirectStandardError (Join-Path $pidDir "$name.err.log")
    if ($waitPort -gt 0 -and -not (Wait-Port $waitPort $timeoutSec)) {
        if ($proc.HasExited) { throw "Service $name exited early (code $($proc.ExitCode)). See data\preflight\$name.err.log" }
        throw "Service $name did not open 127.0.0.1:$waitPort. See data\preflight\$name.err.log"
    }
    $owner = if ($waitPort -gt 0) { Get-Owner $waitPort } else { $proc.Id }
    $state[$name] = $owner
    Save-State
    Write-Host "  started $name (pid $owner)"
}

Write-Host 'AUTERRA local preflight — loopback only, AI inference forced OFF'
if (-not (Test-Port 55432)) {
    Write-Host '  PostgreSQL is not running; starting local cluster...'
    $pg = Start-Process -FilePath 'node.exe' -ArgumentList 'scripts/postgres.mjs', 'start' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir 'postgres.log') -RedirectStandardError (Join-Path $pidDir 'postgres.err.log')
    $pgDeadline = (Get-Date).AddSeconds(60); $pgReady = $false
    while ((Get-Date) -lt $pgDeadline) { if (Test-Port 55432) { $pgReady = $true; break }; Start-Sleep -Milliseconds 500 }
    if (-not $pgReady) { throw 'PostgreSQL did not start; see .runtime-preflight\postgres.log' }
    Write-Host '  PostgreSQL ready on 127.0.0.1:55432'
}
if (-not (Get-Owner 8080)) {
    $kcEntry = Join-Path $root 'data\keycloak-dist\bin\kc.bat'
    if (-not (Test-Path $kcEntry)) { throw 'Keycloak native distribution is missing (data\keycloak-dist). Run the documented download/bootstrap first.' }
    $cfg = Get-Content (Join-Path $root 'data\local-config.json') -Raw | ConvertFrom-Json
    $env:KC_BOOTSTRAP_ADMIN_USERNAME = $cfg.keycloakAdmin
    $env:KC_BOOTSTRAP_ADMIN_PASSWORD = $cfg.keycloakAdminPassword
    $env:KC_DB = 'dev-file'; $env:KC_HEALTH_ENABLED = 'true'; $env:KC_LOG_LEVEL = 'INFO'
    $kcProc = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'bin\kc.bat start-dev --import-realm --http-port=8080 --http-host=127.0.0.1 --hostname=http://127.0.0.1:8080' -WorkingDirectory (Join-Path $root 'data\keycloak-dist') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir 'keycloak.log') -RedirectStandardError (Join-Path $pidDir 'keycloak.err.log')
    if (-not (Wait-Port 8080 150)) { throw 'Keycloak did not become ready; see data\preflight\keycloak.log' }
    $state['keycloak'] = Get-Owner 8080
    Save-State
    Write-Host '  started Keycloak corporate identity provider on 127.0.0.1:8080'
} else { Register-Running 'keycloak' 8080 }
if (-not (Test-Path (Join-Path $root 'data\portal.env'))) {
    & node (Join-Path $root 'scripts\keycloak-corporate-import.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'Corporate realm import failed' }
}

if (-not (Test-Path (Join-Path $root 'data\vision.env'))) {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    $token = [Convert]::ToBase64String($bytes) -replace '\+', 'A' -replace '/', 'B' -replace '=', ''
    @("AUTERRA_VISION_TOKEN=$token", 'AUTERRA_VISION_DB=' + (Join-Path $root 'data\vision\vision.sqlite3'), 'AUTERRA_VISION_ALLOWED_CAMERAS=gate,yard', 'AUTERRA_VISION_FRIGATE_URL=http://127.0.0.1:5000', 'AUTERRA_VISION_HOST=127.0.0.1', 'AUTERRA_VISION_PORT=8110') | Set-Content (Join-Path $root 'data\vision.env') -Encoding utf8
}

# Brain / Portal / Vision
Start-PythonService 'brain' 'auterra_brain' (Join-Path $root 'apps\brain') 8090 (Join-Path $root 'data\portal.env')
Start-PythonService 'vision' 'auterra_vision' (Join-Path $root 'apps\vision-gateway') 8110 (Join-Path $root 'data\vision.env')
if (-not (Get-Owner 3100)) {
    Load-Env (Join-Path $root 'data\portal.env')
    Load-Env (Join-Path $root 'data\vision.env')
    if ($EnableInference) {
        if (Test-Path (Join-Path $root 'data\inference.env')) { Load-Env (Join-Path $root 'data\inference.env') }
        $env:AUTERRA_BRAIN_INFERENCE_ENABLED = 'true'
    } else {
        $env:AUTERRA_BRAIN_INFERENCE_ENABLED = 'false'
        Remove-Item Env:AUTERRA_BRAIN_LOCAL_INFERENCE_URL, Env:AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL, Env:AUTERRA_BRAIN_LOCAL_INFERENCE_API_KEY -ErrorAction SilentlyContinue
    }
    if (-not $env:AUTERRA_VISION_URL) { $env:AUTERRA_VISION_URL = 'http://127.0.0.1:8110' }
    if (-not $env:AUTERRA_N8N_DATABASE_URL) {
        $cfg = Get-Content (Join-Path $root 'data\local-config.json') -Raw | ConvertFrom-Json
        $enc = [uri]::EscapeDataString($cfg.password)
        $env:AUTERRA_N8N_DATABASE_URL = "postgresql://auterra:$enc@127.0.0.1:55432/auterra_n8n_queue_test"
    }
    $portalProc = Start-Process -FilePath 'python' -ArgumentList '-m', 'auterra_portal' -WorkingDirectory (Join-Path $root 'apps\corporate-portal') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir 'portal.log') -RedirectStandardError (Join-Path $pidDir 'portal.err.log')
    if (-not (Wait-Port 3100 40)) { throw 'Portal did not start; see data\preflight\portal.err.log' }
    $state['portal'] = Get-Owner 3100; Save-State
    Write-Host "  started portal on 127.0.0.1:3100 (pid $($state['portal']))"
} else { Register-Running 'portal' 3100 }

if (-not $NoAutomation) {
    $valkeyExe = Join-Path $root 'data\valkey-lab\valkey\bin\valkey-server.exe'
    $n8nEntry = Join-Path $root '.work\n8n-native\node_modules\n8n\bin\n8n'
    $n8nDir = Join-Path $root '.work\n8n-native'
    if ((Test-Path $valkeyExe) -and (Test-Path $n8nEntry)) {
        if (-not (Get-Owner 56379)) {
            $vdata = Join-Path $root 'data\valkey-lab\data'; New-Item -ItemType Directory -Path $vdata -Force | Out-Null
            $vproc = Start-Process -FilePath $valkeyExe -ArgumentList '--port', '56379', '--bind', '127.0.0.1', '--protected-mode', 'no', '--save', '60', '1', '--appendonly', 'no', '--dir', $vdata -WorkingDirectory (Split-Path $valkeyExe) -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir 'valkey.log') -RedirectStandardError (Join-Path $pidDir 'valkey.err.log')
            if (-not (Wait-Port 56379 20)) { throw 'Valkey did not start; see data\preflight\valkey.log' }
            $state['valkey'] = Get-Owner 56379; Save-State
            Write-Host "  started Valkey on 127.0.0.1:56379 (pid $($state['valkey']))"
        } else { Register-Running 'valkey' 56379 }
        $cfg = Get-Content (Join-Path $root 'data\local-config.json') -Raw | ConvertFrom-Json
        $keyFile = Join-Path $pidDir 'n8n-encryption.key'
        $mainHome = Join-Path $root 'data\n8n-queue-home'; $workerHome = Join-Path $root 'data\n8n-queue-home-worker'
        if (-not (Test-Path $keyFile)) {
            $existingKey = $null
            foreach ($h in @($mainHome, $workerHome)) {
                $cp = Join-Path $h '.n8n\config'
                if (Test-Path $cp) { try { $ck = (Get-Content $cp -Raw | ConvertFrom-Json).encryptionKey; if ($ck) { $existingKey = $ck; break } } catch { } }
            }
            if ($existingKey) { Set-Content -Path $keyFile -Value $existingKey -Encoding ascii -NoNewline }
            else { ([Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')) | Set-Content -Path $keyFile -Encoding ascii -NoNewline }
        }
        $encKey = (Get-Content $keyFile -Raw).Trim()
        $env:DB_TYPE = 'postgresdb'; $env:DB_POSTGRESDB_HOST = '127.0.0.1'; $env:DB_POSTGRESDB_PORT = '55432'; $env:DB_POSTGRESDB_DATABASE = 'auterra_n8n_queue_test'; $env:DB_POSTGRESDB_USER = 'auterra'; $env:DB_POSTGRESDB_PASSWORD = $cfg.password
        $env:N8N_ENCRYPTION_KEY = $encKey; $env:N8N_DIAGNOSTICS_ENABLED = 'false'; $env:N8N_VERSION_NOTIFICATIONS_ENABLED = 'false'; $env:N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS = 'false'; $env:EXECUTIONS_MODE = 'queue'; $env:QUEUE_BULL_REDIS_HOST = '127.0.0.1'; $env:QUEUE_BULL_REDIS_PORT = '56379'; $env:N8N_HOST = '127.0.0.1'; $env:N8N_PORT = '5678'; $env:N8N_LISTEN_ADDRESS = '127.0.0.1'; $env:N8N_PUBLIC_API_DISABLED = 'false'; $env:N8N_PUBLIC_API_SWAGGERUI_DISABLED = 'true'; $env:N8N_DIAGNOSTICS_ENABLED = 'false'
        New-Item -ItemType Directory -Path $mainHome -Force | Out-Null
        $env:N8N_USER_FOLDER = $mainHome; $env:N8N_RUNNERS_BROKER_PORT = '5679'; $env:N8N_RUNNERS_BROKER_LISTEN_ADDRESS = '127.0.0.1'; Remove-Item Env:N8N_PREVIEW_MODE -ErrorAction SilentlyContinue; $env:N8N_PATH = '/studio/'; $env:N8N_EDITOR_BASE_URL = 'http://127.0.0.1:3100/studio/'; $env:WEBHOOK_URL = 'http://127.0.0.1:5678/studio/'; $env:N8N_PUSH_BACKEND = 'sse'
        Start-NodeService 'n8n-main' $n8nEntry @('start') $n8nDir 5678 120
        if (-not (Get-Owner 5678)) { throw 'n8n main is not ready; owner setup skipped' }
        if (-not (Wait-Http 'http://127.0.0.1:5678/rest/settings' 90)) { throw 'n8n main REST API did not become ready; see data\preflight\n8n-main.log' }
        & python (Join-Path $root 'scripts\setup-n8n-owner.py')
        if ($LASTEXITCODE -ne 0) { throw 'n8n owner setup for Portal single-auth failed' }
        & python (Join-Path $root 'scripts\provision_n8n_integration.py')
        if ($LASTEXITCODE -ne 0) { throw 'n8n automation integration provisioning failed' }
        if ($state.ContainsKey('brain')) {
            $bp = [int]$state['brain']; Stop-Process -Id $bp -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800
            $state.Remove('brain'); Save-State
            Start-PythonService 'brain' 'auterra_brain' (Join-Path $root 'apps\brain') 8090 (Join-Path $root 'data\portal.env')
        }
        New-Item -ItemType Directory -Path $workerHome -Force | Out-Null
        $env:N8N_USER_FOLDER = $workerHome; $env:N8N_RUNNERS_BROKER_PORT = '5681'; $env:N8N_RUNNERS_BROKER_LISTEN_ADDRESS = '127.0.0.1'; $env:N8N_CONCURRENCY_PRODUCTION_LIMIT = '5'
        if (-not (Get-Owner 5681)) {
            $wproc = Start-Process -FilePath 'node.exe' -ArgumentList $n8nEntry, 'worker', '--concurrency=5' -WorkingDirectory $n8nDir -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $pidDir 'n8n-worker.log') -RedirectStandardError (Join-Path $pidDir 'n8n-worker.err.log')
            if (-not (Wait-Port 5681 60)) { throw 'n8n worker did not start; see data\preflight\n8n-worker.err.log' }
            $state['n8n-worker'] = Get-Owner 5681; Save-State
            Write-Host "  started n8n worker (concurrency=5, pid $($state['n8n-worker']))"
        } else { Register-Running 'n8n-worker' 5681 }
    } else { Write-Warning 'Optional n8n/Valkey lab binaries not present; core server (Portal/Brain/Vision/Keycloak/PostgreSQL) started.' }
}

& python (Join-Path $root 'scripts\check-zero-trust.py')
if ($LASTEXITCODE -ne 0) { throw 'Zero-trust check failed' }
Write-Host ''
Write-Host 'READY: Corporate Portal http://127.0.0.1:3100'
Write-Host '       Inference DISABLED; all listeners loopback-only.'
Write-Host '       Local QA credentials: data\local-test-user.json (git-ignored; not printed).'
Write-Host '       Stop: powershell -ExecutionPolicy Bypass -File scripts\stop-preflight.ps1'
