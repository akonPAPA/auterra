# D0 status

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: DRAFT, 17 OPEN_AWAITING_OWNER; no SIGNED values.
- D0.2 domain model / rules / decision tables: first tranche DONE — 47 owner groups, 53 aggregates, 25 algorithms, 26 business rules, 21 decision tables covering all POL01–POL17.
- D0.3 FSM/events/errors: initial derivation DONE — 53 FSM with policy bindings, 331 transitions, 240 events, 54 error codes. Typed guard bindings and payload schemas pending.
- D0.4 data model: foundation tranche DONE — 11 tables reference DDL validated on PostgreSQL 18.4; remaining domain tables/RLS pending.
- D0.5 API contracts: INITIAL DRAFT — all 201 ops mapped to OpenAPI 3.1; 73 prose-unresolved, 92 with DTO placeholders, 66 unresolved type names; validation.valid=false.
- D0.6 acceptance spec: INITIAL — 26 reference-oracle cases PASS; 4332 inherited design vectors NOT_EXECUTED.
- D0.7 traceability: INITIAL DRAFT — scenarios 173, tasks 210 (170 with specification_refs, 40 gaps), algorithms 25 (all have scenarios/tasks/API; 14 with rules, 11 gaps), events 240 without payload schemas, API draft 73 unresolved. blockingGaps=364.
- D0.8: pending.

Product code was not changed. Policy-dependent rules remain PROPOSED and inactive until owner signoff.
