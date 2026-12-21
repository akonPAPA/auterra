# D0 status

Обновлено: 2026-12-21 после решения пользователя `ADAPTIVE_SAFE_AUTONOMY — APPROVE_WITH_CHANGES`.

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: **RESOLVED_BASELINE_APPROVED_WITH_CHANGES**. Все 17 политик APPROVED как fail-closed минимум по прямому указанию пользователя; `signedValues: 17`; все возможности IN_SCOPE, ничего не откладывается. Формальные подписи других ролей не подделывались.
- Launch Profile: **APPROVED_WITH_CHANGES** — [AUTERRA_Launch_Profile_v4.4.0.md](AUTERRA_Launch_Profile_v4.4.0.md). Адаптивное расширение TTL/лимитов/step-up разрешено только после реализации и приёмки RAdAC контекстного скоринга и мгновенного отката к базовым значениям. До этого runtime expansion OFF, действует baseline. A2/A3 и high-risk approvals не отменяются.
- D0.2 domain model / rules / decision tables: 47 owner groups, 53 aggregates, 25 algorithms, 37 business rules (25/25 algorithms), 21 decision tables covering all POL01–POL17. Policy-dependent rules/tables now APPROVED baseline; 11 algorithm-contract rules still need typed domain expansion.
- D0.3 FSM/events/errors: 53 FSM, 331/331 transitions bound `RULE_BOUND_V1`; 240/240 event payload schemas **TYPED_V1_COMPLETE** using thin notification pattern (`action/fromState/toState/reason`; consumers fetch authoritative aggregate state by id/version; no extra fields allowed), AJV-compiled 0 errors; 56 error codes.
- D0.4 data model: structural coverage complete — 63 tables in 0001–0005 (30 dedicated + 33 aggregate-root), 49 FORCE RLS policies, 490-column typed dictionary; all 53 FSM aggregates mapped; clean PostgreSQL 18.4 apply PASS; `coverageComplete:true`. Caveat: the 33 new aggregate roots store domain fields in `attributes jsonb`; their attribute shapes are governed by business contracts, not yet separate JSON Schemas.
- D0.5 API contracts: **D0_5_API_CONTRACTS_READY** — all 201 ops typed in OpenAPI 3.1; 32 remaining prose ops normalized via explicit overrides; 0 prose, 0 placeholders, 0 unresolved type names; 57/57 components and 350/350 operation schemas AJV-compiled with validateFormats=false (structural compile; independent semantic audit still required).
- D0.6 acceptance spec: **D0_ACCEPTANCE_READY** for implementation — 4370 cases: 26 reference-oracle PASS, 2455 state (given/when/then normalized), 1778 API, 62 fault, 37 freeze, 12 RAdAC declared. Product/RAdAC/inherited vectors remain NOT_EXECUTED until implementation; this is not runtime acceptance.
- D0.7 traceability: blockingGaps=**0** (0 tasks, 0 events, 0 algorithm gaps, 0 unresolved API ops). Backlog v4.4 created; implementation statuses remain todo.
- Validator: `D0_NOT_READY` — **15/16 PASS, 1 blocking FAIL** (only independent audit / v4.4.0 release pending).
- D0.8 independent audit/release: pending.

Продуктовый код не изменялся. Runtime adaptive expansion is NOT enabled; only baseline rules are approved for implementation.
