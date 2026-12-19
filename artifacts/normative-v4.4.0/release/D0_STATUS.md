# D0 status

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: DRAFT, 17 OPEN_AWAITING_OWNER; no SIGNED values.
- D0.2 domain model / rules / decision tables: first tranche DONE — 47 owner groups, 53 aggregates, 25 algorithms, 37 business rules (25/25 algorithms covered), 21 decision tables covering all POL01–POL17.
- D0.3 FSM/events/errors: initial derivation DONE — 53 FSM with policy bindings, 331 transitions, 240 events, 55 error codes. Typed guard bindings and payload schemas pending.
- D0.4 data model: 30 tables in three DDL tranches + 0004_tenant_rls.sql: 16 FORCE RLS policies applied and fail-closed without app.tenant_id validated on PostgreSQL 18.4; coverageComplete=false — tenant-global exceptions, full typed dictionary and aggregate-table contract links pending.
- D0.5 API contracts: INITIAL DRAFT — all 201 ops mapped to OpenAPI 3.1; 73 prose-unresolved, 92 with DTO placeholders, 66 unresolved type names; validation.valid=false.
- D0.6 acceptance spec: INITIAL — 26 reference-oracle cases PASS; 4332 inherited design vectors NOT_EXECUTED.
- D0.7 traceability: INITIAL DRAFT — blockingGaps=353 (algorithm gaps 0; 40 tasks without spec refs; 240 events without payload schemas; 73 unresolved API operations).
- D0.8: pending.

Product code was not changed. Policy-dependent rules remain PROPOSED and inactive until owner signoff.
