# AUTERRA Corporate Brain — baseline implementation

Python 3.11 / FastAPI for the approved Brain baseline. Persistence supports
SQLite for fast unit/local runs and a real PostgreSQL backend selected by
`AUTERRA_BRAIN_DATABASE_URL` (or passing a `postgresql://` DSN to
`build_runtime`).
This is implementation code, not production acceptance. Product code for
commerce/storefront is intentionally untouched.

## Implemented vertical slice

- **Durable runs:** `QUEUED → RUNNING → SUCCEEDED | FAILED | CANCELLED | TIMED_OUT`,
  plus `WAITING_APPROVAL → RUNNING`. Versioned updates, append-only run steps,
  owner/tenant authorization, cancel and deadline handling.
- **Inference fail-closed:** a provider boundary (`InferenceProvider`). If no
  model is configured, execution ends `FAILED / INFERENCE_UNAVAILABLE`; no fake
  answer is generated. Authorized published memory is compiled into budgeted
  citations before inference; citations not matching that context fail with
  `UNVERIFIED_CITATION`. `/readyz` only means persistence is reachable.
- **Scoped memory:** personal/department/corporate, classification clearance,
  draft/published/quarantined/rejected/retired lifecycle, provenance hash,
  untrusted-source quarantine, review/publish/retire. ACL and classification
  filtering happens **before** scoring; unpublished or inaccessible rows are
  indistinguishable from missing. Optional `retention_days` hides expired items
  from reads, search and context compilation.
- **Obsidian person memory:** a filesystem vault (`AUTERRA_OBSIDIAN_VAULT`;
  default `data/obsidian-vault`, or the SQLite DB's sibling in tests) stores one
  real Markdown `.md` note per employee/user with YAML frontmatter. Humans edit
  notes in Obsidian or through `GET/POST /v1/memory/people/...`; agents use the
  allowlisted A0/A1 tools `memory.person_read` and `memory.person_write`
  (create/append/replace-with-revision). Everyone can read/edit their own note;
  `DEPARTMENT_HEAD` (`memory.manage`) can access notes whose `department_id` is
  one of their departments; `CEO`/`TRUSTED_ADMIN` (`memory.admin`) can access
  the whole tenant. Notes are tenant-isolated, audit-logged without body text,
  checked with optimistic SHA-256 revisions, and never silently overwrite an
  Obsidian edit. Own note (and query-matching team notes for managers) is added
  as citation-only context to agent chats, with untrusted-data framing. External
  edits are detected via the stored body hash and reported as human/Obsidian.
- **Context compiler:** citation-only, budgeted context with provenance and
  explicit untrusted-data notice. Empty authorized result returns
  `insufficient_evidence: true`; no permission/tool instructions are derived
  from retrieved text.
- **Tools:** server-side allowlisted registry with closed JSON Schema 2020-12
  inputs. `memory.search` (A0) and `memory.create_draft` (A1 baseline
  allowlisted) execute directly; `memory.publish` (A2) requires one independent
  approval; `erp.reserve` (A3) requires two distinct approvers and a fresh
  step-up assertion. Model never supplies actor/approver/policy. Idempotency
  key replay returns stored result; same key + different args → conflict;
  execution is not repeated. Pending approvals expire and are terminal.
  Concurrency is guarded by unique keys plus `EXECUTING` CAS; cancellation
  during an in-flight inference call never resurrects the run.
- **ERP/1C boundary:** `erp.reserve` is registered as a high-risk tool but its
  handler returns `UNAVAILABLE` because no ERP adapter/credentials are wired.
  The local `1C`/`1cv8` directories in the workspace are vendor/runtime files;
  Brain does not bypass Core/ERP ports or pretend to reserve stock.
- **Scheduler:** dedupe-key singleton enqueue, `BEGIN IMMEDIATE` claims,
  lease expiry reclaim, owner-only ack, retry with bounded exponential backoff
  and max attempts.
- **Corporate chats:** durable conversations/messages; employee message is
  persisted before inference. A failed/unavailable model leaves the user
  message and failed run, never a fabricated assistant answer. Successful
  grounded answers store citations and run id. Owner/tenant isolation and
  archive state are enforced.
- **Tasks:** versioned tasks with priorities, assignees, department visibility,
  optimistic `expected_version`, explicit transition table and append-only
  task events. Assignment is restricted to creator/authorized managers.
- **Corporate roles:** canonical `ROLE_CATALOG` (CEO, TRUSTED_ADMIN,
  DEPARTMENT_HEAD, SALES, ACCOUNTANT, WAREHOUSE, SUPPORT, HR, MARKETING,
  SECURITY, AI_OPERATOR, EMPLOYEE) mapping to server-side scopes. Local token
  config may specify `roles`; later Keycloak realm roles map to these names.
- **Automation modes:** `REVIEW` (default), `AI_REVIEW`, `FULL_SECURITY`.
  Modes are versioned tenant/scope settings; `AI_REVIEW` requires fresh step-up
  and exact acknowledgement of warning IDs; `FULL_SECURITY` also requires its
  own warning acknowledgements; all changes produce audit events. Switching
  back to `REVIEW` is always allowed.
- **API:** FastAPI app with bearer tokens resolved server-side to scoped
  principals, uniform safe error payloads, no stack traces. Missing/unknown
  token → 401. No default dev token is built in.
- **Corporate OIDC/Keycloak:** `OidcJwtAuthenticator` verifies RS256 access
  tokens against issuer/JWKS/audience/expiry and maps recognized Keycloak realm
  roles through `ROLE_CATALOG`; unknown roles get no scopes. Set
  `AUTERRA_BRAIN_OIDC_ISSUER=https://<keycloak>/realms/auterra-corporate`,
  `AUTERRA_BRAIN_OIDC_AUDIENCE=auterra-corporate-portal`; static dev tokens are
  ignored in OIDC mode. Corporate realm template:
  `infra/keycloak/corporate-realm.json` (separate from customer realm; local
  runner import wiring is a follow-up portal-slice item).
- **Local inference adapter:** `LocalInferenceClient` speaks an
  OpenAI-compatible `/chat/completions` endpoint on the internal runtime.
  Configure `AUTERRA_BRAIN_LOCAL_INFERENCE_URL` and
  `AUTERRA_BRAIN_LOCAL_INFERENCE_MODEL` (optional API key/timeout/max tokens).
  **Preflight build default is OFF:** URL/model alone do not enable calls;
  `AUTERRA_BRAIN_INFERENCE_ENABLED=true` is additionally required. `GET
  /v1/inference/status` reports `enabled:false, mode:disabled`, and Portal
  `/settings` shows the AI Gateway disabled plus the future Qwen4/Mac Mini
  environment contract in `infra/brain/inference.env.example`.
  Responses must be a strict JSON object `{answer, citations}`; citations are
  restricted to memory ids supplied in context. The client has bounded
  timeout, small retry/backoff, circuit breaker with cooldown, and no external
  fallback. Tests use injected HTTP transport; no real model is configured
  by default and `/readyz` remains persistence-only. Opt-in live integration:
  set `AUTERRA_TEST_OLLAMA_URL=http://127.0.0.1:11434/v1` and
  `AUTERRA_TEST_OLLAMA_MODEL=<installed model>` then run
  `pytest tests/test_local_inference_live.py`; it was verified with a real
  local Ollama model through RunService context, JSON output and verified
  citations (SUCCEEDED).
- **Telegram adapter:** `TelegramService` + `/v1/integrations/telegram/webhook`.
  Verifies `X-Telegram-Bot-Api-Secret-Token` in constant time, allowlists both
  chat id and sender id, dedupes `update_id` in durable DB, reuses one durable
  Brain conversation per Telegram chat, persists the employee message before
  inference, never fabricates a reply when model is unavailable, and sends
  assistant replies via Telegram Bot API transport. Failed reply delivery is
  recorded and a Telegram retry of same update reuses the stored reply without
  duplicating the chat message. Non-text/unknown chats are ignored safely.
  Service is wired programmatically with explicit chat/user/principal map;
  real bot token/webhook and admin UI are deployment configuration.
  When a `DocumentService` is injected, allowlisted `document` and `photo`
  messages are downloaded via Bot API `getFile` + `/file/bot...`, bounded by
  `max_upload_bytes` (default 20 MB), and saved per-user as untrusted
  `QUARANTINED` documents with Telegram source ref; extraction runs with the
  configured extractor (plain text or Docling), reply reports extraction
  status honestly, and `update_id` dedupe prevents duplicate documents.
  Too-large/download-failed/unsupported MIME cases are recorded safely.
- **Documents/OCR-ready vault:** `DocumentService` stores content-addressed
  blobs with SHA-256 integrity check, atomic fsync/replace writes, metadata in
  PostgreSQL/SQLite, versions and append-only events. Supported MIME allowlist;
  path traversal neutralized. Lifecycle `DRAFT/QUARANTINED/REJECTED/PUBLISHED/RETIRED`,
  provenance/trust, classification clearance and personal/department/corporate
  ACL-before-search; optional retention expiry. Extractors are pluggable:
  built-in plain-text supports text/Markdown/JSON; PDF/image/office MIME stays
  `UNAVAILABLE` unless a real Docling/PaddleOCR adapter is wired (no fake OCR).
  Publish requires trusted extraction READY. Search returns authorized snippets
  only. Endpoints: `/v1/documents`, `/v1/documents/search`, `/content`,
  `/extract`, `/review`, `/publish`, `/retire`.
- **Docling CLI adapter:** `DoclingCliExtractor` runs an explicitly configured
  local CLI with `shell=False` in an isolated temp dir, bounded timeout/output,
  reads stdout or first JSON file, collects `texts/tables/data`, and fails
  closed to `UNAVAILABLE` on missing binary, non-zero exit, timeout, invalid or
  empty output. Configure `AUTERRA_BRAIN_DOCLING_COMMAND` as a JSON argv array
  containing `{input}` and `{output_dir}`, e.g.
  `["docling","--to","json","--output","{output_dir}","{input}"]`.
  `RoutedExtractor` uses builtin plain-text for text-like MIME and Docling only
  for binary/document formats. Docling 2.159.1 was installed and verified with
  a real DOCX invoice and a real scanned PNG: extracted invoice/SKU/table text
  and OCR text "INVOICE 2026-888 ... SKU B7 QUANTITY 4 TOTAL 9000 KZT". Optional
  extra: `pip install '.[ocr]'`; set `AUTERRA_BRAIN_DOCLING_CACHE_DIR` so
  downloaded OCR models persist (the subprocess gets a sanitized env and never
  sees AUTERRA secrets/tokens). Unit tests use fake CLI scripts; opt-in live
  tests require `AUTERRA_TEST_DOCLING_DOCX` / `AUTERRA_TEST_DOCLING_PNG`.
- **Analytics/KPI foundation:** `AnalyticsService` ingests immutable verified
  business facts (`metric_events`, idempotent `event_id`, payload conflict on
  reuse) and derives revenue/refunds/net by currency plus operational counts
  from authoritative Brain tables. Missing business data is `NO_DATA`/null,
  never invented zero revenue. Endpoints `/v1/analytics/events` (scope
  `analytics.write`) and `/v1/analytics/overview` (`analytics.read`); no API
  exists to set a KPI directly.
- **n8n automation contract:** `N8nGateway` + `/v1/integrations/n8n/webhook`.
  Requires HMAC-SHA256 `X-Auterra-Signature` over `timestamp.raw_body` plus
  `X-Auterra-Timestamp` within 300 seconds (constant-time compare). Durable
  `automation_inbox` dedupes `event_id`: same payload replay returns stored
  result without re-execution; different payload conflicts. Only allowlisted
  events `task.create`, `task.status.update`, `kpi.overview` with strict field
  allowlists; service principal uses explicit scopes. Failed events are
  recorded with safe error code. n8n itself is not bundled/run here; this is
  the secured inbound contract for its service identity.
- **Append-only audit chain:** `AuditService` stores per-tenant SHA-256 hash
  chain (`prev_hash` + canonical body incl. `detail_hash`). UPDATE/DELETE are
  rejected by DB triggers in both SQLite and PostgreSQL. FastAPI middleware
  records every authenticated POST/PUT/PATCH/DELETE (success or error status)
  with actor, route template, resource id and outcome; `GET /v1/audit/events`
  requires `audit.read` and returns `chain_valid`. Unauthenticated attempts
  are rejected before audit. Audit failure during a mutation returns
  `AUDIT_LOG_UNAVAILABLE` (visible error).
- **Backup/restore with integrity:** `python -m auterra_brain.backup` provides
  `backup`, `restore`, `verify`, `prune`. Backups combine `pg_dump` custom
  format plus the content-addressed document blobs; `manifest.json` records
  SHA-256 for each blob and the dump. Restore verifies the manifest before any
  DB/document write, refuses a non-empty document target, copies blobs and
  re-verifies digests. DSN passwords are passed via `PGPASSWORD`, never in
  argv/manifests. Store backups on encrypted access-controlled storage.
  Tested by a real PostgreSQL backup -> tamper detection -> restore drill.
- **Abuse hardening:** in-process per-credential/IP sliding-window rate limit
  (default 600/min, `/healthz`/`/readyz` exempt; env
  `AUTERRA_BRAIN_RATE_LIMIT_PER_MINUTE`), declared request body cap (default
  40 MB; `AUTERRA_BRAIN_MAX_BODY_BYTES`; 413 before handler), disabled
  docs/openapi, and safe response headers (`nosniff`, `DENY` framing,
  no-referrer, no-store, restrictive CSP, HSTS only for HTTPS behind trusted
  proxy). The limiter is per-worker; use a shared edge/WAF limiter for
  multi-worker deployments.
- **Deployment baseline:** `infra/brain/` provides hardened systemd units,
  outbound-only Cloudflare Tunnel ingress, placeholder env files, and a
  zero-trust/VPN runbook; `scripts/check-zero-trust.py` verifies local
  listener exposure, headers and corporate realm discovery.
- **Voice transcription adapter:** `WhisperCliExtractor` runs an explicitly
  configured local faster-whisper/whisper-ctranslate2 CLI (`shell=False`, temp
  dir, bounded timeout/output), reading JSON/text from stdout or output files
  (`text`/`transcription`/`segments`). Configure
  `AUTERRA_BRAIN_WHISPER_COMMAND` as a JSON argv array with `{input}` (and
  optional `{output_dir}`). If a `TelegramService` has both `DocumentService`
  and a transcriber, allowlisted `voice`/`audio` messages are downloaded,
  transcribed, and the transcript is stored as an untrusted QUARANTINED text
  document `telegram-voice-<message_id>.txt` with source ref; reply includes a
  bounded excerpt. Unavailable/timeout/empty output → `TRANSCRIPTION_UNAVAILABLE`,
  no fake transcript document. No whisper CLI binary is installed here; CLI
  tests use fake CLI and fake transcriber. An in-process
  `FasterWhisperTranscriber` is also available (`pip install '.[asr]'`) and was
  verified with real faster-whisper 1.2.1 + tiny model on generated English
  speech: transcript matched "Hello World. The local transcription is working."
  Configure `AUTERRA_BRAIN_FASTER_WHISPER_MODEL` (+ device/compute/language/
  download root). Opt-in live test: set `AUTERRA_TEST_FASTER_WHISPER_MODEL`,
  `AUTERRA_TEST_WHISPER_WAV`, optional `AUTERRA_TEST_FASTER_WHISPER_DOWNLOAD_ROOT`.
- **Paperless archive adapter:** `PaperlessArchiveClient` posts a multipart
  `document` to Paperless-ngx `/api/documents/post_document/` with `Token`
  auth; `ArchiveService` exports only PUBLISHED trusted-visible docs, records
  external task ref and is idempotent per document+archive (replay does not
  submit twice). Endpoints `/v1/documents/{id}/archive` POST/GET. Real
  Paperless instance is not provisioned here; tests use injected HTTP
  transport for the API contract and failure paths.

## Run tests

From `apps/brain`:

```powershell
python -m pytest -q
```

Default unit/API tests use a deterministic clock and temporary SQLite
databases; no network, real credentials or product database are touched.
PostgreSQL integration tests are skipped unless `AUTERRA_TEST_POSTGRES_DSN`
points to a disposable database. They drop/recreate the public schema there;
never point this variable at production.

## Run local service

Set an explicit local token map (never commit real secrets) and start:

```powershell
$env:AUTERRA_BRAIN_AUTH_TOKENS='{"local-dev-token":{"id":"u1","tenant_id":"default","department_ids":["sales"],"scopes":["brain.run","brain.execute","brain.tools.invoke","memory.read","memory.write","memory.publish","memory.review"],"clearance":"internal"}}'
$env:AUTERRA_BRAIN_DB='data/brain/brain.sqlite3'
python -m auterra_brain
```

For PostgreSQL use `AUTERRA_BRAIN_DATABASE_URL='postgresql://user:password@host:port/dbname'`
(schema is idempotently migrated on start; write transactions use a short
transaction-scoped advisory lock to preserve serialized invariants).

Health: `GET /healthz`, `GET /readyz`. Business endpoints are under `/v1`;
interactive OpenAPI docs at `/docs` on localhost.

## Explicit limits of this slice (not hidden)

- SQLite is the fast test/default adapter; PostgreSQL is supported through a
  DB-API compatibility layer with the same schema. It is a validated MVP
  backend, not yet the final long-term partitioned production data model.
- Default inference is unavailable; a real internal runtime adapter must be
  wired and measured before answers are expected.
- Real 1C reservation/payment/Clefio/Telegram adapters are not connected.
- Adaptive expansion of TTL/limits/step-up is not enabled: no RAdAC scoring or
  instant rollback implementation exists yet, so approved baseline applies.
- This code does not claim full Brain parity with all 173 normative scenarios
  or production acceptance.
