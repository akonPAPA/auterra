# AUTERRA D0 v4.4.0 — Independent Re-Audit (post-remediation)

**Auditor:** d0-reauditor (independent subagent) · **Reviewed:** 2026-12-21 · **Snapshot:** commit `db30b7d` (artifacts clean)
**Previous audit:** [AUTERRA_Audit_v4.4.0.json](AUTERRA_Audit_v4.4.0.json) — 5 HIGH / 7 MEDIUM / 3 LOW / 3 INFO, `openHighMedium=12`
**Verdict:** `D0_V4_4_0_AUDIT_FINDINGS_OPEN` — **D0 is NOT implementation-ready.**

## Counts

| | HIGH | MEDIUM | LOW | INFO |
|---|---:|---:|---:|---:|
| Previous open | 5 | 7 | 3 | 3 |
| Closed by remediation | 1 (H-04) | 1 (M-02) | 0 | 2 (I-01, I-02) |
| **Remaining** | **3** | **7** | **5** | **1 limitation** |

**openHighMedium = 10** (3 HIGH + 7 MEDIUM), openLow = 5, openInfo = 1. Prior findings: 4 FIXED, 10 PARTIALLY_FIXED, 4 OPEN (incl. I-03 limitation). Two new LOW findings (L-04, L-05) were added.

## Remaining HIGH (3)

- **AUD-H-02 — Semantic DTO typing still incomplete.** `countDTO`, `authorizedFields: array<string>` and `DRIVER_TRIP_READ` were fixed, but **25 pure `$ref` aliases to `ReadDTO` remain** (assignment, audit, capability, case, contactSummary, customerOrder, deviceSummary, employee, importPreview, layout, lead, order, pick, policySummary, productPublic, report, sessionSummary, simulation, stepSummary, supplier, task, ticket, timeline, visibleMessage, workflow). They are used in 28 op positions; **29/201 success schemas transitively reference `ReadDTO`**, which exposes only id/state/version/updatedAt/authorizedFields/relatedRefs. Six success responses still have `items:{type:'object'}` arrays (FLEET_VEHICLES, FLEET_HISTORY, DELIVERY_ROUTE_READ, CATALOG_PART_SEARCH, WHOLESALER_CARD, ILLIQUID_REPORT) and 8 success ops contain free-form objects. `DRIVER_TRIP_READ` now returns generic `ReadDTO`, not a trip DTO.
- **AUD-H-03 — Guard bindings remain aggregate-level metadata (unchanged).** 331 transitions / 53 aggregates; 8 of 11 binding fields are single constants; `ruleRefs`/`policyRefs` are identical across all transitions of each aggregate (0/53 aggregates have >1 set; 51 have >1 transition); no typed evidence/actor/approval/step-up fields. **255/331 transitions cite at least one of 11 pending `BR-ALG-*` rules** (`complete_typed_rule_pending:true`); 44 transitions in 9 aggregates have no approved-baseline rule. `State_Machines.status` still says full typed guard/tx review pending.
- **AUD-H-05 — Validator still largely self-attests.** Only D0-API-01 gained narrow independent checks; D0-DATA-01 reads self-reported `data.validation` (does not parse SQL), contrary to `D0_STATUS` round 17. **Mutation test on an isolated copy:** blanked all 240 event payload schemas, set all FSM ruleRefs/policyRefs to nonexistent IDs, emptied acceptance cases, corrupted trace status/gaps, deleted `0006` SQL and set all 201 per-op security to `[{wrongScheme:[]}]` — validator still returned **15/16 PASS**, only D0-AUDIT-01 failing. D0-AUDIT-01 still reads the superseded prior audit (`openHighMedium=12`), not this re-audit.

## Remaining MEDIUM (7)

- **AUD-H-01 (downgraded from HIGH) — Auth contract incomplete.** bearerAuth scheme, global+per-op security, servers, 114/114 `id` path params as uuid, query styles and common error codes are added. Still missing: machine-readable scopes/roles (only 195 distinct prose `x-actor-scope` values; bearerAuth has no scopes), 429, content/Error schema on all 1407 common 4xx/5xx responses, and OpenAPI-linter/auth-matrix evidence. Protocol-level authentication gap is closed; fine-grained authz remains prose.
- **AUD-M-01 — Event envelope residual.** Required fields/payload/`payloadRequired` and producer `anyOf` clauses are fixed (240/240 compile; **681/681 real tuples accepted, 0/3145 invalid combinations**). Still: contract envelope allows optional `actorId` that the `eventEnvelope` DTO forbids; no meta-schema ties `eventType` to `payloadSchema`; shared event types have deduplicated clauses with no aggregate discriminator (no `aggregateType` in envelope).
- **AUD-M-03 — Error mapping still disconnected.** 400/401/403/404/409/422/503 keys on 201/201 ops, but **all 1407 are description-only** (only `default` has Error schema); 0/201 mention a catalog code; 0/201 declare 429; catalog status still says HTTP mapping requires D0.5 confirmation; only 2/56 errors have descriptions; `httpStatus` still 403/404/409/422 only; `Error.code` unconstrained, `details` untyped.
- **AUD-M-04 — `coverageComplete:true` still structural only.** 33 aggregate-root tables keep `state varchar(48)` + untyped `attributes jsonb`; no state CHECK/enum or attribute JSON Schema. Caveat now names AUD-M-04 but flag and D0-DATA-01 unchanged.
- **AUD-M-05 — Trace status fixed, gap metric still narrow.** 0/4370 acceptance cases mention `BR-*`; only 26 reference cases carry a `ruleRef` and those are DT IDs (9/21 tables; 12 tables unreferenced); 0/210 backlog tasks mention BR/DT; no rule/table/guard/error/data/acceptance integrity check; trace MD heading still "(D0.7 initial)".
- **AUD-M-06 — Oracles still inline JS self-tests.** All 26 ruleRefs now resolve to existing approved tables, but expected values remain hard-coded in JS lambdas with different inputs from the DT input schema; only 9/21 tables covered; **4344/4370 cases NOT_EXECUTED** (4332 implementation + 12 RAdAC); 2455 state cases use only 2 expected values; 1234/1778 API cases share one generic expected string; 0 RAdAC executed.
- **AUD-M-07 — A0–A3 matrix published but not bound.** `AUTERRA_Risk_Matrix_v4.4.0.json` defines A0–A3, non-waivable A2/A3 flags, high-risk action tokens and bindingAcceptance; `Launch_Profile.json` references it and the adaptive gate is NOT_SATISFIED. But the matrix is not referenced/encoded in `Policy_Values`, `Decision_Tables` or typed guards; action→class mapping is examples-only (not deterministic for 331 transitions/201 ops); RADAC-ACC-11 remains NOT_EXECUTED; no explicit signoff block; Launch Profile MD omits the matrix. `D0_STATUS`'s "AUD-M-07 fixed" overstates.

## Remaining LOW (5)

- **AUD-L-01** `adaptiveExpansion.allowed=true` on all 17 policies; enabled=false, no ceilings/bounds, runtime gated off.
- **AUD-L-02** Per-op tags added (34); still 0 examples, no top-level tags, summaries = operationId, descriptions = raw guard prose.
- **AUD-L-03** Shipped oracle metadata **regressed** to `4.4.0-draft` / "PROPOSED ... owner signature required" despite approved baseline; trace MD heading still "initial".
- **AUD-L-04 (new)** Stale RLS prose after 0006: `0004:42-46` still lists 13 "tenant-global" exceptions and defers the contract beyond D0 exit; `Data_Model.md:3` says "49 RLS" and its DDL list at :5 omits 0006; `Data_Model.json:14` says "not yet applied".
- **AUD-L-05 (new)** `D0_STATUS` overstates closure: M-01 and M-07 marked "fixed"; round 17 claims D0-DATA-01 recomputes RLS 63/63 (it does not).

## Closed by remediation

- **AUD-H-04 — FIXED (DDL level).** Independent parse of 0001–0006: 63 tables; **63 tenant_id NOT NULL** (49 inline + 14 ALTER in `0006`); 16 (0004) + 14 (0006) + 33 (0005) = **63 policies, all ENABLE+FORCE RLS**; 504 dictionary columns; 63 `tenant_id uuid NOT NULL`; `rlsPolicies=63`, `tenantTablesWithoutRls=0`. Recorded PG 18.4 clean apply exit 0 was not re-executed. Stale docs tracked as L-04; cross-tenant tests/validator recomputation remain under I-03/H-05.
- **AUD-M-02 — FIXED.** Duplicate GET query IDs removed; body IDs removed from OP_RECONCILE/CAPABILITY_ACTIVATE; 0 body fields duplicate path IDs; 81/81 query params styled (`form`/`deepObject`, explode true); 114/114 `id` path params uuid (4 other path params are non-ID tokens). No dedicated parameter tests added (see M-06).
- **AUD-I-01 / AUD-I-02 — confirmed.** Directive fidelity holds (17/17 signed, all in scope, adaptive runtime off, RAdAC+rollback gated, no fabricated countersignatures). Independently reproduced: 57/57 components, 350/350 request+success schemas and 199 parameter schemas compile (AJV 2020-12, 0 errors); 240/240 payloads compile; 331 producers ↔ 681 tuples with 0 mismatch; 63 tables/63 RLS; 37 rules/21 tables/17 policies; 26/26 oracle cases pass as standalone checks.

## Method & limitations

Read-only review of `artifacts/normative-v4.4.0/release` at commit `db30b7d`; node/JSON/AJV analysis; validator and oracle run only on isolated temp copies. **No product/normative files were modified**; `AUTERRA_Validation_v4.4.0.json` SHA-256 unchanged (`98BAD0B3…B2130`). No PostgreSQL/psql re-execution, no cross-tenant deny test, no product/runtime acceptance, no OpenAPI 3.1 linter run (hand-coded structural checks + AJV only). This is a specification audit; DB/RLS claims are static plus recorded evidence. With openHighMedium=10, D0-AUDIT-01 remains FAIL and D0 remains NOT implementation-ready.

**Verdict: `D0_V4_4_0_AUDIT_FINDINGS_OPEN`.**
