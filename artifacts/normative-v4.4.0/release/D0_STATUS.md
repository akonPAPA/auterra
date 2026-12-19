# D0 status

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: DRAFT published, 17 OPEN_AWAITING_OWNER; no SIGNED values.
- D0.2 domain model / rules / decision tables: first tranche DONE — 47 owner groups, 53 aggregates, 25 algorithms, 26 business rules, 21 decision tables covering all POL01–POL17.
- D0.3 FSM/events/errors: initial derivation DONE — 53 FSM with policy bindings, 331 transitions, 240 event names with envelope, 54 error codes. Typed guard bindings and payload schemas pending D0.5.
- D0.4 data model: foundation tranche DONE — 11 tables reference DDL validated on PostgreSQL 18.4, append-only audit trigger PASS; remaining domain tables/RLS pending.
- D0.5 API contracts: INITIAL DRAFT — OpenAPI 3.1 for all 201 logical operations (194 paths, 69 schemas), NOT valid: 73 prose-unparsed operations, 92 DTO-placeholder operations, 66 unresolved type names.
- D0.6 acceptance spec: INITIAL DRAFT — 26 reference-oracle cases PASS for proposed deterministic tables (pricing, TTL, expiry race, credit, idempotency, AI, high-risk auth, release); 4332 inherited design vectors still NOT_EXECUTED and not converted.
- D0.7 validator: tools/validate-d0.cjs; status D0_NOT_READY (blocking gaps expected until policies signed and contracts completed).
- D0.8: pending.

Product code was not changed. Policy-dependent rules remain PROPOSED and inactive until owner signoff.
