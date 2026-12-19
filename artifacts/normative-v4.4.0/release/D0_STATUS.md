# D0 status

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: DRAFT published, 17 OPEN_AWAITING_OWNER; no SIGNED values.
- D0.2 domain model / rules / decision tables: first tranche DONE — 47 owner groups, 53 aggregates, 25 algorithms, 26 business rules, 21 decision tables covering all POL01–POL17.
- D0.3 FSM/events/errors: initial derivation DONE — 53 FSM with policy bindings, 331 transitions, 240 event names with envelope, 54 error codes. Typed per-transition guard bindings and payload schemas pending D0.5.
- D0.4 data model: foundation tranche DONE — 11 tables reference DDL validated on PostgreSQL 18.4, append-only audit trigger PASS; remaining domain tables/RLS pending.
- D0.5 API contracts: INITIAL DRAFT — OpenAPI 3.1 generated for all 201 logical operations (194 paths, 69 component schemas). NOT valid for implementation yet: 73 operations with prose-unparsed input/output, 92 operations with logical DTO placeholders, 66 unresolved type names. validation.valid=false.
- D0.7 validator: tools/validate-d0.cjs baseline active; see AUTERRA_Validation_v4.4.0.json.
- D0.6, D0.8: pending.

Product code was not changed. Policy-dependent rules remain PROPOSED and inactive until owner signoff.
