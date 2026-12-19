# AUTERRA v4.3.2 — G1 Remediation and Release Assessment

**Date:** 19.12.2026. **Status:** G1 remains `PARTIAL_NOT_ACCEPTED` because external gates are still open. B37 dependency gate is closed in the laboratory. Production acceptance is **not** granted.

This document supersedes the v4.3.1 remediation report. The v4.3.1 baseline and its evidence remain unchanged in `evidence-v4.3.1/` and in the original archive.

## 1. B37 dependency closure — verified candidates

| Check | Medusa 2.25.0 | n8n 2.50.16 |
|---|---|---|
| Before: npm audit records | 6 | 123 (36 critical, 28 high, 57 moderate, 2 low) |
| Before: npm ls problems | incompatible peer tree | 103 (93 extraneous, 10 invalid) |
| Final strict install | PASS | PASS; no `--force`, no `--legacy-peer-deps` |
| npm audit after fix | 0 | **0** |
| npm ls --all after fix | PASS | **PASS, 0 problems** |
| CycloneDX SBOM after fix | PASS | **PASS, 1639 components / 1640 links** |
| PostgreSQL | PG 17.4 migrations/health in v4.3.1; PG 18.4 repository regression in v4.3.2 | PG 18.4: 388 migrations, 194 tables |
| Runtime probe | `/health` 200 with external Redis modules (v4.3.2 probe used temporary Valkey 8.0.14 on Windows) | workflow imported, executed and stored in PostgreSQL: `status=success`, result `{"result":42}` |

n8n final candidate: 35 `overrides` (22 security rules plus 13 compatibility rules) and an explicit `ioredis@5.11.1` optional-peer provider in the lab root; n8n itself receives nested `ioredis@6.0.0`. Key compatibility changes include `@browserbasehq/stagehand@4.5.0`, `ts-ics@2.4.10`, `@getzep/zep-cloud@4.2.0`, `@n8n/typeorm@0.15.1`, `@mistralai/mistralai@2.2.1`, `@aws-sdk/credential-provider-node@3.973.2`.

The final n8n lock in this release is a **newly rebuilt and verified candidate** produced during continuation after the original ChatGPT sandbox was lost. The original v4.3.1 failing lock remains available as historical evidence in `evidence-v4.3.1/n8n-patched-lock.json`. This is not the same byte-for-byte file as the lost rebuilt lock.

Native install-script checks on Windows/Node 24.17: approved pinned scripts for sqlite3, isolated-vm, @parcel/watcher, @sentry native modules, oracledb, protobufjs, msgpackr-extract and ssh2 completed; sqlite3 executed a real query and isolated-vm executed isolated code returning 42. `@confluentinc/kafka-javascript@1.9.1` loaded after manual extraction of the official Node-v137 win32-x64 prebuilt (SHA-256 `9e5cf9f02b0502f1d0b804c1b1ef34f547594b239ff4cf9fccde589819c729b5`); Kafka broker connectivity was not tested. Optional `cpu-features@0.0.10` has no C++ compiler and is explicitly denied; `ssh2` loads without it.

Residual limits are explicit: `npm audit` is point-in-time and is not proof of security; npm 12 approved scripts only for pinned versions; production Redis/Valkey must run on an officially supported Linux distribution; production acceptance and independent security review are still required.

## 2. Repository regression (working checkout)

The repository's root lock was also remediated in v4.3.2: added overrides `ajv@8.20.0`, `semver@7.8.6`, `glob@14.0.9`, removed stale invalid copies and synchronized `package-lock.json`. `npm audit`: **10 moderate → 0**. After remediation: `npm run typecheck` PASS, 25/25 unit tests PASS, 5/5 integration tests PASS against live local Medusa and storefront. This is the project's own lock, separate from the isolated Medusa lab lock.

## 3. G2-A foundation progress

`apps/core` (Java 21, Spring Boot 3.5.15, PostgreSQL 18.4) now contains a tested partial G2-A foundation: atomic approval consume and rollback; row-locked credit limit; idempotent order and transactional outbox; `SKIP LOCKED` outbox claims with fencing and expired-lease recovery; inbox deduplication and rollback; scope-isolated idempotency keys with request-hash conflict; synthetic ERP idempotent reservations; last-unit stock reservation; Core-owned authorization grants with revocation, epoch and step-up. **19/19 integration tests PASS** on a dedicated real PostgreSQL database. This is not full G2 acceptance: full OIDC/MFA integration, ArchUnit boundaries, full CRM/order/reservation/ERP contracts and remaining exit evidence are still open.

## 4. What remains for G1 and later gates

G1 remains partial because the following are unavailable: native 1C test clone and reservation rules, target network/Wi-Fi/VPN hardware, GPS devices, corporate Clefio enforcement, payment-provider credentials and official production Redis/Valkey deployment on Linux. G2–G8 are not accepted. The v4.3.2 registry records only verified progress; no missing external evidence is marked PASS.

## 5. Evidence map

- `AUTERRA_B37_Closure_Report_v4.3.2.md` — detailed B37 closure report, revision 3.
- `AUTERRA_B37_Closure_Evidence_v4.3.2.zip` — 54 evidence files: n8n lock/SBOM/audit/logs, Medusa regression, native smoke, SHA256SUMS.
- `evidence-v4.3.2/` — unpacked copy of the same evidence.
- `evidence-v4.3.1/` — original baseline logs, including the failing n8n lock, preserved for traceability.
- `AUTERRA_resolution_registry_v4.3.2.json`, `AUTERRA_release_gates_v4.3.2.json`, `AUTERRA_G1_Compatibility_Matrix_v4.3.2.json`, `AUTERRA_backlog_v4.3.2.json`, `AUTERRA_design_validation_v4.3.2.json` — status and contract data for this release.
