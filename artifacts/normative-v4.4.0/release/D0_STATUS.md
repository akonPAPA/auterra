# D0 status

Обновлено: 2026-12-21 после решения пользователя `ADAPTIVE_SAFE_AUTONOMY — APPROVE_WITH_CHANGES`.

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: **RESOLVED_BASELINE_APPROVED_WITH_CHANGES**. Все 17 политик APPROVED как fail-closed минимум по прямому указанию пользователя; `signedValues: 17`; все возможности IN_SCOPE, ничего не откладывается. Формальные подписи других ролей не подделывались.
- Launch Profile: **APPROVED_WITH_CHANGES** — [AUTERRA_Launch_Profile_v4.4.0.md](AUTERRA_Launch_Profile_v4.4.0.md). Адаптивное расширение TTL/лимитов/step-up разрешено только после реализации и приёмки RAdAC контекстного скоринга и мгновенного отката к базовым значениям. До этого runtime expansion OFF, действует baseline. A2/A3 и high-risk approvals не отменяются.
- D0.2 domain model / rules / decision tables: 47 owner groups, 53 aggregates, 25 algorithms, 37 business rules (25/25 algorithms), 21 decision tables covering all POL01–POL17. Policy-dependent rules/tables now APPROVED baseline; 11 algorithm-contract rules still need typed domain expansion.
- D0.3 FSM/events/errors: 53 FSM, 331/331 transitions bound `RULE_BOUND_V1` to rule refs, policy refs, server-side authorization/version/default-deny metadata; 240/240 event transition payload schemas (`action/fromState/toState/reason`) generated and AJV-compiled (0 errors) — domain-specific payload fields still pending; 56 error codes.
- D0.4 data model: 30 tables + 16 FORCE RLS policies validated on PostgreSQL 18.4; typed column dictionary extracted (259 columns, `AUTERRA_Data_Dictionary_v4.4.0.json`); coverageComplete=false — aggregate-to-table mapping and tenant-global exception ownership pending.
- D0.5 API contracts: DRAFT — 201 ops mapped to OpenAPI 3.1; after primitive/array normalization: 73 prose-unresolved, 62 operations with DTO placeholders, 53 unresolved domain type names; 56 component schemas; validation.valid=false.
- D0.6 acceptance spec: **D0_ACCEPTANCE_READY** for implementation — 4370 cases: 26 reference-oracle PASS, 2455 state (given/when/then normalized), 1778 API, 62 fault, 37 freeze, 12 RAdAC declared. Product/RAdAC/inherited vectors remain NOT_EXECUTED until implementation; this is not runtime acceptance.
- D0.7 traceability: blockingGaps=**313** (0 tasks without spec refs — all 210 populated from existing scenario/use-case/algorithm references; 240 events still lacking complete domain payload schemas; 73 unresolved API operations; algorithm gaps 0). Backlog v4.4 created; implementation statuses remain todo.
- Validator: `D0_NOT_READY` — **11/16 PASS, 5 blocking FAIL** (pending: complete domain event payload schemas, data completeness, API normalization, traceability, independent audit).
- D0.8 independent audit/release: pending.

Продуктовый код не изменялся. Runtime adaptive expansion is NOT enabled; only baseline rules are approved for implementation.
