# AUTERRA Full Integration & Local Preflight — requirement/evidence registry

Date: 2026-12-22 (Asia/Dubai). Scope: direct user preflight request in this session.
This file is an honest snapshot, not a claim of full acceptance. Current build has
**AI inference disabled** (Ollama stopped, Brain env has no inference URL/model,
`AUTERRA_BRAIN_INFERENCE_ENABLED=false` default). Historical real Ollama/ASR/OCR
experiments from earlier rounds remain documented in code history but are not
used by this preflight runtime.

Interim final report with address, verified features, tests, idle footprint,
future Qwen4/Mac Mini contract and blockers:
`docs/AUTERRA_PREFLIGHT_FINAL_REPORT.md`.

## 1. Existing-system inventory

| Area | Evidence now | Status |
|---|---|---|
| Corporate Brain | `apps/brain`; PostgreSQL tests; OIDC JWT; docs; audit chain; backup/restore; Telegram/Paperless adapters; inference flag | Working baseline |
| Corporate Portal | `apps/corporate-portal`; real Keycloak corporate login verified in prior live smoke; documents/tasks/chats/BI/settings pages | Working baseline; not full requested CRM/map/camera/n8n UI |
| Business Core | `apps/core`: Java/Spring G2-A foundation only: approval/credit/idempotency/inbox/outbox/last-unit stock/authorization; 20 integration + 3 ArchUnit rules per README | Foundation only; full G2 worker engine not implemented |
| Medusa/storefront | `apps/commerce`, `apps/storefront`; root `npm test` now 83 pass; previous B37 integration evidence exists | Existing commerce; current full integration with new Core not proven |
| n8n | Re-audit found original B37 lock now reports 20 advisories; remediated lab candidate audit 0 and workflow success | Lab remediation PASS; not queue-mode runtime/Bridge integrated |
| Chatwoot/WhatsApp/email/aiogram/FFmpeg | no integrated runtime/credentials; some adapter code/tests only | BLOCKED / not delivered |
| Traccar/PostGIS/MapLibre/Valhalla/2GIS | not implemented in this build | BLOCKED / not delivered |
| Frigate/go2rtc/Mosquitto/Vision Gateway | not implemented in this build | BLOCKED / not delivered |
| Cloudflare/VPN provisioning | baseline configs only (`infra/brain`); local zero-trust check passed earlier | BLOCKED external provisioning |

## 2. B37 / G1 gate recheck — NOT unchanged

The historical 19 Dec evidence (`artifacts/g1/b37-v4.3.2`) is present with the
same package-lock hash `ae4e2eee...`. On 22 Dec, `npm audit --json` against that
installed lab reported **20 vulnerabilities (17 high, 3 moderate)** due to newer
advisories (`parse5`, `jsdom`, `cheerio`, `cron-parser`, `bull` chain). Therefore
the old claim is stale for the current advisory snapshot.

Experimental remediation in `.work/n8n-native` added overrides:
`parse5=8.1.1`, `cron-parser=5.11.0`, `jsdom=31.3.0`.

Fresh evidence: `artifacts/g1/b37-remediation-20261222/`:
- `npm audit`: 0 vulnerabilities; exit 0;
- `npm ls --all`: exit 0;
- CycloneDX SBOM generated (exit 0);
- fresh PostgreSQL DB `auterra_n8n_r2_test`: import 1 workflow; `n8n execute --id=...`
  status `success`, `mode=cli`, `storedAt=db`, DB row id=1;
- `SUMMARY.json` with hashes.

Caveats:
- this is a lab remediation, not production certification; old B37 artifact was
  not modified; exact npm advisory DB is time-dependent;
- current repository **root** `npm audit` separately reports **3 moderate**
  (`cron-parser`, `node-schedule`, `@medusajs/medusa` chain), while `npm test`
  is 83/83 PASS and `npm ls ajv semver --all` exit 0. Do not claim root audit 0;
  a forced override `cron-parser=5.11.0` was tested and rejected: latest
  `node-schedule@2.1.2` still requires cron-parser v4's `lib/date`, so the lock
  became invalid/broken at runtime; experiment reverted. No compatible upstream
  node-schedule release was available; this remains a known moderate residual
  (avoid untrusted cron expressions), not silently waived;
- full G1 remains externally blocked (1C test copy, hardware, GPS, corporate
  Clefio, payments, commercial policies) — B37 dependency gate is only one gate.
- G2 full acceptance not claimed; only existing foundation inspected.

## 3. Local runtime snapshot (inference OFF)

Services intentionally running on loopback:
- Brain `http://127.0.0.1:8090` — PostgreSQL `auterra_brain_dev`, OIDC corporate realm;
- Corporate Portal `http://127.0.0.1:3100`;
- Keycloak `http://127.0.0.1:8080` realm `auterra-corporate`;
- PostgreSQL `127.0.0.1:55432`.
- experimental n8n Queue Mode lab: main `127.0.0.1:5678`, worker broker
  `127.0.0.1:5681` (worker concurrency=5), Valkey `127.0.0.1:56379`.
- experimental Vision Gateway `127.0.0.1:8110` (SQLite event store, API token
  local/gitignored); Portal `/cameras` reads live events. AI/VLM disabled.

Stopped / not running: Ollama (`11434` stopped), AI inference not configured.
`GET /v1/inference/status` reports `{enabled:false, mode:"disabled"}`;
Portal `/settings` shows AI Gateway **ОТКЛЮЧЁН**, an Embeddings / pgvector card with `enabled=false`, `provider=disabled`, `pgvector available=False`, and the future Qwen4/Mac Mini contract.
`infra/brain/inference.env.example` contains future URL/model/budget placeholders
with `AUTERRA_BRAIN_INFERENCE_ENABLED=false`, `AUTERRA_EMBEDDINGS_ENABLED=false`,
`AUTERRA_PGVECTOR_ENABLED=false`; no model is called by default.

Live corporate login smoke (`scripts/verify-corporate-login.py`, default
inference-disabled mode) verifies: PKCE login, dashboard, roles, BI NO_DATA,
document upload→extract READY→publish→search, conversation creates USER message
and returns controlled `model_unavailable` with no AGENT reply, durable task,
logout revocation. Run output: LIVE_CORPORATE_E2E_OK.

Safe local test user: `scripts/create-local-test-user.py` creates/resets
local-only `qa.ceo` with role CEO in `auterra-corporate`; random credentials are
stored only in git-ignored `data/local-test-user.json` (never printed). Live
verification with `AUTERRA_VERIFY_EXISTING_USER=1` passed for `qa.ceo`:
LIVE_CORPORATE_E2E_OK (inference-disabled path, no cleanup of the local user).

Commands (do not print secrets):
```powershell
# load git-ignored local env in current PowerShell without echoing it
Get-Content C:\auterra\data\portal.env | % { if($_ -match '^([^=]+)=(.*)$'){ Set-Item "Env:$($Matches[1])" $Matches[2] } }
$env:AUTERRA_BRAIN_INFERENCE_ENABLED='false'
python -m auterra_brain          # cwd apps/brain
python -m auterra_portal         # cwd apps/corporate-portal
python scripts\verify-corporate-login.py
python scripts\check-zero-trust.py
```

## 4. Requested components — status matrix

| Requested item | Status | Evidence / missing condition |
|---|---|---|
| G1/B37 recheck | PARTIAL / lab rem. PASS | fresh audit/SBOM/workflow evidence above; root 3 moderate open; full G1 external |
| Worker Engine (async, priorities, single-flight, cache invalidation, batching, DLQ, UNKNOWN, metrics) | PARTIAL foundation | `com.auterra.core.worker.WorkerEngine`: bounded CPU/IO pools + bounded HIGH/NORMAL/LOW lanes, explicit backpressure, single-flight/cache keyed by scope+handlerVersion+inputHash+idempotencyKey, invalidation by input/scope/all, bounded retries, dead-letter queue/accounting, timeout interrupt, metrics snapshot (queues/threads/counters/memory/load). **Not integrated** with durable inbox/outbox/crash recovery, batching, UNKNOWN external reconciliation, external metrics sink. Core tests: 20 invariants + 3 ArchUnit + 6 WorkerEngine all PASS |
| n8n queue mode (main+worker concurrency=5) | **PASS in experimental native lab; Docker compose untested** | Real n8n 2.50.16 main + worker with concurrency=5, Valkey 8.0.14 lab build on loopback 56379, separate PostgreSQL DB `auterra_n8n_queue_test`, `EXECUTIONS_MODE=queue`. Active webhook workflow returned HTTP 200 `queue-worker-ok`; execution 2 `success/webhook`. Stopped worker, queued webhook created execution 3 `new`; after worker restart it became `success/webhook` and returned `queue-worker-ok`. Evidence: `artifacts/preflight-20261222/n8n-queue/`. `infra/brain/n8n-queue.compose.yml` (pinned n8n 2.50.16, Valkey 8.1.0, PG 18.4, second-worker profile) parsed + static tests only because Docker is absent. Portal `/n8n` read-only monitor reads real DB snapshot (workflows/executions/status); retry/stop from UI not implemented |
| n8n/Chatwoot/Redis RAM budget | PARTIAL / measured snapshot only | one-point idle WorkingSet snapshot: n8n main 370.5 MB + worker 267.7 MB + Valkey 14.0 MB = **652.2 MB** without n8n PostgreSQL/Chatwoot; earlier before worker restart 726.7 MB. Not a load measurement; Chatwoot absent. Compose mem caps: default n8n+Redis+n8n-DB = 4544 MiB, optional second worker +1792 MiB. 6 GB budget not declared proven |
| Real 1C OData/marketplaces adapters | BLOCKED | no credentials/test copy; not implemented; no fake calls |
| Traccar/PostGIS/MapLibre/Valhalla/2GIS | BLOCKED / FAIL | not implemented in this preflight |
| Chatwoot/WhatsApp/Telegram aiogram/email | BLOCKED / PARTIAL | Brain direct Telegram adapter + tests exist; no real network bot/Chatwoot/WhatsApp/email integration |
| Docling/FFmpeg/faster-whisper | PARTIAL | real Docling DOCX+PNG OCR and faster-whisper WAV verified earlier; FFmpeg CLI absent; adapters disabled in preflight; no inference invoked now |
| Frigate/go2rtc/Mosquitto/Vision | PARTIAL experimental | standalone `apps/vision-gateway`: Frigate MQTT event validation, camera/label allowlists (no face/identity labels), cooldown coalescing, idempotent update/end, SQLite event store, snapshot/clip URL references, API auth, Portal `/cameras` page shows live events with honest `AI analysis UNAVAILABLE`. Live synthetic ingest + portal verified. **Not present:** real Frigate/go2rtc/Mosquitto/RTSP/video, frame extraction/FFmpeg, bounded analysis queue, real MQTT broker test |
| Brain knowledge/DB full-text/pgvector/retrieval | PARTIAL | document vault/ACL/hash and immutable document versions exist; **PostgreSQL FTS implemented** (`to_tsvector('simple')`/`plainto_tsquery`, `ts_rank`, `ts_headline`) with ACL visibility filtering and authorization regression; document search/list/get/content/version reads append to the hash-chained audit log; `EmbeddingService` adapter contract is disabled-by-default and `GET /v1/embeddings/status` reports enabled=false/provider=disabled/dimensions=0/pgvector_available (false in this env); vector retrieval/pgvector schema/embedding inference not implemented and disabled |
| Inference Gateway (queue/concurrency/budget/cancel/circuit breaker/Mac Mini) | PARTIAL / BLOCKED | text adapter and env contract exist; current flag OFF; vision/embeddings adapters, queue management and Mac Mini failover not implemented |
| UI: CRM/orders/approvals/catalog/inbox/map/cameras/integration monitor/n8n monitor | PARTIAL / remaining FAIL | current Portal has dashboard/agents/chats/tasks/documents/BI/cameras/integrations/n8n/roles/automation/settings; `/integrations` shows honest DISABLED/NOT_CONFIGURED per adapter, `/cameras` shows Vision events, `/n8n` shows read-only queue-mode workflows/executions (restricted to CEO/AI_OPERATOR/TRUSTED_ADMIN); CRM/orders/approvals/catalog/inbox/map and n8n retry/stop controls remain absent |
| Reproducible Docker Compose/healthchecks/migrations/README | PARTIAL | Python packages/systemd/cloudflared baseline + README; no full Docker Compose for all components |
| Local safe test user/browser E2E | PARTIAL | transient CEO user live smoke passed; visual browser/mobile E2E not run; no persistent safe user created |
| Load scenario 6000 SKU/10–20 users | BLOCKED | not run; no CPU/RAM/disk measurements |
| Backup/restore | PASS (Brain) | real PostgreSQL backup/tamper/restore drill in tests; full multi-service backup not done |

## 5. End-to-end scenarios (requested §9)

| # | Scenario | Status |
|---|---|---|
|1|new user login/RBAC/forbidden foreign data|PASS (live smoke; Brain tests)|
|2|order import→SKU→draft→approval→status|BLOCKED (no integrated order/1C adapter in this build)|
|3|duplicate webhook/order exactly once|PASS for Brain idempotency/n8n/Telegram/workflow; commerce+Core full flow not re-proven|
|4|two orders for last unit|PASS only Core G2-A unit/integration foundation (prior evidence); not end-to-end UI|
|5|external timeout→UNKNOWN→reconcile|PARTIAL (Core synthetic ERP tests only; real adapters blocked)|
|6|Telegram/WhatsApp doc→draft→operator|PARTIAL (Brain adapter/quarantine/tests; no live bot/Chatwoot/WhatsApp)|
|7|partial catalog update|BLOCKED (not implemented for new pipeline)|
|8|GPS→position→map|BLOCKED (Traccar/MapLibre absent)|
|9|video event→frames→dashboard, AI disabled|PARTIAL: synthetic Frigate MQTT-shaped event → stored event → Dashboard `/cameras` → AI `UNAVAILABLE` (verified live); real frames/video/Frigate absent|
|10|document→index→search→ACL→version|PASS vault flow: upload→extract→publish→PostgreSQL FTS search→ACL→new version resets extraction→re-extract→re-publish verified in tests; Portal `/documents` offers "Новая версия" upload and "Версии" history page with old-version download proxy (9 Portal tests PASS); historical content API has ACL/hash check; pgvector/vector retrieval not implemented|
|11|n8n worker stopped→queue recover|PASS in native queue-mode lab: worker stopped → webhook created execution 3 `new` → worker restarted → execution 3 `success/webhook`, response `queue-worker-ok`|
|12|Redis/PostgreSQL/adapter down→recover|PARTIAL (Brain DB persistence tests; Redis absent; full adapter recovery not run)|
|13|inference down→sales/CRM/cameras continue|PARTIAL (inference disabled/missing→controlled failure; other components not integrated)|
|14|server restart→data persists|PASS (PostgreSQL Brain restored/restarted multiple times)|
|15|load 6000 SKU / 10–20 users|BLOCKED (not run)|
|16|backup/restore test DB|PASS (Brain drill); full system pending|
|17|full browser E2E desktop/mobile/JS errors|BLOCKED (HTTP live smoke only; no browser automation)|

## 6. Tests / commands run in this preflight

- root `npm test`: **83 pass, 0 fail**;
- root `npm run typecheck`: **exit 0** (commerce + storefront), log
  `artifacts/preflight-20261222/typecheck.log`;
- Core `mvn -q test` against `auterra_core_test`: **29 tests PASS**
  (20 invariants + 3 ArchUnit + 6 WorkerEngine);
- consolidated final regression logs: `artifacts/preflight-20261222/final-tests/`
  (Brain 116 pass/4 skip, Portal 9 pass, Core 29 pass, root 83 pass, typecheck exit 0,
  zero-trust PASS, live E2E PASS under `qa.ceo`, inference disabled).
- root `npm audit`: **3 moderate** (not zero; see above);
- n8n lab baseline audit: 20 advisories; after remediation: audit 0, `npm ls` 0, SBOM built, workflow execution success;
- Brain default test suite with PostgreSQL, no live-model env: **112 passed, 4 skipped**
  (live Ollama/ASR/Docling opt-in tests skipped; no inference invoked);
- Portal tests: **6 passed**;
- live corporate E2E (inference disabled): **PASS** — controlled `model_unavailable`,
  no fabricated assistant reply; settings shows OFF; document upload/publish/search and task flows pass;
- zero-trust local check: **PASS** (loopback listeners + headers + corporate discovery);
- zero-trust extended check after Vision/n8n/Valkey start: **PASS** — Vision `:8110`, n8n main `:5678`, n8n worker broker `:5681`, Valkey `:56379` all bound to `127.0.0.1`;
- Ollama listener count: **0** after stopping the runtime and cancelling its launcher.

## 7. Next gating conditions (not yet closed)

1. root audit remaining 3 moderate: agree/apply `cron-parser@5.11.0` override in
   repository lock with fresh audit/SBOM; re-run Medusa/Valkey/Bridge integration.
2. Implement Worker Engine/UNKNOWN reconciliation/metrics and queue-mode n8n
   runtime with real memory measurements (or record actual consumption).
3. Add real adapters only with authorized test credentials/hardware; keep
   missing adapters `UNKNOWN/BLOCKED`, never fake results.
4. Build Vision Gateway, GIS stack, full CRM/order/inventory UI and Docker Compose.
5. Run full browser E2E, load scenario, multi-service backup/restore.
