# AUTERRA Local Preflight — interim final report (NOT full acceptance)

Date: 2026-12-22 (Asia/Dubai). Scope: direct "Full Integration, Automation & Local
Preflight" request. **Inference is disabled and Ollama is not running.** This report
is not a claim that all requested components are delivered; the detailed PASS /
FAIL / BLOCKED matrix is in `AUTERRA_FULL_INTEGRATION_PREFLIGHT_STATUS.md`.
Machine-readable per-item status: `artifacts/preflight-20261222/ACCEPTANCE.json`.
Delivery trace (23 commits from first preflight commit): `artifacts/preflight-20261222/COMMITS.txt`.

## Working interface / services (all loopback)

- Corporate Portal: **http://127.0.0.1:3100**
- Brain API: http://127.0.0.1:8090
- Keycloak corporate realm: http://127.0.0.1:8080/realms/auterra-corporate
- Vision Gateway: http://127.0.0.1:8110
- n8n Queue Mode main: http://127.0.0.1:5678
- n8n worker broker: 127.0.0.1:5681 (worker concurrency=5)
- Valkey lab: 127.0.0.1:56379
- PostgreSQL: 127.0.0.1:55432
- **Ollama :11434 — not listening; inference disabled.**

Safe local test user: `qa.ceo` (role CEO in corporate realm), random password only
in git-ignored `data/local-test-user.json`; never printed. Live login verified with
`AUTERRA_VERIFY_EXISTING_USER=1 python scripts/verify-corporate-login.py`.

## What actually works (verified)

- OIDC corporate login with real Keycloak, PKCE, server-side Portal session/logout;
- CEO dashboard, roles, BI/KPI (honest NO_DATA), tasks, durable chats (inference
  disabled → controlled `model_unavailable`, no fabricated AGENT answer);
- document vault: upload/extract/publish/search/version history; PostgreSQL FTS
  with ACL; immutable versions; historical version download; read-access audit;
- document quarantine/review flow, scan status, retention/integrity checks;
- Vision Gateway event normalization, camera/label allowlists, cooldown coalescing,
  dedupe, SQLite event store; Portal `/cameras` live synthetic event with AI UNAVAILABLE;
- Integrations panel showing honest CONFIGURED/NOT_CONFIGURED/DISABLED states;
- n8n queue-mode main + worker on real Valkey + separate PostgreSQL DB; active
  webhook workflow returned HTTP 200 `queue-worker-ok`; worker stopped → execution
  queued `new` → worker restarted → `success/webhook`; Portal `/n8n` read-only monitor;
- WorkerEngine Java foundation: bounded CPU/IO pools, priority lanes, backpressure,
  single-flight/cache, invalidation, retries, DLQ, timeout, metrics;
- Brain real PostgreSQL, audit hash chain, backup/restore drill, rate/body limits,
  security headers, zero-trust local check.

## Test evidence (2026-12-22)

- Brain default suite with PostgreSQL: **116 passed, 4 skipped**;
- Portal: **9 passed**;
- Core Maven: **29 passed** (20 invariants + 3 ArchUnit + 6 WorkerEngine);
- root `npm test`: **83 passed, 0 failed**;
- root `npm run typecheck`: exit 0;
- zero-trust listeners: PASS (core + Vision + n8n + Valkey loopback);
- live corporate E2E under `qa.ceo`: PASS, inference-disabled path;
- n8n queue runtime: PASS experimental native lab (not Docker);
- logs: `artifacts/preflight-20261222/final-tests/`, `artifacts/preflight-20261222/n8n-queue/`,
  `artifacts/preflight-20261222/vision/`.

## Measured footprint — idle snapshot only, NOT load

WorkingSet (MB) at one point:
- Keycloak Java 415.7; n8n main 369.9; n8n worker 270.8; Valkey 14.0;
- Portal Python 75.4; Brain Python 68.7; Vision Python 50.0; PostgreSQL listener 3.6.
- Sum of these ≈ 1268 MB (n8n main+worker+Valkey subset ≈ 654.7 MB).
- No CPU/disk/load scenario with 6000 SKU and 10–20 concurrent users was run;
  the requested headline/load RAM measurements are **not available**.

## Future Qwen4/Mac Mini (inference remains OFF now)

Contract: `infra/brain/inference.env.example`:
`AUTERRA_BRAIN_INFERENCE_ENABLED=false`, primary
`AUTERRA_BRAIN_LOCAL_INFERENCE_URL/MODEL`, secondary
`AUTERRA_INFERENCE_MAC_MINI_URL/MODEL`, concurrency/queue/timeout/circuit
parameters, `AUTERRA_EMBEDDINGS_ENABLED=false`, `AUTERRA_PGVECTOR_ENABLED=false`.
Brain `/v1/inference/status` → disabled; Portal `/settings` shows **ОТКЛЮЧЁН**.
Enable only after separate approval and a real model/server test.

## Open blockers (not closed)

- root `npm audit`: 3 moderate (`cron-parser`/`node-schedule`; upstream v5
  incompatible, experiment reverted); full G1 external conditions still open;
- real 1C OData/marketplaces/Chatwoot/WhatsApp/Telegram network/email adapters;
- Traccar/PostGIS/MapLibre/Valhalla/2GIS; real Frigate/go2rtc/Mosquitto/RTSP/FFmpeg
  and bounded Vision analysis queue; pgvector/embedding retrieval;
- full CRM/orders/approvals/catalog UI, Docker Compose runtime (Docker absent),
  load 6000-SKU test, desktop/mobile browser E2E with JS error capture;
- WorkerEngine durable inbox/outbox integration, batching and UNKNOWN external
  reconciliation; Chatwoot/WhatsApp/Redis memory under load.

## Commands used (inference OFF)

```powershell
# One-shot secure local start/stop (loopback-only, forces inference OFF):
powershell -ExecutionPolicy Bypass -File scripts\start-preflight.ps1
powershell -ExecutionPolicy Bypass -File scripts\stop-preflight.ps1
# Stop also local PostgreSQL: add -IncludePostgres
# Default start forces inference OFF. After the server-local model endpoint is
# separately approved/ready: copy infra\brain\inference.env.example to
# data\inference.env, set URL/model, then start with -EnableInference
# (script loads data\inference.env and sets AUTERRA_BRAIN_INFERENCE_ENABLED=true).

# core local environment (never print secret files)
node scripts\postgres.mjs start
# Keycloak native was launched loopback-bound; then:
node scripts\keycloak-corporate-import.mjs
# load git-ignored env without echoing values, then start Python services:
Get-Content data\portal.env | % { if($_ -match '^([^=]+)=(.*)$'){ Set-Item "Env:$($Matches[1])" $Matches[2] } }
$env:AUTERRA_BRAIN_INFERENCE_ENABLED='false'
python -m auterra_brain       # cwd apps\brain
python -m auterra_portal      # cwd apps\corporate-portal
python -m auterra_vision      # cwd apps\vision-gateway
python scripts\verify-corporate-login.py
python scripts\check-zero-trust.py
```

Stop local Python/n8n/Valkey/Keycloak processes by their recorded PIDs / ports
(`Get-NetTCPConnection -State Listen` then `Stop-Process`); PostgreSQL via
`node scripts\postgres.mjs stop`. No public exposure or Cloudflare/VPN
provisioning was performed.
