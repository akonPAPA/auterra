# AUTERRA Corporate Brain — baseline implementation

Python 3.11 / FastAPI / SQLite reference slice for the approved Brain baseline.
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
- **API:** FastAPI app with bearer tokens resolved server-side to scoped
  principals, uniform safe error payloads, no stack traces. Missing/unknown
  token → 401. No default dev token is built in.

## Run tests

From `apps/brain`:

```powershell
python -m pytest -q
```

Tests use a deterministic clock and temporary SQLite databases only; no
network, real credentials or product database are touched.

## Run local service

Set an explicit local token map (never commit real secrets) and start:

```powershell
$env:AUTERRA_BRAIN_AUTH_TOKENS='{"local-dev-token":{"id":"u1","tenant_id":"default","department_ids":["sales"],"scopes":["brain.run","brain.execute","brain.tools.invoke","memory.read","memory.write","memory.publish","memory.review"],"clearance":"internal"}}'
$env:AUTERRA_BRAIN_DB='data/brain/brain.sqlite3'
python -m auterra_brain
```

Health: `GET /healthz`, `GET /readyz`. Business endpoints are under `/v1`;
interactive OpenAPI docs at `/docs` on localhost.

## Explicit limits of this slice (not hidden)

- Persistence is SQLite reference adapter, not the PostgreSQL production schema.
- Default inference is unavailable; a real internal runtime adapter must be
  wired and measured before answers are expected.
- Real 1C reservation/payment/Clefio/Telegram adapters are not connected.
- Adaptive expansion of TTL/limits/step-up is not enabled: no RAdAC scoring or
  instant rollback implementation exists yet, so approved baseline applies.
- This code does not claim full Brain parity with all 173 normative scenarios
  or production acceptance.
