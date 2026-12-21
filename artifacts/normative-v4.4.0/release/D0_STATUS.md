# D0 status

Обновлено: 2026-12-21 после решения пользователя `ADAPTIVE_SAFE_AUTONOMY — APPROVE_WITH_CHANGES`.

**INDEPENDENT AUDIT COMPLETED — VERDICT: `D0_V4_4_0_AUDIT_FINDINGS_OPEN`.** Auditor `d0-auditor-2` found **5 HIGH, 7 MEDIUM, 3 LOW, 3 INFO**. D0 is **NOT implementation-ready**; the mechanical 15/16 validator result relies on self-attestation and does not override the audit. See [AUTERRA_Audit_v4.4.0.md](AUTERRA_Audit_v4.4.0.md) / [AUTERRA_Audit_v4.4.0.json](AUTERRA_Audit_v4.4.0.json). Remediation in progress: **AUD-H-04 fixed** (0006; all 63 tables now tenant_id + FORCE RLS, re-audit pending). Other HIGH/MEDIUM findings remain open.

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: **RESOLVED_BASELINE_APPROVED_WITH_CHANGES**. Все 17 политик APPROVED как fail-closed минимум по прямому указанию пользователя; `signedValues: 17`; все возможности IN_SCOPE, ничего не откладывается. Формальные подписи других ролей не подделывались.
- Launch Profile: **APPROVED_WITH_CHANGES** — [AUTERRA_Launch_Profile_v4.4.0.md](AUTERRA_Launch_Profile_v4.4.0.md). Адаптивное расширение TTL/лимитов/step-up разрешено только после реализации и приёмки RAdAC контекстного скоринга и мгновенного отката к базовым значениям. До этого runtime expansion OFF, действует baseline. A2/A3 и high-risk approvals не отменяются.
- D0.2 domain model / rules / decision tables: 47 owner groups, 53 aggregates, 25 algorithms, 37 business rules (25/25 algorithms), 21 decision tables covering all POL01–POL17. Policy-dependent rules/tables now APPROVED baseline; 11 algorithm-contract rules still need typed domain expansion.
- D0.3 FSM/events/errors: 53 FSM, 331/331 transitions bound `RULE_BOUND_V1`; 240/240 event payload schemas **TYPED_V1_COMPLETE** using thin notification pattern (`action/fromState/toState/reason`; consumers fetch authoritative aggregate state by id/version; no extra fields allowed), AJV-compiled 0 errors; 56 error codes.
- D0.4 data model: structural coverage — 63 tables in 0001–0006 (30 dedicated + 33 aggregate-root), **63 FORCE RLS policies** (AUD-H-04 fixed), 504-column typed dictionary; all 53 FSM aggregates mapped; PostgreSQL 18.4 apply PASS. Caveat AUD-M-04 remains: 33 aggregate roots store domain fields in `attributes jsonb`, not field-level JSON Schemas; `coverageComplete:true` means structural coverage only.
- D0.5 API contracts: structurally populated OpenAPI for 201 ops, 0 parser placeholders, AJV 57/57 + 350/350 compile. **Audit HIGH findings open:** no security model (AUD-H-01), DTO typing overstated/generic ReadDTO aliases/untyped objects (AUD-H-02), GET parameter placement issues (M-02), error responses disconnected (M-03). Not implementation-ready.
- D0.6 acceptance spec: **D0_ACCEPTANCE_READY** for implementation — 4370 cases: 26 reference-oracle PASS, 2455 state (given/when/then normalized), 1778 API, 62 fault, 37 freeze, 12 RAdAC declared. Product/RAdAC/inherited vectors remain NOT_EXECUTED until implementation; this is not runtime acceptance.
- D0.7 traceability: blockingGaps=**0** (0 tasks, 0 events, 0 algorithm gaps, 0 unresolved API ops). Backlog v4.4 created; implementation statuses remain todo.
- Validator: mechanical **15/16 PASS, 1 blocking FAIL** (D0-AUDIT-01 fails with openHighMedium=12). Audit AUD-H-05 flags validator checks as self-attestation; D0 readiness NOT established.
- D0.8 independent audit: **COMPLETED WITH FINDINGS** — 5 HIGH / 7 MEDIUM / 3 LOW / 3 INFO; remediation and re-audit pending. Final v4.4.0 release NOT issued.

Продуктовый код не изменялся. Runtime adaptive expansion is NOT enabled; only baseline rules are approved for implementation.
