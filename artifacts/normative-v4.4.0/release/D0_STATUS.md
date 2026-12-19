# D0 status

- D0.0 baseline freeze: DONE.
- D0.1 Decision Pack POL01–POL17: DRAFT published, 17 OPEN_AWAITING_OWNER; no SIGNED values yet.
- D0.2 domain model / rules / decision tables: first tranche DONE — 47 owner groups, 53 aggregates, 25 algorithms, 26 business rules, 21 decision tables covering all POL01–POL17. Domain depth review remains pending before D0 exit.
- D0.3 FSM/events/errors: initial derivation DONE — 53 FSM with policy bindings, 331 transitions, 240 event names with envelope, 54 error codes. Typed per-transition guard binding and payload schemas pending D0.5.
- D0.4 data model: foundation tranche DONE — 11 tables in reference DDL, PostgreSQL 18.4 validation PASS, audit append-only trigger PASS. Remaining domain tables/RLS pending before D0 exit.
- D0.5–D0.8: pending.

Product code was not changed. Policy-dependent rules remain PROPOSED and inactive until owner signoff.
