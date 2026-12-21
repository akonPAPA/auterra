# AUTERRA D0 v4.4.0 — Independent Audit

**Auditor:** d0-auditor-2 (independent subagent)  
**Reviewed:** 2026-12-21  
**Verdict:** `D0_V4_4_0_AUDIT_FINDINGS_OPEN`  
**Open findings:** 5 HIGH, 7 MEDIUM, 3 LOW, 3 INFO (`openHighMedium = 12`)

**Scope:** Implementation-readiness specifications under `artifacts/normative-v4.4.0/release`: Launch Profile, Policy Values, Decision Pack, Business Rules, Decision Tables, State Machines, Event Contracts, Error Catalog, API Contracts, OpenAPI, logical DTOs, API overrides, Data Model, Data Dictionary, SQL 0001–0005, Acceptance Spec, Reference Oracles, Traceability, Validation, D0_STATUS, and the four named tools (plus supporting generators read for provenance). No product/runtime acceptance is claimed.

**Method:** Static independent review plus read-only node/json queries; independent AJV 2020-12 compile; FSM-to-event cross-check; static SQL table/RLS/tenant-column parse. PostgreSQL DDL was not re-executed. The final tree differs from HEAD only by the two audit files.

## Validator snapshot

`node artifacts/normative-v4.4.0/tools/validate-d0.cjs` (actual path; there is no root `tools/` directory):

- `D0_NOT_READY`, 15/16 PASS, only `D0-AUDIT-01` FAIL (audit missing at run time).
- The validator trusts many generator-written fields; see **AUD-H-05**. It would still be 15/16 with AUD-H-01..H-04 open.
- The validator rewrites `AUTERRA_Validation_v4.4.0.json`; that side effect was reverted to HEAD. With this audit present and `openHighMedium=12`, `D0-AUDIT-01` must remain FAIL.

## Bottom line

The **user directive is faithfully recorded at the policy/scope level**: 17/17 POLs approved as fail-closed baseline, all capabilities IN_SCOPE, nothing postponed, runtime adaptive expansion OFF, RAdAC contextual scoring + instant rollback required before any expansion, and A2/A3/high-risk approvals stated as non-waived. The thin event payload design and structural schema compilation are internally consistent.

D0 is **not implementation-ready**. Authorization is absent from the OpenAPI contract; 26 of 54 DTOs are aliases to a generic `ReadDTO` (including `countDTO`); FSM guards are aggregate-level metadata carried partly by rules explicitly marked as pending; 14/63 tables lack RLS and the DDL says their isolation contract must be finalized before D0 exit; the 15/16 validator is largely self-attestation. Medium findings add event-envelope contradictions, GET/path parameter errors, disconnected error mapping, jsonb-only aggregate roots, stale/narrow traceability, non-executable acceptance evidence, and undefined A2/A3 classes.

## Directive fidelity checks

| Directive element | Finding |
|---|---|
| All POL01–POL17 baselines accepted as fail-closed minimum | PASS — 17/17 `signedValues` at `APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE`; all 17 decisions resolved `APPROVED_WITH_CHANGES_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE` |
| All capabilities IN_SCOPE, nothing postponed | PASS at scope level — `allCapabilitiesInScope:true`, `postponedCapabilities:[]`; backlog includes restricted capabilities (e.g. FLT03 live map, TASK06 workload, AUD20 CCTV evidence). Baseline runtime denials are fail-closed restrictions, not postponement |
| Adaptive TTL/limits/step-up only after RAdAC + instant rollback | PASS — `enabledAtRuntimeUntilPrerequisitesAccepted:false`, `radac.requiredBeforeAnyExpansion:true`, `instantRollback.requiredBeforeAnyExpansion:true`, activation gate `NOT_SATISFIED_PENDING_IMPLEMENTATION`; RADAC-ACC-01..12 declared |
| A2/A3 high-risk approvals not waived | PARTIAL — stated in Launch Profile Markdown only; no A0–A3 classification/risk matrix exists, no machine-readable binding, RADAC-ACC-11 not executed (**AUD-M-07**) |
| No fabricated role signatures | PASS — recorded as `USER_DIRECTIVE_IN_SESSION`; artifacts explicitly say formal role countersignatures were not fabricated |
| Implementable baseline | NOT MET — pending BR-ALG rules/guards (**AUD-H-03**), undefined A2/A3 (**AUD-M-07**) |

## HIGH findings

### AUD-H-01 — OpenAPI has no security scheme, security requirements or servers
**Evidence:** `contracts/openapi/openapi_v4.4.0.json` has no `security`, no `components.securitySchemes`, no `servers`, no `tags`; 0/201 operations declare `security` or any non-2xx response. Scope is prose in `x-actor-scope`/guard; all 118 path parameters are untyped strings. D0-API-01 passes from `validation.valid` written by `build-d0-openapi.cjs:114-120`.
**Impact:** generated clients cannot select auth/scopes or handle 401/403; authorization is not enforceable from the contract.
**Required fix:** define OIDC bearer/actor `securitySchemes`, global + per-operation `security`, machine-readable scope/role mapping, servers, 401/403/404/409/422/429 responses, uuid path params; validate with an OpenAPI 3.1 linter and auth-matrix tests.

### AUD-H-02 — DTO typing incomplete: 26 aliases to generic ReadDTO, semantic mismatches, untyped override objects
**Evidence:** 54 DTO types; 26 `$ref` to `ReadDTO` (assignment, audit, capability, case, contactSummary, countDTO, customerOrder, deviceSummary, employee, importPreview, layout, lead, order, pick, policySummary, productPublic, report, sessionSummary, simulation, stepSummary, supplier, task, ticket, timeline, visibleMessage, workflow). `ReadDTO.authorizedFields` is free-form `{type:'object'}` (`logical_dtos:24-27`). 28/201 success responses rely on these aliases; `countDTO` used as `IMPORT_PREVIEW.summary` resolves to `ReadDTO` (`logical_dtos:1116-1118`). 7 override success schemas use `items:{type:'object'}` arrays (FLEET_VEHICLES, FLEET_HISTORY, DELIVERY_ROUTE_READ, CATALOG_PART_SEARCH, WHOLESALER_CARD, ILLIQUID_REPORT, DRIVER_TRIP_READ); 9 responses contain free-form `{}` objects; `DRIVER_TRIP_READ` returns a paginated `items` snapshot for a single trip.
**Impact:** no field-level contract for core entities; "0 unresolved type names" is syntactic only.
**Required fix:** concrete per-operation DTOs (numeric `countDTO`, safe `productPublic`, order/ticket/lead/task/contact/summary types), typed `authorizedFields` per projection or a projection schema registry, typed array items/free-form objects, correct `DRIVER_TRIP_READ`; add field-level contract tests.

### AUD-H-03 — RULE_BOUND_V1 is aggregate-level metadata, not a typed transition guard contract; pending BR-ALG rules carry it
**Evidence:** 331/331 transitions carry `RULE_BOUND_V1`, but `ruleRefs` are computed once per aggregate from `formal_algorithm_ids` (`bind-d0-guards.cjs:6-12`) and are identical across all transitions in 53/53 aggregates (47 distinct sets; 51 aggregates have >1 transition). 8 of 11 binding fields are constants across all 331 transitions; `guardText` is free text. 255/331 transitions reference at least one of 11 `BR-ALG-*` rules with `complete_typed_rule_pending:true` (`Business_Rules:890-892`). 9 aggregates / 44 transitions (ticket, purchase, channel_delivery, row_acceptance, product_media, demand_batch, video_evidence, regulation, audio_review) have no approved-baseline rule in `ruleRefs`; e.g. ticket uses only `BR-ALG-A07/A18`. `State_Machines:4` says "Full typed guard/tx review pending D0.3 completion"; `D0_STATUS:8` admits 11 rules need typed expansion.
**Impact:** guards cannot be implemented or tested from the contract; refund/credit/admin-grant/high-risk transitions are indistinguishable from routine ones except by prose; 255 transitions rest partly on pending rules.
**Required fix:** typed per-transition guard schema (evidence + types, actor predicate, state/version, step-up/approval incl. A2/A3, failure code), transition-specific bindings, convert BR-ALG rules or mark D0-blocking, validate every ref resolves to an approved rule.

### AUD-H-04 — 14/63 tables have no RLS; SQL says isolation must be finalized before D0 exit
**Evidence:** `contracts/sql/0004_tenant_rls.sql:42-46` says 13 "tenant-global reference/control tables without tenant_id" have an isolation contract that "must be finalized before D0 exit; do not expose them directly to untrusted SQL roles." Static parse of 0001–0005: 63 `CREATE TABLE`, 49 `ENABLE/FORCE RLS`, 14 tables without RLS: `core.command_idempotency`, `core.outbox`, `core.inbox`, `access.business_grant`, `approvals.approval`, `inventory.stock_item`, `inventory.reservation`, `integration.synthetic_erp_reservation`, `audit.audit_log`, `catalog.price_rule`, `catalog.quote_line`, `payments.allocation`, `payments.refund_operation`, `settings.policy_value`. None of the 14 has `tenant_id`; the comment omits `integration.synthetic_erp_reservation`. `Data_Model.validation` claims 49 RLS and `coverageComplete:true`; D0-DATA-01 passes by trusting it.
**Impact:** money/stock/reservation/approval/audit/idempotency tables are not tenant-isolated; D0.4's own exit condition is unmet.
**Required fix:** add `tenant_id` + FORCE RLS to tenant-owned tables; explicit DB-enforced global contracts for genuinely global tables; reconcile 13 vs 14; rerun clean PostgreSQL + cross-tenant deny tests; make validator count RLS; remove the D0.4-complete/coverageComplete claims until closed.

### AUD-H-05 — The 15/16 validator is largely self-attestation and does not establish D0 readiness
**Evidence:** D0-API-01 trusts generator-written `api.validation.valid` (`build-d0-openapi.cjs:114-120`; `syntaxValid` hard-coded true); D0-DATA-01 trusts `data.validation.exitCode`/`coverageComplete` (hard-coded in `update-d0-data-final.cjs:29-30`); D0-EVENT-01 counts `schemaStatus=='TYPED_V1_COMPLETE'` set by `mark-thin-events.cjs:4-15`; D0-FSM-01 checks only presence of constants; D0-TRACE-01 checks `blockingGaps===0` while the artifact status says `D0_7_INITIAL_DRAFT_INCOMPLETE`; D0-ACC-01 checks only status; D0-RULE-02 only rejects `/PROPOSED/` and accepts pending typed rules; D0-DT-01 checks array length; D0-ERROR-01 checks one-direction subset. Genuine checks exist (baseline SHA-256, rule-ID uniqueness, cross-refs), but completeness gates are self-reported.
**Impact:** 15/16 and "only independent audit pending" overstate readiness; the gate would have stayed green with H-01..H-04 open.
**Required fix:** make the validator independently verify compile, OpenAPI security/errors, DTO refs/fields, transition-specific guards + approved rules, FSM/event tuples, RLS coverage, trace status/refs and acceptance execution counts; stop treating generator booleans as authoritative.

## MEDIUM findings

### AUD-M-01 — Event envelope conflicts with `eventEnvelope` DTO; `payload` optional; `payloadRequired` names the wrong fields; tuples under-constrained
**Evidence:** Event contract envelope requires `eventId,eventType,occurredAt,aggregateType,aggregateId,aggregateVersion,correlationId,actorId` and **not** `payload` (`Event_Contracts:5-17`). `logical_dtos.eventEnvelope` requires `eventId,eventType,schemaVersion,aggregateId,aggregateVersion,occurredAt,sourceModule,correlationId,payload,classification,companyId` and has no `actorId/aggregateType` (`logical_dtos:785-797`). All 240 events have `payloadRequired` = envelope IDs, while `payloadSchema.required` = `action,fromState,toState`; 0/240 match. across the 240 events the independent enums accept 3145 tuples vs 331 real transitions (32 events have multiple producers); e.g. `access.granted` accepts `{action:'activate',fromState:'SUSPENDED',toState:'ACTIVE'}`. Positive: thin payloads cover all 331 transitions exactly (240 events, 0 missing/unused/mismatch), only the 5 allowed fields, `additionalProperties:false`, 240/240 AJV compile.
**Impact:** two incompatible wire envelopes; payload can be omitted; invalid transition combinations validate; tenant/classification metadata lost.
**Required fix:** one canonical envelope aligned with the DTO; require `payload`; fix `payloadRequired`; represent producer tuples as `oneOf`; tie `eventType` to payload schema.

### AUD-M-02 — GET parameter placement wrong; object query params have no serialization style
**Evidence:** `DELIVERY_STATUS_READ` GET `/v1/logistics/deliveries/{id}/tracking` has path `id` plus required query `delivery_id` (`openapi:14462-14475`); `DELIVERY_ROUTE_READ` requires query `trip_id` with path `id` (`openapi:14570`); `METRIC_QUERY` GET requires query `metric_revision` and object `typed_parameters` (`openapi:7477-7482`); `FLEET_VEHICLES` has object `filters` in query; 0/83 query params declare style/explode; 118 path params untyped. `OP_RECONCILE` requires body `op_id` + path `{id}`; `CAPABILITY_ACTIVATE` requires body `capability_id` + path `{id}`. Generator turns every GET input property into query and skips only names equal to path placeholders (`build-d0-openapi.cjs:94-99`).
**Impact:** duplicate identifiers and undefined object serialization; typed-path inconsistency; client/server mismatch.
**Required fix:** derive id from path, remove duplicates, deepObject or POST for complex filters, uuid path types, explicit equality rule for body/path ids, parameter tests.

### AUD-M-03 — Error catalog disconnected from API responses; HTTP/retry mapping unconfirmed
**Evidence:** 201/201 operations have only success (199×200, 2×202) + generic `default` Error; 0 have 4xx/5xx; 0 mention any of the 56 catalog codes. `Error_Catalog:4` still says "HTTP mapping requires D0.5 confirmation"; 54/56 errors lack descriptions; `httpStatus` derived heuristically (`build-d0-fsm-events.cjs:68`, only 403/404/409/422). OpenAPI `Error.code` is a plain string, `details` untyped.
**Impact:** clients cannot know expected errors/status/retry; D0.5 did not confirm mapping.
**Required fix:** freeze 56-code HTTP/retry map; add operation-specific error responses referencing Error; enum/pattern + descriptions; remove stale status; validate coverage.

### AUD-M-04 — `coverageComplete:true` is structural only; 33/53 aggregate roots use untyped `attributes jsonb`
**Evidence:** `0005_aggregate_roots.sql:1-44` defines 33 tables with only id, tenant_id, state varchar(48), version, attributes jsonb, timestamps; no state CHECK/enum, no domain columns, no attribute JSON Schemas. `Data_Model.validation` records `genericAttributeAggregateRoots:33` and `coverageComplete:true`, with a caveat that attribute shapes are not separate JSON Schemas (`Data_Model:444-452`). The 490 typed dictionary columns are physical only; D0-DATA-01 uses `coverageComplete`.
**Impact:** for 33/53 aggregates the DB cannot enforce domain types, required fields or states; only application code can. Acceptable only as an explicitly accepted structural-reference caveat, not semantic coverage.
**Required fix:** rename to `structuralCoverageComplete` and mark semantic coverage pending, or add per-aggregate attribute schemas/state CHECKs; align status/validator.

### AUD-M-05 — Traceability contradicts itself; zero-gap metric is narrow and self-referential
**Evidence:** `Traceability:4-6` says `D0_7_INITIAL_DRAFT_INCOMPLETE` and "blocking gaps count is intentionally non-zero until D0 closure", but `blockingGaps=0` (line 25) and all four gap counters are 0; `D0_STATUS:13` calls D0.7 done. `build-d0-trace.cjs:44-45` hard-codes the status/note. `blockingGaps` = algorithm coverage + task spec refs + event `schemaStatus` + API validity; it does not check rule→table→guard→event→error→data→acceptance links or referenced-ID existence. 0 acceptance cases cite any BR-* rule; only 9/21 table IDs appear (the oracle tables); 0/210 tasks mention a BR/DT ID.
**Impact:** `blockingGaps=0` does not mean end-to-end traceability; the report cannot self-describe as complete.
**Required fix:** emit the real final status, align D0_STATUS, expand gap definition and ID validation, attach rule/table refs to tests/tasks, rerun.

### AUD-M-06 — `D0_ACCEPTANCE_READY` overstates executable acceptance; 26 oracle PASS are hard-coded self-tests
**Evidence:** 4370 cases, 4344 `NOT_EXECUTED` (4332 implementation + 12 RAdAC; `Acceptance:234-243`) — honestly disclosed, not runtime acceptance. 26/26 oracle PASS run inline JS lambdas in `d0-reference-oracles.cjs:10-50` (hard-coded expected values) and never load the Decision Tables; oracle inputs differ from table inputs. Only 9/21 tables referenced. 2455 state cases have only two expected values (1894 `DENY_INVALID_STATE`, 561 `CONDITIONAL_ALLOW`); guards are prose, no true/false variants. 1234/1778 API cases share one generic expected string; only 26 cases have `ruleRef`. RAdAC: 12 declared, 0 executed.
**Impact:** the spec is a catalogue, not executable acceptance; 26 PASS can be mistaken for table verification; D0_ACCEPTANCE_READY overstates behavioural coverage.
**Required fix:** downgrade to draft/ready-for-rewrite, or make cases concrete/executable with guard true/false and RAdAC; make oracles evaluate the actual tables; add ruleRef everywhere; report coverage by rule/table/guard.

### AUD-M-07 — A2/A3 non-waiver is not defined or machine-bound
**Evidence:** only `Launch_Profile.md:33` (also 83/91) states it; `Launch_Profile.json`, `Policy_Values.json` and `Decision_Tables.json` contain no A2/A3 token; Business Rules contains no A2/A3 class definition. `D0_TZ_READINESS_AUDIT_2026-12-21.md:77,179` explicitly listed "which action classes are A0/A1/A2/A3" and an "AI risk matrix" as decisions still required from the user; no matrix exists. State Machines repeats a constant string on all 331 transitions. `RADAC-ACC-11` ("HIGH_RISK_A3 requires step-up/4-eyes") is `DECLARED_NOT_EXECUTED`. `DT-AUTH-HIGH-RISK` lists high-risk classes but does not assign A2/A3.
**Impact:** the explicit approval condition cannot be implemented or tested; an adaptive implementation could waive controls for an unclassified high-risk action.
**Required fix:** publish a signed action/AI risk matrix mapping classes to A0–A3 and step-up/4-eyes; encode it in policies/tables/guards/acceptance; reference from Launch Profile JSON; execute RADAC-ACC-11 before the adaptive gate.

## LOW / INFO

| ID | Severity | Finding |
|---|---|---|
| AUD-L-01 | LOW | `adaptiveExpansion.allowed:true` on all 17 policies, including privacy/release/AI, without policy-specific ceilings; all 17 say typed bounds remain D0.2 work. Enabled=false and no ceilings mean no runtime expansion, so not a directive violation; scope the flag per real adaptive surface. |
| AUD-L-02 | LOW | 0 OpenAPI examples, no `tags`, summaries equal operationId, descriptions are raw guards; binary/SSE/idempotency/error examples missing. |
| AUD-L-03 | LOW | Generator drift: `d0-reference-oracles.cjs:51` writes `4.4.0-draft`/PROPOSED note (unlike shipped `4.4.0`/APPROVED); `build-d0-trace.cjs:44-45` always writes initial-draft/incomplete status. Re-running tools can downgrade released artifacts. |
| AUD-I-01 | INFO | Directive fidelity at policy/scope level is PASS: 17/17 signed fail-closed baselines, all capabilities in scope, nothing postponed, runtime adaptive expansion OFF, RAdAC + rollback gating, RADAC-01..12 declared, role signatures not fabricated, restricted capabilities present in backlog. |
| AUD-I-02 | INFO | Verified structural positives: independent AJV compile 57/57 components, 350/350 operation schemas, 240/240 event payloads, 0 errors; 331 transitions ↔ 331 producers across 240 events, 0 mismatches/missing/unused; static SQL 63 tables / 49 RLS. |
| AUD-I-03 | INFO | Scope limits: PostgreSQL clean apply/RLS/audit trigger were not re-executed; validator/oracle tool side effects were reverted to HEAD; no product/runtime acceptance. With this audit present (`openHighMedium=12`), D0-AUDIT-01 remains FAIL and the validator stays 15/16. |

## Verified positives to preserve

- 240 thin transition payloads exactly cover the 331 FSM transitions; only `action/fromState/toState/reasonCode/reason`; `additionalProperties:false`; AJV compile clean.
- All 57 components and 350 operation schemas compile under AJV 2020-12 (`validateFormats=false`); no `PENDING TYPED DTO` placeholders or unresolved type names remain.
- All 53 FSM aggregates map to a table; decision tables exist for all 17 policies; 37 rules have unique IDs, owners, policies and algorithms.
- The policy approval record is transparent about user-directive authority and not fabricating role signatures.

## Not claimed

This audit does not claim runtime or production acceptance. The 26 reference-oracle checks are standalone JS self-tests; 4344/4370 acceptance cases are NOT_EXECUTED. PostgreSQL behaviour, cross-tenant isolation and RAdAC/rollback execution remain to be verified during implementation. Full machine-readable evidence and required fixes are in `AUTERRA_Audit_v4.4.0.json`.
