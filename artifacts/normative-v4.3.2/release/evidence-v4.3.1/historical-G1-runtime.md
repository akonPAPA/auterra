# AUTERRA G1 — actual lab runtime & compatibility v4.3
19.12.2026. G1 PARTIAL_NOT_ACCEPTED. No production acceptance. User confirmed no native 1C clone or access to actual Ubuntu PC, employee devices or network equipment. LAB_PASS means meaningful runtime-only proof for a component, not full capability. Artifact/version is not runtime.
## All 38 groups
Counts: {'LAB_PASS': 14, 'BLOCKED': 11, 'PARTIAL_FAIL': 2, 'NOT_RUN': 2, 'ARTIFACT_ONLY': 1, 'PARTIAL_PASS': 2, 'BLOCKED_RD': 1, 'EXCLUDED': 1, 'OPTIONAL_DISABLED': 4}
| ID | Status | Observed result | Remaining test |
|---|---|---|---|
| OS01 | LAB_PASS | Medusa 2.25.0 install, db:migrate PG17.4, health OK with Valkey; native complete no key HTTP400, installed source calls completeCartWorkflow; earlier ts-node/TS/serviceName failures fixed | Valid-key direct bypass negative against own Core bridge, checkout reservation/fulfillment projection and payment; security fixes and digest.; SCA 1 high / SBOM peer inconsistency requires remediation. |
| OS02 | LAB_PASS | n8n 2.50.16 install on workspace volume, version, actual isolated PostgreSQL migration, workflow import, manual Trigger→Set result 42, execution stored DB success; /tmp attempts failed | Core adapter integration: real webhook, signed tickets, outbox replay, wait/resume, node/egress deny, full n8n runtime start and security/SUL approval.; SCA 36 critical, 28 high package records and invalid peer deps, no security clearance. |
| OS03 | BLOCKED | Operant Maven test three retries; central curl 200 but Java trust/proxy PKIX/refused, parent not resolved; no compile; loopback verified-HTTPS mirror reached parent and BOM downloads, full Maven build still not demonstrated; mirror attempt timed out (124) during BOM resolution, no build. | Approved CA/reproducible Maven build and selected slice tests, right to reuse; no whole proprietary copy. |
| OS04 | PARTIAL_FAIL | Prior actual legacy MCP mock/protocol fails with missing mcp.server.mcpserver; new PG14 synthetic UUID→commit→lost ACK reconciliation pass | Native 1C test clone and BSL HTTP adapter; metadata, GUIDs, native reserve/post/cancel transaction; no direct SQL. |
| OS05 | NOT_RUN | Private auto addon ownership/scope not verified, no runtime | required only compatible approved parser/validation slice; build against actual Odoo only if needed, otherwise rewrite owned requirements. |
| OS06 | BLOCKED | No Clefio source checkout/current team policy or managed endpoints in lab | Windows/macOS actual client, corporate sync/enforced ACL and egress, local Qwen API, consent and cloud fallback gate. |
| OS07 | LAB_PASS | PG17.4 17 real lab checks inc pg_trgm; vector and postgis CREATE EXTENSION fail extension unavailable; later pgvector Debian 0.8.0 installed inside lab PG17.4, vector HNSW index and distance result verified; not production candidate v1.0.0 | Test approved current pgvector (0.8.0 old; use supported patched pin), current PG security patch, ANN ACL and mixed workloads; native 1C not implied. |
| OS08 | LAB_PASS | Keycloak26.8.3 + PG17.4 9 checks incl PKCE S256 correct/wrong verifier/code replay/direct grant disabled/admin logout refresh deny | Real TLS/PKCE browser, WebAuthn/TOTP step-up, actual device binding, Core epoch and audience under production tenancy; previous HTTP lab cookie explicitly loopback. |
| OS09 | ARTIFACT_ONLY | cloudflared 2026.5.0 binary fetched, --version executed | Named tunnel/domain/auth, public route allowlist only, outage. |
| OS10 | BLOCKED | No AP/switch/EAP/RADIUS deployment or physical test | Actual VLAN/AP switch inventory, FreeRADIUS and EAP-TLS, guest isolation. |
| OS11 | LAB_PASS | restic 0.18.0 encrypted local repo file backup/verify/restore plus clean-shutdown actual PG17.4 cluster restored, decimal 38103.55 verified | pgBackRest/WAL PITR and native 1C, independent encrypted cloud backup/keys and full host DR/RTO. |
| OS12 | LAB_PASS | Vite7.2.2 React19.2.0 UI build with RGL2.1, TanStack Table/Query, dnd-kit, ECharts6; exact lock; bundle 2.65MB warning; shadcn not built | Browser UI interaction/accessibility, managed browser compatibility, layout data guard, actual shadcn code provenance and bundle splitting. |
| OS13 | LAB_PASS | @xyflow/react 12.10.0 actual composite Vite build | Visual editor interactions/canonical compiler and deny paths, actual n8n template import. |
| OS14 | PARTIAL_PASS | Previous openpyxl roundtrip actual; Docling/PaddleOCR not installed/tested | Bounded sandbox OCR/parser and file quarantine, malformed archive/CPU limits, locale. |
| OS15 | LAB_PASS | aiogram 3.22.0 installed and actual Dispatcher route + mocked SendMessage transport | Telegram API token/binding, real group/private delivery, signature and redaction, timeout/dedup. |
| OS16 | BLOCKED | OpenIntegrations source contract only; no native 1C host/config/BSL tool | Native BSL extension compile/runtime and permission; prove supported exact API. |
| OS17 | BLOCKED | No target GPU/CUDA/model artifact, model/runtime not pinned | Target 5060Ti, artifact license/model revision, SGLang or vLLM choice, quality/VRAM/mixed load. |
| OS18 | BLOCKED_RD | No GPU/PRC benchmark/artifact | Independent R&D suite; no production dependency or speed claim. |
| OS19 | LAB_PASS | Prior zstd 0.25 verified round trip and corruption detection | Actual retention/backup compression throughput/restore. |
| OS20 | PARTIAL_PASS | Python, libpq test harness, npm/Vite/actual PG, Java tested attempts; Playwright package present but browser missing; Testcontainers/Trivy/JUnit not run | Pin/actual test suite, SBOM/CVE scan exact locked release; Docker absent. |
| OS21 | EXCLUDED | Not selected as whole suite; no runtime required | No dependency reintroduced without ADR and clearance. |
| OS22 | LAB_PASS | Valkey8.1.0 source build, PING and actual BullMQ queue+worker result42; Medusa health with event_bus config | Redis protocol polling/reconnect/replay/queue durability/production support and version security scan. |
| OS23 | OPTIONAL_DISABLED | WireGuard alternate, not mandatory because OpenVPN baseline | Only if chosen, actual route/device revocation; avoid duplicate VPN. |
| OS24 | BLOCKED | No Cloudflare account/tenant access granted for G1 lab | If selected actual client device posture and route, licensing and revocation; not substitute for Core auth. |
| OS25 | BLOCKED | No existing CA/device inventory/renewal policy; step-ca not run | CA certificate chain, issue/renew/CRL, secure key escrow and trust. |
| OS26 | BLOCKED | No managed device/osquery installed | Actual Win/macOS query and inventory permission, no claim posture enforcement alone. |
| OS27 | OPTIONAL_DISABLED | Fleet optional product not installed; tier and rights TBD | If selected verify policy features and license plus real endpoints. |
| OS28 | BLOCKED | No Windows/macOS endpoints, OS edition, native control policy | Real App Control/BitLocker/FileVault, download and egress bypass negative tests. |
| OS29 | LAB_PASS | Traccar6.9.0 actual portable server H2, REST user/device, simulated OsmAnd HTTP position 200, retrieved coordinates; Linux installer required privileges so portable package used | Postgres stack exact release and WS, truck device model/SIM/credential/protocol, field GPS actual. |
| OS30 | LAB_PASS | MapLibre GL JS5.10.0 in composite Vite build | Real browser WebGL, licensed tiles/geocode provider and map scope, offline fallback. |
| OS31 | LAB_PASS | PostGIS 3.5.2 actual extension loaded on isolated PG17.4; ST_DWithin true; Debian package and private lab alternatives registration (initial failures retained) | Approved patched Ubuntu build, spatial index and scoped fleet geofence/accuracy tests; no physical GPS proof. |
| OS32 | OPTIONAL_DISABLED | 2GIS not selected as mandatory; no contract/API keys | Select provider/mapping license, live test if enabled. |
| OS33 | BLOCKED | No VPN server, CA, network/hardware credentials; OpenVPN not run | Real username/password+MFA+cert, session kill, device compliance and VLAN scopes. |
| OS34 | LAB_PASS | AdGuardHome0.107.60 actual binary local DNS rewrite 192.0.2.10; first missing work dir fixed | Actual filter subscriptions/content policy/DoH bypass, endpoint egress and approved exceptions. |
| OS35 | BLOCKED | uBlock Origin Lite not run, no supported managed browsers available | Browser policy force-install, ad/content distinction and exceptions. |
| OS36 | NOT_RUN | ClamAV not installed and signatures not verified | Isolated scan/quarantine EICAR test with current signed database; no upload production file. |
| OS37 | OPTIONAL_DISABLED | OSRM not selected; no regional graph/tiles/runtime | If selected route data license, coverage and correctness, real addresses approved. |
| OS38 | PARTIAL_FAIL | Earlier 68 demo fixture/VM calls passed; insecure profile switching/idempotency/self-approval; not production | Reuse UI design/safe isolated components only after rights+SBOM, reimplement traditional auth/business state. |

## Security audit actual results
| exact lab lock | low | moderate | high | critical | total | SBOM |
|---|---:|---:|---:|---:|---:|---|
| Medusa 2.25.0 | 0 | 5 | 1 | 0 | 6 | failed ESBOMPROBLEMS |
| n8n 2.50.16 | 2 | 57 | 28 | 36 | 123 | failed ESBOMPROBLEMS |
| initial UI | 0 | 1 | 0 | 2 | 3 | PASS |
| patched UI (ECharts6.1.0/MapLibre5.24.2/Vite7.3.8 dev) | 0 | 0 | 0 | 0 | 0 | PASS |
SCA count is package record and propagation, not unique CVE or proven exploitability. Medusa/n8n are blocked for release. Patched UI actually built successfully; full npm audit, exact lock and CycloneDX SBOM attached. No blanket clearance; browser/functional negative tests pending. Do not run forced audit downgrade.
## Actual lab checks
- 17 PG named tests PASS including 7 repeated baseline and 10 new, plus later pgvector 0.8.0 HNSW/distance test (not approved v1.0.0 pin); also PostGIS 3.5.2 ST_DWithin true after dependency/control registration; see extension logs. PG14 synthetic native op, not 1C.
- 9 Keycloak named checks PASS after correction of local HTTP cookie handling, 5 new; browser/TLS/MFA production not tested.
- Medusa actual db:migrate and health with PostgreSQL17.4 and Valkey8.1.0; public-key-required error does not prove valid-key bypass denial. Installed source native route calls completeCartWorkflow.
- n8n actual import and execution against own PostgreSQL: deterministic result 42; initial 5GB /tmp incomplete, workspace install recovered. Not Core replay/approval test.
- Valkey actual BullMQ queue+worker, Vite UI build, aiogram mocked transport, Traccar H2 actual REST+synthetic OsmAnd, AdGuard local DNS rewrite, restic file and physical PG restore.
- Prior v4.2 evidence openpyxl/zstd and demo referenced; do not conflate historical with new tests.
- Original source archive checksums pass; 2286 state/action pairs match FSM, 1760 API vectors references; 29 pure oracles repeat PASS; none is deployed implementation.
- Full exact production SCA, license signoff, hardware, real merchant credentials and live model remain unverified.
## Reproduction
Isolated Debian 13 lab Java21 Node24.24, no Docker, no GPU. Temporary local DB and ephemeral users; no company/private data. Raw logs, candidate lockfiles, SBOM where succeeded and scripts included. Retries and errors intentionally preserved. The source package v4.3 unchanged; proposed findings B01–B37 require explicit incorporation. Artifact hashes observed, not publisher-signed proof. No production pin approval.
