# AUTERRA G1 B37 follow-up: boot Medusa 2.25.0 with Redis-compatible cache/event/workflow/locking modules.
# This runs only loopback lab servers on ports 56379 (Valkey) and 9101 (Medusa), using
# the isolated database auterra_medusa_test on 127.0.0.1:55433. It writes logs under .tmp\lab.
$ErrorActionPreference = 'Stop'
$lab = 'C:\auterra\.tmp\lab'
$valkeyDir = Join-Path $lab 'valkey-bin\valkey\bin'
$valkeyExe = Join-Path $valkeyDir 'valkey-server.exe'
$valkeyOut = Join-Path $lab 'valkey-run.out.log'
$valkeyErr = Join-Path $lab 'valkey-run.err.log'
$medusaLog = Join-Path $lab 'medusa-redis-lab.log'
$medusaErr = Join-Path $lab 'medusa-redis-lab.err.log'
$probeJson = Join-Path $lab 'medusa-redis-probe.json'
$node = (Get-Command node.exe).Source
$medusaCwd = Join-Path $lab 'medusa-redis-app'
$valkey = $null
$medusa = $null
$healthStatus = 0
$healthBody = ''
try {
  $env:XDG_CONFIG_HOME = Join-Path $lab 'home\.config'
  $env:DATABASE_URL = 'postgresql://auterra:auterra_g1_lab_local_2026@127.0.0.1:55433/auterra_medusa_test'
  $env:REDIS_URL = 'redis://127.0.0.1:56379'
  $env:NODE_ENV = 'production'
  $env:MEDUSA_BACKEND_URL = 'http://127.0.0.1:9101'
  $env:MEDUSA_TELEMETRY_DISABLED = 'true'
  $env:JWT_SECRET = 'auterra-g1-redis-lab-jwt-secret-not-production'
  $env:COOKIE_SECRET = 'auterra-g1-redis-lab-cookie-secret-not-production'

  $valkeyArgs = '--port 56379 --bind 127.0.0.1 --protected-mode no --save 3600 1 --appendonly no --dir ' + (Join-Path $lab 'valkey-data')
  $valkey = Start-Process -FilePath $valkeyExe -WorkingDirectory $valkeyDir -ArgumentList $valkeyArgs -WindowStyle Hidden -RedirectStandardOutput $valkeyOut -RedirectStandardError $valkeyErr -PassThru
  Start-Sleep -Seconds 2
  if ($valkey.HasExited) { throw "Valkey exited early with code $($valkey.ExitCode)" }

  $redisReady = $false
  for ($i = 0; $i -lt 20; $i++) {
    & $node (Join-Path $lab 'n8n-final\redis-probe.mjs') 'redis://127.0.0.1:56379' $probeJson *> (Join-Path $lab 'redis-probe-attempt.log')
    if ($LASTEXITCODE -eq 0) { $redisReady = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (-not $redisReady) { throw 'Valkey did not answer PING' }
  Write-Output 'VALKEY_PING=PASS'

  $medusa = Start-Process -FilePath $node -WorkingDirectory $medusaCwd -ArgumentList @('C:\auterra\node_modules\@medusajs\cli\cli.js','start','--host','127.0.0.1','--port','9101') -WindowStyle Hidden -RedirectStandardOutput $medusaLog -RedirectStandardError $medusaErr -PassThru
  $deadline = (Get-Date).AddSeconds(120)
  $healthy = $false
  while ((Get-Date) -lt $deadline) {
    if ($medusa.HasExited) { break }
    try {
      $r = Invoke-WebRequest -Uri 'http://127.0.0.1:9101/health' -UseBasicParsing -TimeoutSec 2
      $healthStatus = [int]$r.StatusCode
      $healthBody = [string]$r.Content
      if ($healthStatus -eq 200) { $healthy = $true; break }
    } catch {
      Start-Sleep -Milliseconds 700
    }
  }
  Write-Output "MEDUSA_HEALTH_STATUS=$healthStatus BODY=$healthBody"
  if (-not $healthy) {
    Write-Output '--- MEDUSA LOG TAIL ---'
    if (Test-Path $medusaLog) { Get-Content $medusaLog -Tail 40 -Encoding utf8 }
    if (Test-Path $medusaErr) { Get-Content $medusaErr -Tail 20 -Encoding utf8 }
    if (Test-Path $valkeyErr) { Get-Content $valkeyErr -Tail 10 -Encoding utf8 }
    throw 'Medusa with Redis modules did not become healthy'
  }

  Start-Sleep -Seconds 3
  & $node (Join-Path $lab 'n8n-final\redis-probe.mjs') 'redis://127.0.0.1:56379' $probeJson
  Write-Output '--- MEDUSA LOG TAIL ---'
  Get-Content $medusaLog -Tail 35 -Encoding utf8
  Write-Output '--- VALKEY KEYSPACE ---'
  if (Test-Path $probeJson) { Get-Content $probeJson -Raw -Encoding utf8 }
  Write-Output 'MEDUSA_REDIS_PROBE=PASS'
} catch {
  Write-Output "MEDUSA_REDIS_PROBE_FAIL: $($_.Exception.Message)"
  $global:LASTEXITCODE = 1
} finally {
  if ($medusa -and -not $medusa.HasExited) { Stop-Process -Id $medusa.Id -Force -ErrorAction SilentlyContinue }
  if ($valkey -and -not $valkey.HasExited) { Stop-Process -Id $valkey.Id -Force -ErrorAction SilentlyContinue }
}
if ($healthStatus -eq 200) { exit 0 } else { exit 1 }
