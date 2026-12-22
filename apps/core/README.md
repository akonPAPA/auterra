# AUTERRA Business Core — G2-A foundation slice

This is the first, deliberately small, executable slice of G2-A. It is **not** full G2 acceptance:
IAM/OIDC/MFA, Java module boundaries/ArchUnit, full CRM/order/reservation/ERP flows and migrations
still have to be implemented.

Implemented and tested against a real PostgreSQL 18.4 database:

- `ApprovalService.consume` — `SELECT ... FOR UPDATE` and atomic transition `AVAILABLE → CONSUMED`;
  concurrent callers: exactly one winner. Rollback returns approval to `AVAILABLE`.
- `CreditService.placeOrder` — row-locked credit account; concurrent orders 70 + 70 against limit 100
  admit exactly one, second returns `null`; used balance remains 70.
- Idempotent replay by `idempotency_key` returns the same order without a second balance update/outbox event.
- Stale authorization epoch blocks the command.
- Each accepted order writes `core_outbox` in the same local transaction; rejected/replayed orders do not.
- `SyntheticErpAdapter` — synthetic reservation authority only (no real 1C connection): retry with the
  same idempotency key after an unknown result returns the same reservation; concurrent same-key
  requests create one reservation.
- `OutboxService` — two concurrent workers claim disjoint due events via `FOR UPDATE SKIP LOCKED`;
  only the worker holding the claim can acknowledge it; repeated claim by the same worker does not
  return already actively claimed rows again.
- `InboxService.processOnce` — duplicate delivery of the same `(consumer, message_id)` causes one
  local effect; the effect and the inbox marker share a transaction.
- `IdempotencyService.execute` — scope-isolated `(scope, key)` with request-hash conflict detection;
  replay returns the canonical stored JSON response, concurrent same-key action runs once.
- `InventoryService.reserve` — local stock row lock; two concurrent buyers cannot reserve the same
  last unit; replay with the same key returns the same reservation without a second decrement.
  This is a local G2-A invariant, not a live 1C stock authority.
- Expired outbox claim can be reclaimed by another worker; the expired owner is fenced from acknowledging.
  A failed inbox business effect rolls back its inbox marker, so redelivery can be processed.
- `AuthorizationService` — Core-owned grants independent of IdP realm roles: explicit grant/revoke,
  epoch mismatch denial, revoked grant denial, required fresh step-up. It is a policy primitive,
  not a complete OIDC/MFA login integration.
- `ArchitectureGuardTest` (ArchUnit 1.4.1) — baseline rules: Core classes must not depend on JPA/Hibernate/jOOQ
  or on Spring Web/Servlet classes, nor on Node commerce/storefront packages. These are the first boundary
  guards, not full module isolation proof yet.
- **WorkerEngine (G2-A extension slice)** — bounded IO and CPU worker pools, per-pool bounded
  priority lanes (HIGH/NORMAL/LOW), single-flight + result cache keyed by access scope,
  handler version, input hash and idempotency key, invalidation by input/scope/all, bounded
  retries with scheduler, dead-letter accounting, per-task timeout/interrupt and metrics
  (submitted/coalesced/completed/failed/retried/dead-letter, queue sizes, threads, used/max
  memory, load average). Explicit `BackpressureException` when a lane is full. **In-process
  only:** durable outbox/inbox/idempotency remain separate Core services and must wrap work
  that needs crash recovery; no cross-process metrics sink yet. 6 unit tests.

## Run integration tests

Requires Java 21, Maven 3.9+, PostgreSQL with a dedicated test database (schema is created by
`src/main/resources/schema.sql`; do not point tests at a shared/production database).

```powershell
$env:AUTERRA_TEST_DB_URL='jdbc:postgresql://127.0.0.1:55432/auterra_core_test'
$env:AUTERRA_TEST_DB_USER='auterra'
$env:AUTERRA_TEST_DB_PASSWORD='<local-lab-password>'
mvn -q test
```

Verified on 19.12.2026: **20 integration tests + 3 ArchUnit rules, 0 failures, 0 errors**
(Spring Boot 3.5.15, PostgreSQL 18.4, ArchUnit 1.4.1).
Evidence: [surefire report](../../artifacts/g2a/core-foundation/).
