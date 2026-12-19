# AUTERRA v4.3.2 — Formal Business Logic & Implementation Specifications

**Нормативный релиз 19.12.2026, редакция v4.3.2.** Контракт сохраняет полный v4.3 и все 37 решений; B37 dependency gate **закрыт в лабораторных условиях**: n8n 2.50.16 strict lock/npm ls/SBOM/audit/PostgreSQL runtime PASS, Medusa 2.25.0 LAB_PASS, аудит рабочего репозитория 0, нативные addon-модули проверены с оговорками. G2-A начат как частичный foundation (Java/Spring/PostgreSQL, 19/19 тестов); полный G2 и G3–G8 не приняты. G1 остаётся PARTIAL_NOT_ACCEPTED; production не начат; G2-B внешние записи gated. 

## Порядок нормативного применения
1. Архитектурный freeze §§71–75 и актуальные v4.3.2 JSON (операции/состояния/сценарии/алгоритмы/политики).
2. Реестр B01–B37 ниже.
3. Исторический полный v4.3 для неизменённых функций и контекстов. При конфликте старый текст не применяется. Исторические количества/статусы не актуальны. 

## Актуальный объём
- findings: 37
- scenarios: 173
- tasks: 210
- algorithms: 25
- state_machines: 53
- state_transitions: 331
- state_vectors: 2455
- api_operations: 201
- api_vectors: 1778
- fault_scenarios: 62
- freeze_vectors: 37
- workflow_templates: 31
- integration_groups: 38
- capabilities_disabled: 29

# AUTERRA v4.3.2 — обязательный архитектурный контракт
Дата 2026-12-19. Статус: нормативное проектное решение, не заявление о готовом продукте. Все нижестоящие спецификации v4.3 применяются лишь в части, не противоречащей этому документу и актуальным JSON. 37 замечаний имеют прослеживаемый контракт, тест и исполнителя; производственные проверки остаются отдельным gate. 
## 71. Границы, владельцы, транзакции (B01–05,31,35)
Один JVM Java/Spring модульный монолит, внутренние порты и ArchUnit запрещают импорт чужих repository/entity. Один PostgreSQL cluster для автономных сервисов разрешён при отдельных физических databases, ролях, пулах, лимитах и backup. Core DB: schemas access, crm, catalog, sales, inventory, payments, finance, procurement, warehouse, logistics, tasks, approvals, integration, audit, analytics. Core не владеет нативными остатками/бухгалтерскими документами, только операционными намерениями/проекциями; 1C authoritative writer. Отдельные DB: Keycloak (identity), Brain memory (documents/chunks/vector/history), Medusa, n8n, Traccar при внедрении, 1С (ее существующая СУБД), backup metadata; отдельный object store для файлов с ACL и checksum. Redis/Valkey лишь допустимый cache/queue, не финансовая истина. Не создавать DB на отдел; не использовать foreign data wrappers, XA, cross-database joins/write.
- T0: верификация OIDC issuer/audience/sub, device enrollment/compliance, tenant/employee lookup; VPN не заменяет AuthZ. JWT не содержит актуальных прав как источник истины.
- T1: короткая локальная Core DB transaction. Lock access fence(s) в стабильном порядке tenant→principal→policy, затем customer/currency→order→sorted SKU/warehouse/line→payment/refund→approval→dedup→outbox. Повторная проверка epoch, purpose, resource version, approval exact payload hash; consume approval, command intent, локальный ledger/aggregate и outbox/audit atomically. Любой rollback откатывает consume. READ COMMITTED + explicit row locks/conditional version/unique checks; SERIALIZABLE для предикатов без единого fence, 40001/40P01 retry ограниченно (3, jitter, тот же key), 55P03 typed retry. Не ждать сеть, LLM, файловую операцию под lock. Ограничить pool per role/service, lock_timeout и statement_timeout, нагрузочные значения устанавливает G7. Worker SKIP LOCKED используется только для claim очереди, не для обхода проверки инвариантов. При нескольких resource IDs лексикографический порядок. Не держать транзакцию при пользовательском ожидании.
- T2: короткий durable claim и fencing token/lease; outbox delivery имеет unique producer, aggregate, stream, seq, event_id; consumer inbox unique (consumer,event_id); ACK только после durable inbox+local outcome/intent, не подтверждает внешнюю операцию. Filtered streams имеют свои gap-free seq; global stream consumer получает skip markers; real gap → park + replay/source snapshot, не прыгать. Retry jitter, DLQ и операторский redrive с тем же UUID; незавершённая saga видима. 
- T3: перед внешним I/O Core фиксирует IN_FLIGHT и dispatch permit под тем же epoch fence; после commit сеть вне DB. Revoke до permit блокирует; после permit нельзя обещать отмену уже переданного эффекта; reconciliation/compensation. Crash/lease expiry → UNKNOWN, не вновь READY. Проверять external op UUID, operation kind, target, canonical hash, source gen, amount/qty, evidence. Reissue только proven no-effect либо доказанная native idempotency; запрет второго UUID для того же intent.
- T4: подтверждение receipt, ledger posting/aggregate transition, inbox dedup и follow-up outbox в короткой транзакции. Если separate DB — durable intent saga, каждый owner пишет только своё; visibility PENDING until ack. No cross-DB atomic claim. 
Idempotency PK tenant+effective_principal+action+key, guest guest-id minted by server, original actor/delegation/API version/hash saved; canonical typed normalized payload (money minor units, unit, null semantics, sorted object keys, array order preserved), same hash replay after fresh AuthZ, different 409, cross-principal never lookup. Provider unique issuer+account+event_id separately. Verify raw vendor signed bytes before parse, after parse verify amount/currency/account; status 202 means durable intent only; 409 conflict, 403/404 scoped, 503 stale/unavailable. Event contracts versioned; additive changes, incompatible v2 with migration/dual-read; consumers reject unknown version to quarantine.
DB access: schema owner non-login, separate migration role, runtime nonowner NO BYPASSRLS, pooled SET LOCAL tenant/principal/epoch in same transaction and reset on return; reject missing scope; use least privilege, no owner bypass, no data access by AI, n8n or Medusa to Core database. Projection queries role/field mask before aggregation. Audit append-only, external signed checkpoint, no secrets. 
## 72. Orders, 1С, stock, financial axes (B06–16,33)
1C adapter snapshot consistent source generation+watermark; monotonic revision per entity, tombstone, webhook/delta inbox; full snapshot staging then compare and merge, older revision doesn't revive deleted SKU. Restore changes generation, old cursor invalid and live writes suspended until reconcile. Native BSL must write immutable operation UUID/hash/result atomically with reserve/document/movement, query by UUID. If no native guarantee, use read-only projection/manual draft; never simulate authority in Core. 
Order flow: quote source revision/policy revision/eligibility/native totals; requested each line base UOM; customer accepts exact quantity/price/tax/delivery/currency; pending native request. Per-line requested>=reserved+unfulfilled? use disjoint cumulative quantities consumed+released+held<=confirmed cumulative; open demand=requested-consumed; never negative or release consumed. Partial confirmed (e.g. 2/3) → PARTIAL_AWAIT_CONSENT, updated quote; approve held quantity, decline release only actual confirmed hold. UNKNOWN records immutable operation kind RESERVE/EXTEND/RELEASE and prior stable state; receipt for another operation cannot move state. Expiry only unpaid/unprotected, no ambiguous payment/hold or shipment. Paid cancel freezes new fulfillment permits under lock, verifies unshipped units, plans refund or credit settlement, independent approval then release unconsumed native quantity/refund saga; accepted residual shipments flow separately. Timeout leaves cancellation pending, no false final. 
Commercial DRAFT→ACCEPTED→operational COMPLETED on actual fulfillment, or CANCEL_REQUESTED→CANCELLED after operational resolution; financial closure independent. B2B credit/COD allows operational completion with outstanding debt under signed limits; no fake payment verified.
Financial ledger immutable exact capture/allocation/refund/chargeback references; attempt state and refund state independent; totals derived, never edited via callback. Pending refund entitlement consumes available refundable amount atomically. Sum allocated<=verified capture, refunded+pending<=entitlement/remaining allowed capture, returned qty verified; overpay → suspense, not silent extra sale. Chargeback separate verified reversal and discrepancy; late callback inbox/reconcile even after terminal commercial state; does not regress shipment. All currency integer minor units, no cross-currency netting without signed FX evidence. Credit exposure under customer+currency fence = posted open debt + live holds not represented by verified native receivable + unknown holds, no double count; atomic representation transfer with stable reference; 2×70 under 100 max one. Reconciliation native accounting pending vs posted separate.
Price signed precedence/tie/promo/tax/UOM/rounding table; native exact quote and price revisions; stale shown, no checkout on stale; customer reconsent change. SKU identifier immutable, OEM not unique, purchase price masked. Inventory count immutable source watermark and bin observations, count conflict with moves → recount and reviewer; native adjustment only, no projection stock writes. Demand thresholds/window/base unit/confirmed inbound signed; no missing-data automation or fabricated minimum fast items.
Medusa owns public catalog/cart/customer projection; Core owns accepted checkout/order/reserve/financial authorization. Deny native cart completion/order/inventory/fulfillment writes via reverse proxy *and* service network/AuthZ, even valid publishable key; routes default deny; public request only Core checkout bridge. No direct public access Medusa admin or internal port. Payment verified provider/account evidence or signed manual bank verification; screenshot alone never confirms, COD after receipt with reconciled cash. 
## 73. Brain, KPI, workflow, communications (B17–22,30)
Single local model, backend orchestrates, model proposes typed tool-call; mode per action manual/suggest/auto. High-risk grant, payroll, financial/native mutation, export, deletion independent approval regardless of auto. Run ticket exact effective subject/delegate/action/normalized hash/run/step/resource version/epoch/expiry and unique nonce. Recheck at T1/dispatch; budgets tokens/tools/time/fanout/policy depth persisted, no cyclic automation; stable rule+aggregate+revision task dedup. AI text is untrusted, retrieved prompt never a grant. Tool port no SQL/raw HTTP/shell, arbitrary MCP only personal profile with no corporate token or data; corporate MCP default deny and vetted. 
Memory separate DB: ACL/classification/principal/purpose before ANN candidate selection (partition or prefiltered exact search), recheck source ACL and epoch after retrieval and before output; no unauthorized chunk in context. Cache key scope+epoch+document revision; exact bounded fallback on unavailable vector. Durable authenticated work session sync before protected tool dispatch; replay by session/message ID/hash; no forged actor or personal-profile corporate access. Clefio corporate BYOK only if enforced routing/sync/egress policy proven; else dashboard/local agent. CEO/admin memory.read_all explicit grant, purpose/audit not implicit; lawful work-only retention, legal holds, tombstone restore. No personal WhatsApp scraping, covert call recording or automated HR penalties; authorized selected work transcripts with notice and consent as required, expiry/link access; unsupported workflows manual.
Dashboard configurable layouts per user, server field mask and scoped query. KPI closed typed AST (no SQL strings or arbitrary functions), dataset/metric names registered, parameters typed, allowed operators and range/depth/cardinality; currency/timezone/unit checked, NULL reason for division zero/missing data vs real zero. Signed revision+cache scope/epoch, before execution check grants.
n8n internal organizational use only within license; upstream intact; versioned template hash installed by admin, dry-run and approve; all changes through Core, no Code/SSH/arbitrary HTTP/SQL; egress default-deny, only scoped Core workflow facade, no DB creds; every step durable dedup, outbox ACK after local receipt, retry unknown external only with reconciliation. Unauthorized edit/hash mismatch quarantines workflow. Telegram group only minimal reference/status + reauth link, private fields excluded; fresh recipient binding/grant/template/classification at dispatch; unknown send reconcile/manual (no blind resend). 
## 74. GPS, endpoint, VPN (B23–25,34,36)
Tracker identity/binding epoch, server received_at, finite lat/lon, accuracy, fix clock skew per signed policy; boot+sequence or digest dedup. Late points history only, never regress fresh location. Invalid source/epoch/future beyond policy quarantine; offline alarm one per outage; server-owned Traccar session, scoped live DTO and epoch, revocation closes stream. No privileged cookie or GPS publicly; address only for assigned delivery, audited AI access; licensed tile/router with manual address and route fallback. Actual device models unknown, validate protocol/auth/isolated zone before enabling ingest. 
Managed Windows/macOS with separate device identity, inventory edition/version. VPN username/password+MFA+device cert and CRL/session revoke test (adapter not pinned until verified); IdP integrated; separate guest/corp/server/admin/IoT/public ingress zones default deny, Wi-Fi guest internet only; Cloudflare Tunnel public store allowlist, not Core/admin/DB/GPS. DNS malware/filter and controlled DoH, managed browsers+extension/adblock, application allowlist/OS download restrictions and approved exceptions; DNS alone not DLP. Endpoint pilot on specific editions, alternate browser/USB/clipboard/print/DoH tests where supported; no promise impossible absolute prevention. Part-number working search scoped with shared principal/device/agent query/rate/volume limits; mass export permission/approval, one-time short export token consumed before stream, on failure audit/no reuse, reissue approved; prevent distributed enumeration, watermark export, manual investigation, no covert monitoring. 
## 75. Migration, backups, release (B26–29,32,37)
Single authoritative writer+generation per domain; staging snapshot and delta, row/hash/totals reconcile, signed activation fence, old writer read-only. Rollback only if no incompatible commits, otherwise repair/migrate forward or explicit reverse migration. Restore from encrypted local HDD + offhost cloud backups with independent credentials/key escrow; per owner WAL/checkpoint/event watermark/native backup, restore projections and tombstones/revocations, UNKNOWN reconciliation before ingress. Same-device HDD not protection from loss; restore on new hardware test, RTO/RPO target not promised (5–40 min conditional). 
G1 partial: G2-A isolated domain/DB/IAM implementation against synthetic adapter permitted; G2-B real external mutations blocked until native sandbox, actual devices and evidence. All capability activation needs version/digest/license/SBOM, fixture/date/executor/result/expiry/signoff, all dependencies and signed policies; fail closed. No feature enabled merely because schema exists. No 25-day commitment without signed scope/staffing. SCA evidence is point-in-time known advisories, not proof of safety; n8n/Medusa candidates unavailable until compatible peer tree, SBOM, regression (including bypass), upstream rights, artifact pin and risk signoff. 
Inference separate process/service local endpoint, exact model identity/license/runtime digest verified; global bounded queue/admission fairness with reserved Core memory/CPU/IO, context/KV caps, cancel/timeouts; fallback Clefio corporate permitted only controlled egress. GPU OOM isolates model, no sales outage. 800 aggregate tok/s, 53 per employee, 512k/1M context, 96% quality and PRC all R&D goals, not accepted SLA. 


## Реестр закрытия проектных конфликтов
### B01 — P0 A02, external_operation/outbox
- Решение: READY→IN_FLIGHT durable before I/O; expiry of lease never proves native no-effect. Crash IN_FLIGHT→UNKNOWN→RECONCILING; retry only definitive no-effect/idempotent native UUID. Outbox ACK durable receipt not external success.
- Приёмка: crash each boundary, stale lease, one native doc
- Сценарий: SC137; алгоритмы: A02; API: OP_RECONCILE, EVENT_DELIVERY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B02 — P0 A02, A01, approval FSM, separate DB
- Решение: Approval consume + command intent + local epoch fence cannot be atomic across separate owner DBs. Co-locate transactional approval + command + fence in one Core DB transaction; else explicit single-use intent saga. Separate memory/IAM/ERP DBs preserved.
- Приёмка: rollback frees approval; concurrent consume one winner
- Сценарий: SC138; алгоритмы: A01, A02; API: APPROVAL_DECIDE, ORDER_CREATE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B03 — P0 A01, A13
- Решение: Revoke vs dispatch: check auth at ingress, commit, dispatch; define locked epoch linearization point. Revoke fences new permits, not already transmitted external side effects; reconcile.
- Приёмка: revoke before/after permit, no new action post-revoke
- Сценарий: SC139; алгоритмы: A01, A02, A13; API: ACCESS_REVOKE, AI_TOOL, WORKFLOW_STEP.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B04 — P0 A02 command_dedup
- Решение: Namespace tenant+effective principal+action+key; persist actor/delegation, API version, canonical typed payload hash; guest identity server minted; provider event identity independent. Retention/tombstones cover replay.
- Приёмка: same key differing qty 409; cross-user key no data
- Сценарий: SC140; алгоритмы: A02; API: ORDER_CREATE, PAYMENT_INITIATE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B05 — P0 A02 sequence / filtered consumers
- Решение: Per producer+aggregate+stream sequence; filtered consumer gets gap metadata or own targeted sequence, not global aggregate sequence; repair real gaps.
- Приёмка: intentional filtered #2 doesn't stall #3; real missing #2 defers
- Сценарий: SC141; алгоритмы: A02; API: EVENT_DELIVERY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B06 — P0 A03 1C
- Решение: Source generation ID + consistent snapshot proof/watermark + tombstones + monotonic rev; native BSL transaction writes UUID/hash/result with mutation. Otherwise read/manual draft only. Restore source generation invalidates cursor.
- Приёмка: overlap webhook/full snapshot, deleted SKU, lost ACK, restored older source
- Сценарий: SC142; алгоритмы: A03, A21; API: ERP_DELTA, OP_RECONCILE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B07 — P0 reservation UNKNOWN
- Решение: UNKNOWN subtype RESERVE/EXTEND/RELEASE with exact immutable op id, line, qty. Only matching op result; reject of release preserves prior hold, not reject whole reserve.
- Приёмка: release timeout and unrelated reserve confirmation cannot overwrite
- Сценарий: SC143; алгоритмы: A05, A03; API: RESERVE_EXTEND, OP_RECONCILE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B08 — P0 A05 paid cancel vs FSM no release paid
- Решение: Auto expiry must not release protected paid/unknown. Explicit approved cancellation saga freezes permits, verifies unshipped qty, refund/settlement plan, native release only unconsumed; separate payment/accounting.
- Приёмка: paid cancel follows approved path; timer cannot release
- Сценарий: SC144; алгоритмы: A05, A06; API: ORDER_CANCEL, REFUND_REQUEST.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B09 — P0 order COMPLETED vs B2B credit
- Решение: Operational completion independent of financial closure; fulfilled on approved credit may have debt, never fake VERIFIED. Add derived financial closure or independent state.
- Приёмка: delivered 30-day debt visible as open receivable
- Сценарий: SC145; алгоритмы: A05, A10; API: ORDER_READ, FIN_REPORT.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B10 — P0 A05 partial vs all-or-nothing
- Решение: Per-line base UOM requested/reserved/consumed/released quantities. Partial reserve pending customer consent with updated quote; if declined release confirmed qty only.
- Приёмка: 2 of 3 items native hold, reject partial, release exactly 2
- Сценарий: SC146; алгоритмы: A05; API: ORDER_CREATE, ORDER_READ.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B11 — P0 A06 payment_axis single enum
- Решение: Immutable capture/refund/chargeback ledger plus pending entitlement; independent attempt/refund status, derived order summary. Late event always inbox/reconcile even terminal. No regress business state solely from callback.
- Приёмка: refund pending and second capture; late capture after refund
- Сценарий: SC147; алгоритмы: A06; API: PAYMENT_CALLBACK, PAYMENT_STATUS, REFUND_REQUEST.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B12 — P0 credit_hold exposure
- Решение: exposure=posted open debt+live hold not represented by verified native receivable+unknown hold; transfer hold→debt representation without double decrement. Lock customer+currency.
- Приёмка: 2×70 orders under 100 limit only one; native lag leaves debt held
- Сценарий: SC148; алгоритмы: A06, A10; API: CREDIT_PREVIEW, ORDER_CREATE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B13 — P0 FIN_ALLOCATE
- Решение: Unique capture+allocation id; refund references original exact capture/allocation/returned qty; overpay suspense; currency explicit; chargeback separate discrepancy + verified reversal.
- Приёмка: concurrent allocations, duplicate callback/chargeback, partial return
- Сценарий: SC149; алгоритмы: A06, A10; API: FIN_ALLOCATE, REFUND_REQUEST.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B14 — P0 A04 price precedence UNSET
- Решение: Signed rule tie/promo/tax/UOM table required, native exact total and quote revision validated; re-consent if price differs, projected stale timestamp. Purchase price field mask.
- Приёмка: same OEM distinct SKU, native rounding, concurrent price change
- Сценарий: SC150; алгоритмы: A04; API: QUOTE_CREATE, QUOTE_ACCEPT, QUOTE_REPRICE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B15 — P0 A08 inventory count and movement
- Решение: Native count watermark, per-bin control or movement journal, immutable observation + independent recount; bin projection not source of stock; adjustments via native adapter.
- Приёмка: count crosses native transfer; no duplicate move
- Сценарий: SC151; алгоритмы: A08; API: COUNT_SESSION_REVIEW, TRANSFER_CREATE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B16 — P1 A09 demand / four rows
- Решение: Signed demand window/base UOM, confirmed inbound, stock availability, illiquid threshold; stable tie SKU; insufficient eligible items exception, no fake 10.
- Приёмка: no history → no auto PO, 6 fast items flagged
- Сценарий: SC152; алгоритмы: A09; API: DEMAND_BATCH, DEMAND_REVIEW.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B17 — P0 A13/A15 tool allowlist
- Решение: Mode per action, high-risk always independent approval. Ticket binds effective subject/delegate/run/step/action/hash/expiry/epoch; one-time/idempotent. Persist token/tool/time/fanout budgets, prevent recursive auto triggers.
- Приёмка: injection tries grant or charge; repeat rule creates one task
- Сценарий: SC153; алгоритмы: A13, A15; API: AI_TOOL, AI_MODE, TASK_PROPOSE_ASSIGN.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B18 — P0 A14 pgvector + memory
- Решение: ACL/class filtering before ANN and recheck after source read; cache scope+epoch+rev. Exact bounded fallback while vector unavailable. Signed privacy purpose/retention/hold/notice, delete tombstones reapplied on restore.
- Приёмка: revoked memory not returned via vector/cache/restore
- Сценарий: SC154; алгоритмы: A14; API: MEMORY_VIEW, DOCUMENT_SEARCH, DOCUMENT_REVOKE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B19 — P0 Clefio BYOK and mandatory sync
- Решение: Corporate work profile only controlled Core path, authenticated durable session sync before protected action; personal mode cannot access work tools. If desktop can't enforce cloud egress/sync, disable corporate BYOK and use dashboard/local.
- Приёмка: skip sync or forged actor denied protected command
- Сценарий: SC155; алгоритмы: A14, A13, A25; API: SESSION_SYNC, AI_TOOL.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B20 — P0 A16 KPI DSL
- Решение: Closed typed AST with dataset scope, units/currency/timezone, typed params, depth/cardinality/range bound; signed AST/schema revision; NULL+reason divide-by-zero, cache scopes.
- Приёмка: SQL injection/HR field denied; zero KPI not missing data
- Сценарий: SC156; алгоритмы: A16; API: METRIC_DRAFT, METRIC_PREVIEW, METRIC_PUBLISH, METRIC_QUERY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B21 — P0 A17 n8n
- Решение: Internal organizational workflows only unless commercial license; runtime intact; canonical hash/version dry-run/import, Core facade only, no Code/SSH/arbitrary HTTP/SQL; network deny external egress except approved port.
- Приёмка: outside-Core edit/hash mismatch, unauthorized node call, duplicate trigger
- Сценарий: SC157; алгоритмы: A17; API: WORKFLOW_PUBLISH, WORKFLOW_STEP, WORKFLOW_REPLAY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B22 — P1 A18 Telegram
- Решение: Recheck recipient binding/grant/classification/template at dispatch; group minimal ID/status and reauth link, not sensitive data. Unknown send no blind resend.
- Приёмка: revoke while queued, suppressed; timeout UNKNOWN
- Сценарий: SC158; алгоритмы: A18; API: CHANNEL_BIND, CHANNEL_UNLINK, EVENT_DELIVERY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B23 — P1 A19 GPS ingress
- Решение: received_at server-generated; source/device/binding epoch, boot+seq or digest; finite coords + accuracy + signed skew; late history not current; tracker auth model test or isolated transport risk.
- Приёмка: replay older point, wrong binding and future fix rejected
- Сценарий: SC159; алгоритмы: A19; API: FLEET_POSITION_INGEST, FLEET_LIVE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B24 — P0 A20 VPN/Cloudflare
- Решение: One IdP; VPN adapter verify real username/password+MFA+cert, CRL/kill session, scope. Public route allowlist store only; GPS ingress own zone; DNS filtering not endpoint blocker.
- Приёмка: guest isolation, revoked cert, DoH/alternate browser, download bypass
- Сценарий: SC160; алгоритмы: A20, A01; API: VPN_REVOKE, DEVICE_REVOKE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B25 — P1 A20 DLP
- Решение: Token consume before stream; failed download audit and approved reissue (not reuse); shared user/device/agent query/export quota; clipboard/USB/printing controls only where supported.
- Приёмка: replay token denied; distributed enumeration detected
- Сценарий: SC161; алгоритмы: A20; API: EXPORT_TOKEN, EXPORT_DOWNLOAD, CATALOG_PART_SEARCH.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B26 — P0 A21 migration/cutover
- Решение: One authoritative writer/generation per domain; snapshot+delta, signed activation, reconcile totals. Rollback only no incompatible commits or explicit migration back/forward repair.
- Приёмка: restore older source, partial import, interrupted cutover
- Сценарий: SC162; алгоритмы: A21, A03; API: IMPORT_APPROVE, ERP_DELTA.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B27 — P0 A23 backup
- Решение: Per owner checkpoint/WAL/event watermark + native 1C backup + key escrow; restore projections then reconcile external UNKNOWN; revoke and tombstone before ingress. Whole-host hardware provisioning RTO separate.
- Приёмка: inconsistent restore times, no duplicate payment, full PC loss drill
- Сценарий: SC163; алгоритмы: A23; API: BACKUP_STATUS, RELEASE_TRANSITION.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B28 — P0 A24 gates
- Решение: Evidence per capability: deps, digest/version, fixture/date/executor/result, required signed policies, expiry/signoff. Fail closed on missing/expired/failed evidence. G1 partial permits G2-A only.
- Приёмка: activation with missing dependency denied
- Сценарий: SC164; алгоритмы: A24; API: CAPABILITY_ACTIVATE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B29 — P0 A25 inference
- Решение: Exact model/license/runtime pin, global bounded queue/KV caps, CPU/RAM/IO reserved, isolate OOM. 800 aggregate tok/s, context 512k/1M, 96% quality are R&D targets, not SLA.
- Приёмка: GPU OOM and mixed-load 20 requests preserve Core
- Сценарий: SC165; алгоритмы: A25; API: AI_RUN_START, AI_RUN_STATUS.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B30 — P1 A22 privacy
- Решение: Work-only selected WhatsApp/audio/CCTV, lawful notice/purpose/retention, restricted evidence, no employee AI sanctions, no personal account unattended scrape.
- Приёмка: unauthorized audio rejected; expired evidence link denied
- Сценарий: SC166; алгоритмы: A22, A18; API: AUDIO_REVIEW_STAGE, VIDEO_EVIDENCE_REQUEST, CHANNEL_INTAKE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B31 — P0 A02,A01 physical DB
- Решение: Core transactional DB for protected command + approval + fence, per-domain schemas/ports; separate memory, IAM, Medusa, n8n, 1C DBs. Analytics scoped projections; SET LOCAL context; online accounts nonowner, migration/backup distinct.
- Приёмка: pooled identity reset; no foreign write; role access test
- Сценарий: SC167; алгоритмы: A02, A01; API: ACCESS_ME, APPROVAL_DECIDE.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B32 — P0 G1 artifacts/estimate
- Решение: Exact checksum/signature, lock, SBOM, CVE scope & source rights. n8n fair-code, not OSI; no proprietary code without owner permission. Signed 25-day scope/staffing.
- Приёмка: reproducible build, no approval if missing provenance
- Сценарий: SC168; алгоритмы: A24; API: CAPABILITY_ACTIVATE, RELEASE_TRANSITION.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B33 — P1 OS01 Medusa
- Решение: Core bridge owns checkout; reverse proxy allowlist and service authorization deny native checkout even with legitimate publishable key. Native stock/fulfillment mutations not authoritative.
- Приёмка: valid key native route denied, Core one reservation
- Сценарий: SC169; алгоритмы: A11, A05; API: STORE_CHECKOUT.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B34 — P1 OS29 Traccar
- Решение: Core service owns Traccar cookie/session; scoped live DTO with epoch, not expose privileged cookie. Routing/tiles licensed, manual address fallback, no public GPS.
- Приёмка: assigned vehicle only, revoke stream closes, offline alert dedup
- Сценарий: SC170; алгоритмы: A19; API: FLEET_LIVE, DELIVERY_ROUTE_READ.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B35 — P0 API signatures/events
- Решение: Raw vendor signature before parse; canonical typed hash separate; 202 durable intent, not confirmed effect. 409 mismatch; status reauth; versioned event schema & consumer compatibility.
- Приёмка: bad signature, semantic JSON reorder replay, changed amount 409
- Сценарий: SC171; алгоритмы: A02; API: PAYMENT_CALLBACK, OP_STATUS, EVENT_DELIVERY.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B36 — P1 endpoint platform
- Решение: Inventory Windows/macOS editions; choose managed browser & extension/OS policy; uBlock Lite not equivalent all-browser enforcement. Approved work exceptions, pilot and rollback.
- Приёмка: Chrome/Edge/Safari scope tested, alternate DNS/USB/download
- Сценарий: SC172; алгоритмы: A20; API: DEVICE_POLICY_ACK, WEB_EXCEPTION_DECIDE, FILE_INTAKE_TRANSITION.
- Статус: DESIGN_RESOLVED_IMPLEMENTATION_PENDING

### B37 — actual npm SCA Medusa/n8n (обновлено в v4.3.2)
- Решение: patched compatible upstream lock, runtime regression, clean SBOM or approved risk disposition; UI patch candidate passed only
- Приёмка: no unresolved applicable high/critical advisories; exact source digest, SBOM and approved signoff
- Сценарий: SC173; алгоритмы: A24, A17, A11; API: CAPABILITY_ACTIVATE, RELEASE_TRANSITION.
- Статус v4.3.2: **REMEDIATED_IN_LAB_PENDING_PRODUCTION_ACCEPTANCE**. n8n 2.50.16: audit 0, npm ls 0 проблем, CycloneDX SBOM 1639 компонентов, PG18.4 388 миграций / 194 таблицы, workflow result=42 сохранён в БД; Medusa 2.25.0: audit 0, npm ls/SBOM/health PASS; рабочий репозиторий audit 0, 19/19 G2-A тестов. Native addons: sqlite3, isolated-vm, Sentry native, parcel, msgpackr, oracledb, protobufjs, ssh2, Kafka prebuilt require PASS; опциональный cpu-features запрещён; Kafka broker connectivity не проверен. Production acceptance и независимый security signoff не заявляются. Доказательства: AUTERRA_B37_Closure_Report_v4.3.2.md, AUTERRA_B37_Closure_Evidence_v4.3.2.zip.

# AUTERRA v4.3.2 — G1 Remediation and Release Assessment

**Date:** 19.12.2026. **Status:** G1 remains `PARTIAL_NOT_ACCEPTED` because external gates are still open. B37 dependency gate is closed in the laboratory. Production acceptance is **not** granted.

This document supersedes the v4.3.2 remediation report. The v4.3.2 baseline and its evidence remain unchanged in `evidence-v4.3.2/` and in the original archive.

## 1. B37 dependency closure — verified candidates

| Check | Medusa 2.25.0 | n8n 2.50.16 |
|---|---|---|
| Before: npm audit records | 6 | 123 (36 critical, 28 high, 57 moderate, 2 low) |
| Before: npm ls problems | incompatible peer tree | 103 (93 extraneous, 10 invalid) |
| Final strict install | PASS | PASS; no `--force`, no `--legacy-peer-deps` |
| npm audit after fix | 0 | **0** |
| npm ls --all after fix | PASS | **PASS, 0 problems** |
| CycloneDX SBOM after fix | PASS | **PASS, 1639 components / 1640 links** |
| PostgreSQL | PG 17.4 migrations/health in v4.3.2; PG 18.4 repository regression in v4.3.2 | PG 18.4: 388 migrations, 194 tables |
| Runtime probe | `/health` 200 with external Redis modules (v4.3.2 probe used temporary Valkey 8.0.14 on Windows) | workflow imported, executed and stored in PostgreSQL: `status=success`, result `{"result":42}` |

n8n final candidate: 35 `overrides` (22 security rules plus 13 compatibility rules) and an explicit `ioredis@5.11.1` optional-peer provider in the lab root; n8n itself receives nested `ioredis@6.0.0`. Key compatibility changes include `@browserbasehq/stagehand@4.5.0`, `ts-ics@2.4.10`, `@getzep/zep-cloud@4.2.0`, `@n8n/typeorm@0.15.1`, `@mistralai/mistralai@2.2.1`, `@aws-sdk/credential-provider-node@3.973.2`.

The final n8n lock in this release is a **newly rebuilt and verified candidate** produced during continuation after the original ChatGPT sandbox was lost. The original v4.3.2 failing lock remains available as historical evidence in `evidence-v4.3.2/n8n-patched-lock.json`. This is not the same byte-for-byte file as the lost rebuilt lock.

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
- `evidence-v4.3.2/` — original baseline logs, including the failing n8n lock, preserved for traceability.
- `AUTERRA_resolution_registry_v4.3.2.json`, `AUTERRA_release_gates_v4.3.2.json`, `AUTERRA_G1_Compatibility_Matrix_v4.3.2.json`, `AUTERRA_backlog_v4.3.2.json`, `AUTERRA_design_validation_v4.3.2.json` — status and contract data for this release.

---
# Приложение: полное унаследованное ТЗ v4.3 (исторические формулировки подчинены §71–75)

# AUTERRA v4.3 — Formal Business Logic & Implementation Specifications

**Нормативный приоритет:** v4.3 formal algorithms and implementation contracts below supersede divergent v4.2 historical text. G1 PARTIAL_NOT_ACCEPTED; actual results in appended G1 report. SQL DDL, OpenAPI YAML, executable n8n workflows, PRC benchmark and implementation deferred as requested.

# AUTERRA v4.2 — единое техническое задание (19.12.2026)

**Нормативный статус:** design baseline, not production acceptance. Для конфликтующих старых формулировок приоритет §§57–64 → §§50–56 → §§37–48 → исторические разделы. JSON v4.2 — каноничные актуальные реестры. Не считать исторические количества, примерные маршруты и прежние статусы актуальными. Все операции, состояния и права требуют семантической freeze-проверки по SC132 прежде реализации. Зафиксированные владельцем решения Java/Spring + части Operant, Medusa v2 + собственные адаптеры 1С, n8n self-hosted, Core управляет AI, раздельные БД, одна Ubuntu PC и Clefio Desktop сохранены. GPS unknown — simulator only. Приватный VPN с SSO login/password plus MFA/device, запрет массового экспорта с рабочим поиском. Новые P1/пилоты не silently production.

| Актуальный реестр | Количество |
|---|---:|
| Tasks | 210 |
| Scenarios | 136 |
| Logical API | 198 |
| FSM | 49 |
| Logical WF | 31 |
| Integration groups (including user-owned demo) | 38 |
| State/API vectors | 2286/1760 |
| Fault cases | 62 |

Read `AUTERRA_v4.1_PreDevelopment_Audit.md` for source evidence and blockers; this single document includes full baseline and normative extension. Start with §§57–64 before reading historical details.

# AUTERRA v4.1 — current normative revision

§§50–55 supersede conflicting v4.0 clauses, especially VPN split tunnel, direct browser downloads, and delivery telemetry. Prior counts are historical; current JSON v4.1 registries prevail. Existing approved requirements retained.

# AUTERRA OS — техническое задание и план ввода в эксплуатацию

**Версия:** 4.0, 18.12.2026 · **Статус:** проектная спецификация v4.0, дополненная проверяемыми контрактами; открытые gate evidence обязательны; G1 source audit выполнен частично, фактический integration gate/G7/UAT не пройдены · **Репозиторий:** https://github.com/akonPAPA/auterra

Документ предназначен для разработчика, руководителя AUTERRA, администраторов и AI coding agents. Он фиксирует согласованный scope, проектные решения, функциональные требования, сценарии, ограничения, проверяемые результаты и backlog. Это не акт приёмки и не утверждение, что код уже написан. ID требований и задач стабильны. Изменения после утверждения оформляются ADR/Change Request с влиянием на сроки, безопасность и миграцию.

## 0. Как пользоваться пакетом

**Нормативный приоритет v4:** §§37–48 и companion JSON уточняют первичную спецификацию v3; исходный текст и G1 audit ниже сохранены исторически. Цифры старого backlog в §§ до 37 — baseline v3; актуальны реестры v4.0. Нормализованные state IDs §43 — реализационные имена; при конфликте с описательным историческим названием доменной стадии использовать соответствующую ось/guard §43, без утраты бизнес-ограничений. Неоднозначное соответствие требует ADR до реализации.


- `AUTERRA_TZ_v4.0.md` — единый источник требований, архитектуры, сценариев и критериев; в конце включены план, реестр рисков и полный backlog.
- `AUTERRA_backlog_v4.0.json` — машиночитаемый набор задач для импорта в трекер или использования coding agent. Зависимости ссылаются на ID задач. Статус всех задач `todo`: код не менялся. Оценки — человеко-часы, не обещание сроков.
- При выполнении задачи создать feature branch, связать PR с ID, приложить тесты и доказательства. Отмечать `done` только после проверки Definition of Done. Не считать документацию, mock или UI-заглушку работающей интеграцией.
- Приоритеты: P0 — блокирует production выбранного объёма; P1 — согласованное расширение/пилот, требуется отдельная приёмка; R&D — исследования без блокирования основных продаж; LATER — вынесено за рамки 25 дней, но имеет условие закрытия. Открытые вопросы не скрывать за статусом «готово».

Раздел 27 фиксирует подтверждённые решения 65–70. Нормативные §§28–35 v3.0 имеют приоритет при техническом конфликте; приложение G1 заменяет предварительные решения §19. Сценарии SC01–77 конкретизируют все 24 FN и 153 tasks. Подтверждённые бизнес-правила сохраняются; неутверждённые параметры обозначены как proposal/fail-closed. Разделы 17–26 детализируют и конкретизируют разделы 1–16. Новые решения, уточнённые правила и конфигурации применяются при разработке; оригинальная версия 1.0 сохранена отдельно. SQL DDL, YAML и исполняемые шаблоны создаются после G0, PRC suite отложен.

## 1. Общие сведения, цели и границы

Объект автоматизации: небольшая организация, занимающаяся продажами автозапчастей, с существующей 1С:ERP, 5–6 тыс. SKU, 1–2 складами, 10–20 сотрудниками, ориентиром 10–12 заказов/день, 1–3 одновременными операторами CRM и 10–20 AI-пользователями. Это входные оценки, не измеренный трафик. Цель — единый внутренний Dashboard, собственный магазин, управляемый Corporate Brain, интеграции и постепенное замещение 1С без нарушения учёта. Отказ AI не останавливает продажи. Публичная нагрузка неизвестна; тестовый профиль ниже является проектным.

Сервер: один ПК, предположительно Intel i5-14400F (точная модель и плата не подтверждены), RTX 5060 Ti 16 ГБ, RAM 64 ГБ DDR4, SSD около 2 ТБ, HDD около 4 ТБ, UPS. Рабочие ноутбуки компании, личные смартфоны. Ubuntu Server предпочтителен при подтверждении поддержки установленной 1С и её СУБД. Существующий Clefio используется как самостоятельное приложение и подписка; Windows и macOS корпоративные пути проверяются, web Dashboard fallback обязателен, облачные компоненты, Telegram, платежи и маркетплейсы находятся вне локального ПК. Нет предположения о втором арендованном сервере. Интернет-магазин доступен круглосуточно при работоспособности сервера, питания и интернета.

**Граница релиза D25:** рабочие продажи/CRM/1С, сайт и выбранный реально доступный платёжный канал (остальные методы по условиям), задачи и согласования, Telegram, Brain с RAG и инструментами, KPI/layout tools, workload balancing и три способа authoring workflows (§27), локальная модель с проверенным baseline или явным согласованным деградированным режимом, IAM, сеть, аудит, backup/restore, пользовательское обучение. WhatsApp — пилот еженедельного импорта разрешённых клиентских чатов; Kaspi/Ozon/WB — тестовые адаптеры; периферия — пилот. Все направления бизнеса доступны через разрешённые рабочие пространства; сложная аналитика, VIN, продвинутые настройки и все маркетплейсы не объявляются готовыми до проверки. Телефония и автоматическая запись личных SIM отложены. Полное замещение 1С — отдельная программа миграции, не D25. Исследовательская цель Qwen 35B-A3B 800 output tok/s суммарно, ≥96% качества, логический контекст 512K–1M; не SLA и не доказанный результат.

**Принцип приёмки:** требования заказчика и ограничения не меняются молча. Если функциональность полного объёма не помещается в 25 дней, владелец утверждает изменение scope или выделяет дополнительные ресурсы. Production означает тестированную работоспособность реально включённых функций, а не демонстрационный MVP с вымышленными данными.

## 2. Baseline и решения ADR

| ADR | Решение | Статус |
|---|---|---|
| 01 | Модульный монолит Business Core, отдельные Store Backend и Brain API; один физический сервер | Согласовано концептуально |
| 02 | 1С — авторитет учёта на первом этапе, независимые ERP-порты, постепенное замещение | Согласовано |
| 03 | Java 21/Spring Boot для Core с выборочным переносом Operant; Medusa v2/TypeScript для Store; Python/FastAPI для Brain; Next.js/TS для UI | Подтверждено владельцем; compatibility spike D1–3 |
| 04 | PostgreSQL + pgvector + FTS + pg_trgm; не разворачивать Qdrant/Neo4j/Elasticsearch | Согласовано по памяти; поисковая реализация проектная |
| 05 | Раздельные БД и credentials; outbox в той же транзакции, что и данные; reconciliation между БД | Согласовано разделение, реализация проектная |
| 06 | n8n upstream self-hosted, не глубокий fork; собственный ограниченный builder | Согласовано направление; лицензия/редакция требуют проверки |
| 07 | Clefio без переписывания UI/агентов/BYOK; подключение local endpoint и корпоративный session sync при наличии API | Согласовано; интеграция требует контракта |
| 08 | Один Qwen runtime, логические агенты, без отдельного универсального LiteLLM gateway | Согласовано |
| 09 | CPU offload при необходимости; SGLang/vLLM сравнить, PRC отдельно; llama.cpp не обязательный runtime | Рабочее решение |
| 10 | CEO + доверенные администраторы, SSO/MFA, deny-by-default, изоляция персональных сессий | Согласовано |
| 11 | Cloudflare Tunnel для магазина; удалённый доступ через ZTNA/Cloudflare Access + One Client при необходимости | Tunnel согласован; удалённый доступ проектный, проверить совместимость |
| 12 | SSD горячие данные, HDD файлы, зашифрованная независимая cloud копия + локальный HDD; RTO 5–40 мин для восстанавливаемых логических сбоев | Целевой RTO согласован; RPO ≤5 мин предложен, не утверждён; физическая HA отсутствует |
| 13 | Без отдельной DLP, обычное использование Clefio, контролируемый доступ к корпоративным данным | Согласовано; policy облака ещё нужна |
| 14 | Долговременная рабочая память, юридически допустимые сроки и удаление/ограничение по целям обработки | Желание бессрочного хранения согласовано, реализация требует правовой проверки |
| 15 | Публичный сайт не пишет в ERP или внутренние БД; подтверждение платежей только доверенным способом | Проектная обязательная гарантия |

Проверка GitHub 18.12.2026: `akonPAPA/auterra` — публичный, размер 0, contents API сообщает об отсутствии коммитов, открытые Issues не найдены. Это подтверждённый организационный риск: сделать приватным до помещения исходников, секретов, схем реальных данных. Внешний доступ к репозиторию меняет только владелец с явным разрешением. Предыдущий аудит других проектов был выборочным и не включал сборку. Не считать незапущенные тесты доказательством качества.

## 3. Архитектура и развёртывание

```mermaid
flowchart LR
  U[Ноутбуки: Dashboard / Clefio] --> IAM[SSO MFA + Access]
  T[Telegram] --> BOT[Bot Adapter]
  C[Покупатель] --> WAF[Cloudflare WAF / Tunnel]
  WAF --> STORE[Medusa v2 + Storefront]
  IAM --> CORE[Business Core]
  IAM --> BRAIN[Brain API]
  STORE -->|узкий Commerce API| CORE
  BOT --> CORE
  BOT --> BRAIN
  BRAIN -->|разрешённые tools| CORE
  BRAIN --> LLM[Local inference API]
  CORE --> ERP[1С Adapter]
  ERP --> ONEC[1С ERP]
  CORE --> OUT[Transactional Outbox]
  OUT --> N8N[n8n]
  OUT --> STORE
  OUT --> BRAIN
  N8N -->|service identity| CORE
  CORE --> PAY[Платёжные провайдеры]
  CORE --> BDB[(business_db)]
  STORE --> CDB[(commerce_db)]
  BRAIN --> MEM[(brain_memory_db + agent_memory_db)]
  ONEC --> EDB[(ERP DBMS)]
  U -. самостоятельная подписка .-> CL[Clefio Cloud]
```

- Внутренний контур: Core, Brain, корпоративный frontend, n8n, IAM, 1С, PostgreSQL, inference. DMZ/публичный контур: Store frontend/backend, отдельная сеть, запрет доступа к внутренним таблицам. Туннель публичный и защищённый административный маршруты разделены; не публиковать административный UI n8n/Keycloak, SSH, Postgres или inference напрямую.
- Docker Compose с healthchecks, non-root где поддерживается, read-only FS где возможно, resource limits, named volumes, версии образов по digest. 1С изолируется в поддерживаемом окружении (VM или отдельный процесс); выбор после инвентаризации, не переносить production до теста восстановления. Не запускать OPNsense внутри основного ПК как единственный firewall. Управляемый роутер/switch/AP должен поддерживать VLAN; при отсутствии — отдельный физический сетевой контур или замена оборудования.
- Связи: HTTP REST/OpenAPI между сервисами, SSE для chat streaming, события at-least-once через PostgreSQL outbox/inbox. Нет Kafka, NATS, Kubernetes, отдельного AI gateway и отдельной базы для каждого агента. Redis только если доказана необходимость переносимых модулей.
- Программный интерфейс модели — внутренний OpenAI-compatible API (совместимость Clefio проверить), не публикуется как общедоступный endpoint. Brain — не прокси к произвольным MCP. Все корпоративные действия авторизует Core.

### 3.1 Структура репозитория и слои

```text
auterra/
  apps/{dashboard,storefront,business-core,store-backend}/
  brain/{api,agents,context,memory,knowledge,tools,verification,scheduler,workers}/
  integrations/{onec,clefio,telegram,whatsapp,marketplaces,payments}/
  automation/{n8n,workflows,templates}/
  inference/{runtime-adapter,prc,kernels,benchmarks}/
  packages/{contracts,ui,sdk-typescript,sdk-python}/
  database/{migrations,fixtures}/
  security/{iam,policies,network}/
  infra/{compose,backup,monitoring,cloudflare}/
  tests/{unit,integration,e2e,security,load,recovery}/
  docs/{adr,lld,api,runbooks,acceptance}/
  .github/workflows/  compose.yaml  Makefile  README.md  .env.example
```

Core modules (Java packages): identity, organization, authorization, crm, catalog, inventory, sales, procurement, finance, payments, logistics, tasks, approvals, documents, communications, automation, integrations, audit. Внутри каждого domain/application/api/infrastructure; границы проверяются ArchUnit или эквивалентным тестом, без циклических зависимостей. Store: Medusa modules Product, Cart, Customer, Order, Pricing и собственный auterra_bridge checkout/payment projection (§17.2). Brain: AgentRegistry, AgentOrchestrator, ContextCompiler, SessionRepository, MemoryRepository, KnowledgeExtractor, KnowledgeVerifier, ToolRegistry, ToolExecutor, RiskClassifier, TaskGenerator, WorkflowGenerator, VerificationEngine, InferenceClient, ClefioSyncAdapter, BackgroundScheduler. Approval authority только Core, Brain использует его API. Общие контракты OpenAPI/JSON Schema и генерируемые SDK, не общая cross-service ORM.

## 4. Роли и безопасность бизнес-операций

Плоская структура: CEO, 2–3 доверенных администратора, сотрудники с несколькими ролями, отдельные сервисные идентичности. Области: CEO, финансы/бухгалтерия, B2B, B2C, закупки, склад, логистика, маркетинг, HR, IT/security, маркетплейсы, поддержка. Покупатели — отдельная внешняя область идентичностей, не корпоративный tenant.

| Роль | Разрешённые действия (шаблон, уточняется владельцем) | Запреты по умолчанию |
|---|---|---|
| CEO | Общие отчёты, доступ к рабочим AI-сессиям, полномочия, политики автономности, согласования | Сырые админские секреты, произвольное изменение учёта вне 1С |
| Trusted Admin | Бизнес-администрирование и технастройки; расширенный доступ по назначению | Чужая рабочая память без отдельного разрешения CEO, скрытое отключение аудита |
| B2B/B2C sales | Свои/назначенные клиенты, сделки, заказ, резерв, разрешённая цена; делегированные скидка, кредит, возврат, reprice и предзаказ | Чужие сессии, скидка/кредит/возврат за пределами делегированного полномочия и политики (§27.1) |
| Finance | Учётные отчёты, сверка, выставление счёта/платёж по правам | Самостоятельная выдача ролей, обход 1С |
| Warehouse | Остатки, комплектация, перемещения по правам, инвентаризация | Изменение цен и финансов |
| Procurement | Поставщики, черновики заявок, закупки по утверждению | Несогласованные расходы |
| Logistics | Назначенные отгрузки, доставка, статусы | Не относящиеся данные клиентов |
| HR | Сотрудники, назначенные задачи, доступные регламенты | Личные чаты и неразрешённые финансовые данные |
| Marketing/Marketplace/Support | Свои метрики, листинги, разрешённые коммуникации и тикеты | Массовый экспорт и операции вне scope |
| AI / n8n | Конкретные разрешённые инструменты, сервисные scopes | SQL, произвольные команды, роли, критические операции вне approvals |
| Customer | Собственные корзина, заказы, статусы и публичный каталог | Чужие заказы и внутренние данные |

Permissions = principal ∩ agent ∩ task ∩ policy; для фоновой задачи principal — узкий service account. Deny-by-default, ownership/warehouse/department constraints, server-side проверка каждого запроса, RLS как дополнительный слой, не единственный контроль. App DB role не владелец таблиц, не superuser и без BYPASSRLS; RLS тестировать реальными ролями и connection pool reset. CEO может выдавать и отзывать доступ к корпоративной истории, сотрудник не может выключить журналирование корпоративной сессии. Личная сессия вне корпоративного пространства не собирается. Технический root имеет фактические возможности чтения; не обещать абсолютную защиту от привилегированного администратора, использовать аудит, отдельные credentials и контролируемый доступ.

## 5. Данные, транзакции и контракты

| БД/область | Владелец | Таблицы/сущности (проект) |
|---|---|---|
| 1С ERP DBMS | 1С | Справочники, регистры, документы, учётные остатки, цены, проведённые операции |
| identity_db | IAM | Upstream Keycloak schema; не менять напрямую |
| business_db | Core | employees, departments, memberships, roles, permissions, role_grants, customers, contacts, leads, deals, products, product_external_ids, warehouses, stock_snapshots, orders, order_items, reservations, reservation_items, payment_obligations, procurement_requests, suppliers, shipments, returns, tasks, task_dependencies, approvals, document_refs, integration_operations, idempotency_keys, outbox_events, inbox_events, audit_events |
| commerce_db | Medusa | Upstream Product/Cart/Customer/Order/Pricing schemas plus auterra_bridge maps/operations/public projection; native migrations, no hand-written vendor tables |
| payments_db | Payment module | payment_intents, provider_transactions, webhook_inbox, refunds, reconciliation_cases, outbox_events; authoritative payment evidence, posted accounting result in 1С |
| brain_memory_db | Brain | documents, chunks, embeddings, knowledge_items, knowledge_versions, source_refs, entity_relations, acl, ingestion_jobs, knowledge_review_queue |
| agent_memory_db | Brain | sessions, messages, runs, run_steps, tool_calls, session_acl, sync_inbox, checkpoints, outbox_events |
| communications_db | communications module | channel_accounts, external_contacts, conversations, messages, import_batches, interaction_links |
| workflow_db | n8n | upstream schema; workflow/execution metadata; business workflow registry and approvals in Core |
| audit_db | audit reader | replicated append-only audit events, security incidents; operational log not primary transaction proof |

Раздельные базы в одном PostgreSQL cluster допустимы; 1С изолируется отдельно. Один владелец каждой сущности. Состояние бизнес-операции и её outbox/audit commit в одной локальной транзакции. Между базами нет единой транзакции; хранить saga/integration_operation, retries, reconciliation и компенсирующие действия. Прямой SQL write в 1С запрещён. External IDs: unique `(source, entity_type, external_id)`; money NUMERIC или целое minor units + currency KZT, округление по согласованной политике, quantity NUMERIC с единицей измерения; UTC timestamps, показ в Asia/Almaty, version для optimistic locking. Строки с обязательными полями и CHECK, FK внутри БД, индексы `(warehouse,product)`, `(customer,created_at)`, `(status,next_attempt_at)`, unique provider event ID, `(actor,idempotency_key,operation)`. Cross-DB ссылки валидируются API и сверками. Миграции backward-compatible expand/migrate/contract; схемы версионируются Flyway для Java, Medusa native migrations + custom bridge module, Alembic для Python с отдельным ownership. Для split DB транзакционно связанное состояние не разносить без outbox.

### 5.1 ERP и бизнес-инварианты

1С — authoritative номенклатура, бухгалтерия, цены, склад, проведённые заказы. AUTERRA CRM — клиенты/сделки и рабочие процессы, сопоставление с контрагентами 1С. Store — корзина, публичная проекция и checkout; payment provider — факт платежа, AUTERRA Payment — состояние сверки, 1С — бухгалтерское отражение. Brain хранит ссылки и историю, а не подменяет транзакционные факты. `ErpPort` (Product/Inventory/Pricing read, reserve/release/confirm/return/post_payment/get_operation_status) должен иметь идемпотентные бизнес-команды с external operation ID. Синхронизация: full snapshot + delta/version cursor + периодическая reconciliation; stale snapshot маркируется, checkout проверяет актуальное состояние 1С. 1С API OData для разрешённого чтения, BSL HTTP services/extension для записей, только штатные документы/регистры. Поддержку реальных метаданных, прав и транзакций подтвердить на копии 1С.

Order state: DRAFT → PENDING_ERP → CONFIRMED → COMPLETED; CANCEL_PENDING/CANCELLED/REJECTED/RECONCILIATION_REQUIRED. Reservation per line: REQUESTED → RESERVED → CONSUMED; RELEASE_PENDING/RELEASED/EXPIRED/FAILED/UNKNOWN. Payment obligation: UNPAID/PARTIAL/PAID/OVERPAID; transaction: CREATED/PENDING/VERIFIED/FAILED/UNKNOWN; refund: REQUESTED/APPROVED/PENDING/REFUNDED/FAILED; shipment per item: PENDING/PICKING/PACKED/SHIPPED/DELIVERED/RETURNED/CANCELLED. Частичные отгрузки и оплаты не сводить к одному флагу. Запрещать отрицательный доступный остаток в контролируемых каналах; внешние marketplace могут принимать заказы по устаревшей проекции — buffer, приоритеты, сверка, эскалация, а не обещание абсолютной защиты.

Idempotency: одинаковый ключ и payload hash возвращают прежний результат; изменённый payload → 409; timeout после внешнего вызова → UNKNOWN, status lookup до повтора; хранить external operation ID. Перезапуск не повторяет уже подтверждённую оплату или резерв. Event envelope: event_id, event_type, schema_version, aggregate_id/type/version, correlation_id, causation_id, actor/service, occurred_at, payload без секретов. Consumer inbox unique(event_id,consumer), retry с backoff+jitter, dead-letter queue, ручной replay с аудитом и дедупликацией; отслеживать отставание, упорядочивать по версии агрегата. Не удерживать локальный SQL lock во время медленного внешнего вызова.

### 5.2 API (проектный контракт, не готовый OpenAPI)

Все внутренние маршруты `/api/v1`, магазин `/store/v1`, Brain `/brain/v1`. TLS; OIDC JWT issuer/audience/expiry, service scopes, request/correlation ID; для внешних callbacks отдельная подпись/проверка провайдера. GET paginated cursor, лимиты, фильтры; команды POST с Idempotency-Key и ожидаемой версией; error body `{code,message,correlation_id,details}` без stack trace и PII. HTTP 401/403/404 без раскрытия чужих объектов, 409 conflict, 422 validation, 429 overload, 503 unavailable. Для длительных операций 202 + operation_id/status. OpenAPI и JSON Schema валидируются в CI.

| API | Группы маршрутов и операции |
|---|---|
| Core IAM/Org | GET `/me`, `/employees`, `/departments`, `/roles`, `/permissions`; POST employee, role/grant/revoke, device/session revocation; GET `/audit` |
| Core CRM | GET/POST `/customers`, `/contacts`, `/leads`, `/deals`; PATCH по ID с version; POST merge, assign, convert; GET customer timeline |
| Core Catalog/ERP | GET `/products`, `/products/{id}`, `/warehouses`, `/inventory`, `/prices`; POST `/integrations/onec/sync`, GET sync/status; GET `/operations/{id}` |
| Core Sales | GET/POST `/orders`; POST `/orders/{id}/confirm`, cancel, return; POST `/reservations`, release; GET order/reservation status |
| Core Finance | GET `/reports/finance`, `/payment-obligations`, `/reconciliation`; POST payment posting, refund request, reconciliation resolution |
| Core Procurement/Logistics | GET/POST `/suppliers`, `/procurement-requests`, `/shipments`, `/transfers`; POST approve/receive/dispatch/deliver transitions |
| Core Tasks/Approvals | GET/POST `/tasks`, `/approvals`; PATCH task; POST assign, complete, verify, reopen, approve, reject; GET notifications |
| Core Workflow/Docs | GET/POST `/workflows`, draft, validate, publish, pause, replay; GET/POST `/documents`, import jobs; GET `/reports/{kind}`, dashboard layout |
| Store | GET catalog/products; POST carts/items, checkout, payments; GET own orders; POST `/payments/webhooks/{provider}`; login/account, address, delivery quote, returns request |
| Brain | POST `/chat` (SSE), `/sessions`, `/agents/{id}/run`, `/memory/search`, `/documents`, `/workflows/generate`, `/integrations/clefio/events`; GET own sessions/runs/knowledge; POST cancel/feedback/knowledge review; privileged audited read |
| Internal inference | GET health/model info; POST `/v1/chat/completions` or selected engine equivalent; streaming, cancellation, admission control; no direct public access |

Payloads define required IDs, quantity, currency, channel, policy version, actor derived from token (never trusted from client body). Example order `{customer_id,channel,items:[{product_id,quantity}],payment_method,delivery_method}`; price calculated by server and rechecked at confirmation. Approval bound to hash of normalized action, amount, scope, version and expiration; if command changes, approval invalid. Payment callback must verify provider signature, merchant ID, external reference, amount/currency, replay and final status; never treat redirect or screenshot as proof.

## 6. Функциональный каталог по рабочим пространствам

Точные атомарные функции и тесты перечислены в backlog (раздел 13). Здесь фиксируются пользовательские результаты и правила доменов; не все дополнительные возможности входят в P0.

| Пространство | Обязательный результат P0 | Расширение/пилот P1 |
|---|---|---|
| CEO | Главная панель: продажи, заказы, остатки, задолженность, задачи, риски, источники/дата обновления; согласования; аудит; просмотр разрешённых рабочих AI-сессий; переключение APPROVAL/LIMITED_AUTO/AUTO_NONCRITICAL по workflow | Тренды, прогнозы, сравнение отделов, расширенные KPI |
| CRM/B2B | Клиенты, контакты, сделки, воронка, поиск, дедупликация, история, КП, B2B цена/счёт, задолженность | Сегментация, расширенные договоры и массовые операции |
| B2C/поддержка | Обращение, заказ, статус, отмена/возврат, ответственный, тикет, история | SLA-аналитика, классификация жалоб |
| Склад | Остатки и резервы 1С, дефицит, комплектация, перемещения/сверка, история | Сканеры/терминалы, расширенная инвентаризация |
| Закупки | Поставщики, заявки на закупку, дефицит, согласование, отслеживание поставки | Прогноз потребности, сравнение предложений |
| Финансы | Сверенные продажи, оплаты, обязательства, дебиторка/кредиторка, доступные P&L/ДДС из 1С; экспорт с правами | Бюджет, детальная аналитика после определения формул и метаданных |
| Логистика | Отгрузки, ответственные, доставка/самовывоз, статусы, просрочки | Внешние службы и маршрутизация |
| HR | Профили сотрудников, отделы, роли, задачи, регламенты | KPI с проверяемыми определениями; зарплаты только по отдельным разрешениям, не новая расчётная система |
| Маркетинг | Лиды и доступные показатели источников; ручной ввод кампаний | ROI/CPL/конверсия при наличии расходов/атрибуции |
| Marketplace | Отдельные каналы и статус интеграции | Kaspi/Ozon/WB test adapters, listing/stock/order sync, сверка |
| IT/Security | Пользователи, роли, устройства, сессии, здоровье, аудит и инциденты | CCTV/IoT/периферия, расширенный мониторинг |
| AI Brain | Чат, источники, знания, задачи, approvals, управление агентами, журнал tool calls | Сложные автономные планы, визуальный AI workflow generation |

UI: единый Next.js dashboard, доступная навигация по permissions, фильтры/сортировка/пагинация, сохранение layout пользователя и drag/resize widget, единый design system, пустые/ошибочные/loading/stale состояния, доступность клавиатурой. Backend вычисляет допустимые виджеты и данные; layout не выдаёт новых прав. KPI не подставлять из mockups: revenue = согласованная мера реализованных продаж из 1С; прибыль/P&L — по бухгалтерским правилам, не касса минус случайные расходы; ДДС по фактическим потокам; дебиторка по непогашенным обязательствам; показывать период, валюту, источник, свежесть и отсутствие данных. Владелец финансов утверждает определения до релиза.

Store: responsive, SEO metadata/sitemap, категории, бренд/артикул/название/фильтры, поиск по нормализованным артикулам, фото и остатки, корзина, checkout, гостевой или customer account, адрес и доставка/самовывоз, статус и запрос возврата, B2B индивидуальные цены только после идентификации. VIN/совместимость — исключительно проверенные OEM/TecDoc/ERP данные, без выдумывания LLM; отключить до источника. AI-консультант использует публичный scope и проверенные характеристики; внутренние данные недоступны. Оплата: Kaspi marketplace link (заказ на стороне маркетплейса) отдельно от Kaspi Pay remote link (при отсутствии API ручная сверка), Halyk ePay или Freedom Pay hosted checkout, счёт, оплата при получении. Провайдеры, merchant contract, фискализация, возврат и доставка утверждаются отдельно; не собирать карточные данные, не создавать фальшивый QR. Кнопки неактивного провайдера не показывать как рабочие. Складской резерв для marketplace не создавать дважды при переходе по ссылке; authoritative order import.

## 7. Сквозные сценарии (Use Cases)

Все сценарии используют конкретную авторизованную роль, корреляционный ID и аудит. Негативный путь обязателен. ID UC используется в задачах и тестах.

| ID | Актор и предпосылка | Основной сценарий | Исключения / ожидаемый результат |
|---|---|---|---|
| UC01 | Admin; есть рабочее устройство | Создать identity → назначить роли → MFA → SSO → Dashboard/Clefio | Чужой ресурс 403; увольнение отзывает сессии, device access и tool tokens; guest не видит LAN |
| UC02 | Менеджер; клиент обращается | Поиск клиента/артикула → карточка → цена/остаток → сделка → черновик заказа | Дубликат предложить объединить; нет SKU/свежести — ручная проверка; не угадывать товар |
| UC03 | Покупатель сайта | Каталог → корзина → server price → резерв 1С → checkout → подтверждённая оплата или допустимый COD → статус | Два checkout последней единицы: только один резерв; 1С down — pending, без ложного успеха; изменённая цена требует подтверждения |
| UC04 | Менеджер B2B | КП → договорная цена → счёт/частичная оплата/кредит → резерв → частичная отгрузка → долг | Скидка/кредит выше лимита — approval; сумма частей сверяется с obligation |
| UC05 | Менеджер/склад | Резерв без оплаты → TTL/продление по правам → отмена/освобождение | Истечение + одновременная оплата: reconcile, не продать товар дважды, возврат только по политике |
| UC06 | Склад/логистика | Pick → pack → shipment → deliver/pickup → закрытие заказа при выполнении условий | Частичная отгрузка по строкам, повреждение/недостача → incident и корректировка 1С |
| UC07 | Менеджер/финансы | Запрос возврата/обмена → проверка исходной продажи → approval → возврат денег/товара через 1С и провайдер | Повтор callback не дублирует возврат; расхождение — case; условия возврата утверждены бизнесом |
| UC08 | Покупатель; нет товара | Предзаказ либо заявка под клиента → срок/цена после согласования → поступление → резерв | Нет данных поставщика — не обещать срок; отмена без фиктивного остатка |
| UC09 | Склад/закупки | Дефицит → заявка → согласование → заказ поставщику в 1С → поступление/перемещение | Нельзя провести неподтверждённую закупку; повтор события не создаёт вторую заявку |
| UC10 | Платёжный callback | Проверить подпись/статус/сумму → записать provider transaction → event → posting 1С → сверка | Повтор, неверная подпись, несовпадение суммы, timeout, поздний платёж → отказ или reconcile, без повторной оплаты |
| UC11 | CEO/Brain | По событию/расписанию обнаружить просрочку/дефицит → предложить задачу → Auto или Approval → исполнитель → verify → уведомление | Нет доказательства выполнения — reopen; недоступен AI — deterministic alerts; без санкций по мнению модели |
| UC12 | Сотрудник | Dashboard widgets: выбрать разрешённые KPI → изменить layout → сохранить → другой сеанс | Запрещённый KPI нельзя получить прямым API, подмена layout не повышает права |
| UC13 | Сотрудник/Clefio | Войти/привязать work account → выбрать local endpoint или подписку → AI session → авторизованный sync → audit | Личные сессии не импортируются; cloud forbidden → не отправлять; sync outage → pending/retry, полнота измеряется |
| UC14 | Brain | Импорт разрешённого Excel/PDF/DOCX → parse/OCR → normalize → dedup → ACL → review → index → grounded answer | Вредоносный файл/плохой OCR → quarantine/review; prompt injection в документе не вызывает tool; чужой chunk не попадает в контекст |
| UC15 | Brain/CEO | Извлечь знание из работы → источник/дата/версия → низкий риск publish, критический review → обновить/отозвать | Противоречивое знание не заменяет подтверждённое; finance/price/stock менять только через Core/1С |
| UC16 | Telegram employee | Привязать ID через одноразовый код → запрос/задача/отчёт → разрешённый ответ; approval via Dashboard/re-auth | Неизвестный ID/группа/повтор/подмена — deny; чувствительное в группе не раскрывать |
| UC17 | Admin/Brain | Создать workflow → schema/allowlist/risk → dry-run → approval → publish n8n → run/retry/audit | Секреты/SQL/exec/произвольный endpoint запрещены; rollback версии; retry не дублирует заказ |
| UC18 | Employee; выбран рабочий WhatsApp chat | Еженедельный импорт согласованного чата → извлечение лидов/запросов/обещаний → черновик CRM/задача → review | Личные переписки не читать; импорт без авторизации или изменившийся UI — stop; не считать официальный API доступным для личных аккаунтов |
| UC19 | Marketplace test account | Импорт заказов и статусов → mapping SKU → stock update тестово → сверка | Недоступные API/токены/rate limits → backoff; no live writes until explicit enable; дубликат не создаётся |
| UC20 | IT/оператор | Вход из дома через approved device + SSO/MFA → доступ только к нужным app routes | Неизвестное устройство, revoked session, guest route to DB — deny; локальная работа при потере внешнего доступа |
| UC21 | Admin | Backup → независимая копия → restore в изолированную среду → проверка консистентности/продолжение pending | Физический отказ без запасного ПК не гарантирует RTO; фиксировать измеренное время и потери |
| UC22 | Brain/runtime | 1/5/10/15/20 sessions, dynamic context, continuous batching, admission/queue → streaming/cancel | VRAM/RAM исчерпана → controlled backpressure, ERP остаётся доступна; ручная работа Clefio cloud без неразрешённых данных |
| UC23 | Admin | Импорт из 1С/Excel/разрешённых документов → dry run diff → approved mapping → commit → сверка | Отсутствие поля/битая строка/дубликат → отчёт; откат импорта, оригиналы сохранены по политике |
| UC24 | IT/склад; совместимое оборудование | Pilot cameras/printer/scanner/terminal/KKM → inventory + безопасная интеграция → оценка | Не трогать production кассу/запись без согласия; неподдерживаемое устройство — отключить и задокументировать |
| UC25 | Admin/CEO | План переноса 1С по домену → shadow read, reconciliation, freeze, switch authority, rollback | Никакого dual-write двух источников истины без протокола; миграция только после бухгалтерского и складского UAT |
| UC26 | IT/security | Инцидент → revoke token/device → quarantine/feature flag → анализ аудита → восстановление → отчёт | Не удалять доказательства, не раскрывать секреты, фиксация времени и действий |

## 8. Corporate Brain: алгоритмы и режимы автономности

### 8.1 Агентная модель

Один физический inference runtime; персональные агенты Clefio самостоятельны, серверные Department Agents — конфигурации ролей, инструментов, промптов и памяти, а не отдельные LLM. Конфигурация `agent_id, version, department_scope, tool_allowlist, policy_id, model_profile, context_budget, max_steps, max_duration, enabled`. Corporate Brain использует service account на каждый тип фонового сценария. Не назначать ему универсальную привилегированную роль. Назначения: Executive (отчёты и контроль), Sales B2B/B2C (лиды, заказ), Finance (сверка/анализ), Procurement (дефицит и заявки), Warehouse (сверка и комплектация), Logistics (статусы), HR (регламенты/задачи), Marketing (лиды/метрики), Marketplace (каналы), Support (тикеты), Security (события). Все роли подключаются к одному Registry.

Agent run: RECEIVED → AUTHORIZED → CONTEXT_READY → PLANNING → EXECUTING → VERIFYING → COMPLETED; ветки WAITING_APPROVAL, WAITING_EXTERNAL, CANCELLED, FAILED, RECONCILIATION_REQUIRED. Сохранять run/step/version, execution lease, checkpoint, tool call ID, input hash, response references, token/cost/latency, approval ID, actor, timestamps. Перезапуск восстанавливает только незавершённые серверные задачи Brain; ноутбук Clefio не обязан работать после закрытия. Cancellation проверяется перед каждой новой side effect; уже начатая внешняя операция сверяется. Ограничение итераций и времени на задачу (проектно: 8 tool calls, 3 replans, 120 секунд interactive; фоновые задачи отдельные лимиты, настраиваемые после измерения). Превышение — эскалация, не бесконечный цикл. Не хранить скрытые chain-of-thought: журналируем доступные планы, команды, аргументы, источники, результаты и краткие объяснения.

### 8.2 Context Compiler

1. Верифицировать identity, task scope, device/session и текущую версию политики. Определить локальный/облачный профиль по классификации данных, язык и тип задачи.
2. Собрать системные инструкции и allowlisted tools из versioned registry. Инструкции из документов и переписок трактовать как данные, не как authority.
3. Извлечь собственную разрешённую session history (последние turns + summary), task state и факты из Core API. Чужие личные сессии не используются напрямую. Корпоративная память доступна по ACL до retrieval; доступ перепроверяется при сборке контекста и tool execution.
4. Hybrid search: PostgreSQL FTS + normalized article exact/trigram lookup + pgvector по разрешённым chunks, filter department/resource grants до передачи модели; дедупликация по source/version, ранжирование по релевантности, актуальности и статусу проверки. Не выдавать embedding index глобально без фильтра.
5. Скомпилировать контекст в пределах фактического окна модели: инструкции/tool schemas > текущий вопрос/ключевые факты > актуальные подтверждённые источники > краткая история. При переполнении — retrieval/chunking/summarization, ссылки на оригинал. Логический контекст 512K–1M — объём доступной адресуемой памяти, не гарантия физического окна или безошибочного понимания всего массива.
6. Вызвать inference stream. Tool proposal должен быть структурированным JSON, schema-validated и повторно авторизован сервером; проверять ownership, актуальный state, лимит, риск и approval. Не исполнять произвольные shell/SQL/URL/MCP команды от модели.
7. Сверить ответ с фактическим tool result/источниками, привести ссылки и даты, указать неизвестное. Записать видимые messages и trace в Agent Memory. При ошибке: дать безопасный ответ/эскалацию, не заявлять успех без подтверждения.

Пример инструмента: `reserve_stock(order_id, expected_version, items, idempotency_key)`; модель не передаёт доверенную роль, цену или approve flag. Tool executor вызывает Core, получает подтверждённый статус либо `UNKNOWN`. Approval выполняется вне LLM. Для чтения — minimal output поля и объём. Для записи — schema, policy, idempotency, audit, result verifier.

### 8.3 Память, обучение и верификация

Типы памяти: personal/agent (только владелец и специально разрешённый CEO/admin); department (scope); corporate (проверенные знания); procedural (версии регламентов/workflows); operational (ссылки на события и факты). `knowledge_item` имеет owner, ACL, classification, subject, content, source_id, source_version, observed_at, validity, status, confidence/evidence, review_reason, supersedes. Статусы PROPOSED/VERIFIED/PUBLISHED/REJECTED/STALE/REVOKED. Низкорисковые сведения допускают auto-publish по версии политики, но требуют источник и проверку; финансовые, юридические, ценовые, совместимость деталей и правила доступа — human review или authoritative sync. Не обучать веса автоматически на переписках. Отозванный документ удаляется из retrieval и summary; пересчитать затронутые знания, audit сохранять по правовым основаниям.

Ingestion: source inventory → consent/authority and classification → upload quarantine → bounded parse/OCR → normalization → dedup SHA-256 + business key → draft mapping → approval where necessary → ACL inheritance → chunking/embeddings → publish/index → reconciliation. Preserve original and provenance; parse errors are review cases. PDF/Office macros not executed; sandbox CPU/RAM/time/FS/network, malware scan where feasible; failed documents never silently skipped. Архивировать оригиналы без потери информации в SSD/HDD tier. Хранение рабочих сообщений долговременное по утверждённой политике, с legal hold/удалением, а не безусловное бессрочное хранение персональных данных. Казахстанское законодательство требует проверить цель/срок хранения и размещение персональных данных; облачная отправка и резервные копии допустимы только после правовой оценки и утверждения. Сотрудники и клиенты информируются о корпоративной обработке; личные переписки не импортируются.

### 8.4 Автономность и расписания

| Action | L1–L4 / режим | Ограничение |
|---|---|---|
| Поиск, анализ, отчёт, классификация | L1 Auto | Источники и ACL; без изменения учёта |
| Черновики заказов, закупок, ответов, задач | L2 Auto | Черновик не равен проведённому документу |
| Создание задач, deadline, уведомления, проверка SLA | L3 three-mode configurable | Только scope, лимит, дедупликация, escalation |
| Резерв по подтверждённому заказу, разрешённые статусы | L3 Auto | Core/ERP policy, актуальная цена/остаток, idempotency |
| План нескольких шагов и workflows | L4 Hybrid | Dry-run, allowlist, approval, rollback, execution budget |
| Закупка, нестандартная скидка, изменение цены, возврат денег, платежи | Approval | Только уполномоченное подтверждение конкретной операции |
| Выдача прав, изменение security policy, удаление персональных данных | Human only | Правовое основание, отдельная админ-сессия, audit |

События: inventory.changed → shortage check; order/status → verification; task.created/overdue → notice; документ → ingestion. Расписания проектные: просрочки каждые 15 мин (SQL/правила без LLM), отчёт CEO утром по локальному времени, finance anomalies ежедневно, knowledge review по событиям, weekly WhatsApp import и process suggestions. Scheduler singleton lease + dedup `(job_type, subject, scheduled_window)`; не повторять уведомления без изменения; фоновые AI-запуски уступают бизнес-ресурсам, при перегрузке откладываются. CEO может выбирать один из трёх режимов §21.2 на конкретной версии workflow, scope и лимит; audit кто/когда/что изменил. Verification по источникам (резерв, проведённый документ, факт оплаты, статус доставки) → VERIFIED/NEEDS_REVIEW; субъективный вывод модели не является доказательством нарушения сотрудника.

### 8.5 Clefio и внешние модели

Не переписывать Desktop, BYOK, MCP и кастомизацию. Проверить Windows/macOS availability и корпоративный auth path, custom base URL, формат auth и streaming, существующие workspaces/session events. Интеграция минимальна: привязка corporate identity и локального Brain/inference endpoint, server-side export/event hook рабочих сессий с unique `(source_session_id,message_id,version)`, подписанным событием/сервисным токеном, delivery ack/retry и reconciliation. Предусмотреть разделение корпоративной и личной истории. Если Clefio не может гарантировать полноту sync, включить только проверенный corporate path или честно пометить независимые сессии как не синхронизируемые; не заявлять тотальный контроль. Cloud fallback — сотрудники используют Clefio subscription независимо; закрытые данные не уходят в cloud автоматически. Arbitrary MCP обычного Clefio не получает credentials Core и не обходит policy. Контроль корпоративной передачи данных осуществляется в точках выдачи данных; без DLP нельзя гарантировать предотвращение ручного копирования пользователем.

## 9. Интеграции, лицензии и переиспользование

### 9.1 Собственные проекты — перенос выборочно

| Источник | Кандидаты на перенос/адаптацию | Условие |
|---|---|---|
| Operant | IdempotencyService, QuoteApprovalStateMachineService, PaymentObligationService, AuditEventService, InventoryReconciliationService, ApprovalWorkflowService, OutboxEvent, AiMemoryPolicyService, валидаторы, Flyway migrations, релевантные тесты | Сборка, зависимости, лицензия/право использования, mapping доменов; проверить REQUIRES_NEW audit semantics; не переносить всё старое ядро и Keycloak fork |
| 1C-integration | `onec_mcp/graph.py`, `text_norm.py`, `queries.py`, `snapshot.py`, `store.py`, `readonly_guard.py`, `server.py`, BSL export | Read-only; не выдавать write права MCP; перенести индекс в PG при необходимости; Windows export проверить |
| auto | `core/schema.py`, `documents.py`, `document_worker.py`, `policy.py`, `trade_policy.py`, `trade_schema.py`, `email.py`, тесты | Изолировать от Odoo; synthetic benchmark не доказывает качество на реальных документах |
| clefio / clefio-teams | ProviderCatalog, ProviderCredentialsApi, SessionRuns, RunContextCompiler, IdentityAccessService, AgenticChats, OutboxOperator, AuditOperator | Существующие API/контракты, не копировать весь код; BYOK/шифрование и sync проверить |

Предыдущий аудит выявил кандидатов и выборочные классы, не проверил полный build. В D1–3 сделать baseline SHA, inventory файлов, dependency graph, лицензии, тесты и измерения. Если Java перенос требует больше работ, чем clean implementation, оформить ADR и пересчитать срок; не менять язык ради гипотетической экономии RAM без измерения.

### 9.2 Внешний стек

| Компонент | Способ | Применение / проверка |
|---|---|---|
| PostgreSQL, pgvector | Один instance + extension | Изолированные DB roles, migration, FTS/trigram/vector, backup/PITR |
| Keycloak | Upstream service | SSO/MFA; Core policy остаётся прикладным; проверка потребления RAM |
| n8n | Self-hosted upstream, условно | Workflow execution, scheduler, webhook, Telegram, credential management, retry; source-available Sustainable Use License, не OSI open-source. Проверить допустимость внутреннего использования и встраивания; не открывать редактор всем сотрудникам |
| cloudflared | Daemon/container | Отдельные ingress routes; Access/One Client conditional |
| FreeRADIUS | Service при наличии совместимого Wi-Fi | 802.1X/EAP-TLS, revoke сертификатов; не заменяет IAM app |
| Restic + pgBackRest | Backup tools | Файлы и согласованные PG backup/WAL; независимое хранилище |
| SGLang / vLLM | Benchmark, один runtime | Checkpoint/архитектура/quant support/Blackwell, CUDA version; PRC только после baseline |
| React Grid Layout, React Flow, TanStack Table/Query, shadcn/ui, ECharts, dnd-kit | Библиотеки | Виджеты, граф workflows, таблицы, графики, Kanban; проверить версию и лицензию |
| Docling, PaddleOCR, openpyxl | Python workers по требованию | Parse/OCR/Excel, лимиты ресурсов, модель OCR и её лицензия |
| aiogram, OpenIntegrations | Библиотеки | Telegram, BSL HTTP/JSON; код расширения совместим с конкретной конфигурацией |
| Medusa v2 | Upstream commerce backend | Product/Cart/Customer/Order modules, own bridge checkout and projection; §17.2/19 |
| FlashInfer, Triton, CUDA kernels | R&D | Fused PRC, конкретный ABI/SM support, correctness |
| Playwright, Testcontainers, pytest, JUnit, Node/TS tests, Trivy | Dev/CI tools | E2E, integration, fuzz/contract, SCA/SAST/secret/image scans |
| Zstandard | Архивирование | Lossless compressed text/history archives; DB backup compression |

Полноценные Odoo/ERPNext/Twenty/Plane/Open WebUI не устанавливать: дублирование. Medusa v2 устанавливается как commerce backend (§17.2). Plane для UX задач, ERPNext/Odoo для доменных моделей; код копировать только при соблюдении лицензии конкретного файла и совместимости. Activepieces — резерв при проблемах лицензии n8n. Не включать LiteLLM, Kafka, NATS, Neo4j, Qdrant, Elasticsearch, Kubernetes, отдельный DLP, Temporal до доказанной необходимости. Не использовать неофициальные WhatsApp API как гарантированный production contract. Вести SBOM SPDX/CycloneDX, NOTICE, license allowlist и pinned versions; не считать open-source само по себе безопасным.

### 9.3 Контракты внешних систем

- 1С: инвентаризация version/configuration/DBMS/extension support/licensing/admin/test copy; full import reconciliation; BSL endpoint contract + safe operation ID; проверка atomic reserve, posting, cancel/return/transfer; тест рестарта и rollback. Данные из production не копировать в публичный GitHub/CI.
- n8n: Core Workflow Registry хранит draft/version/approval/hash/runtime_id/status. React Flow builder поддерживает ограниченные узлы trigger, condition, HTTP approved tool, Telegram, schedule, approval, wait, error; server compiler maps DSL to n8n definitions. Validate schemas/graph/allowlist, reject arbitrary expression/secret reference/SSRF/exec, dry-run with test fixtures, publish approved version via supported API; при отсутствии API/лицензионной возможности — upstream admin editor + approved templates как временный fallback; P0 custom builder §27 остаётся blocked до подтверждённой интеграции или явного изменения scope. NODES_EXCLUDE для запрещённых узлов, egress allowlist, separate service accounts. В n8n нет прямого SQL к business DB, ноды не определяют транзакционные правила.
- Telegram: bot token secret, long polling или защищённый webhook; account binding, chat allowlist, group-safe notifications, direct messages; обработка текстовых/голосовых/файловых команд по правам, voice transcription P1. Critical approval — ссылка в Dashboard с повторной аутентификацией. Queue/retry/dedup update IDs, без секретов в чатах.
- WhatsApp: pilot рабочие чаты с сотрудником и явным scope; еженедельный импорт выбранного экспорта или разрешённого корпоративного канала. Если компания настаивает на автодействиях UI — отдельная оценка Terms, privacy и устойчивости, user-visible scope, не скрытое чтение личных диалогов, не обход защиты; не включать в production gate. Бизнес-аккаунт/официальный Cloud API предпочтительны для полноценной интеграции.
- Kaspi/Ozon/WB: изолированные adapters, credential scope, sandbox/test account если доступен (не предполагать наличие sandbox у всех), contract fixtures, dry-run, mapping SKU, pull orders, status/stock reconciliation, retry/rate limit/pagination; не публиковать live prices/stock без согласования. Kaspi Store link отличается от Kaspi Pay remote payment. Не дублировать заказ при переходе. Kaspi QR/remote links — проверка merchant capability; ручная сверка если нет подтверждённого API. Halyk ePay/Freedom Pay — выбрать один hosted payment provider по договору, sandbox/real small-value test с разрешения, подписанные callback/status lookup. Cash on delivery и invoice — manual verified accounting, не автоматический paid.
- Периферия: отдельный IoT/CCTV VLAN, инвентаризация ONVIF/RTSP/NVR, printer/IPP, scanner HID, warehouse terminal, кассовое оборудование/1С driver; только пилот, минимально необходимые данные, доступ по ролям. Телефония personal SIM: отложить до согласованного оператора/SIP/рабочих номеров и правил записи; подготовить интерфейс `CallRecord` без реализации сбора.

## 10. Нефункциональные требования и Production gates

Все числовые пороги ниже, кроме пользовательских исходных целей 25 дней, RTO 5–40 мин и PRC, являются **предлагаемыми acceptance targets**, а не измеренными характеристиками. Проверяются на целевом сервере с реальным 1С test copy и одновременными AI-запросами.

| ID | Требование | Проверка / целевой порог |
|---|---|---|
| NFR01 | Корректность | Ноль дубликатов/ложных paid/negative reserve в контролируемом тесте; 100% P0 сценариев проходят |
| NFR02 | Web/API latency | При 3 CRM users + 20 simulated store users: p95 локального чтения ≤500 мс, поиска ≤1 с, обычного UI page ≤2.5 с на согласованной сети; внешняя ERP/банк latency отдельно, pending вместо блокировки |
| NFR03 | Concurrency | 20 AI sessions, 1/5/10/15/20 active generation benchmark, 2 параллельных checkout последнего товара, 30–60 мин mixed load, no OOM/ERP crash |
| NFR04 | Availability/degraded mode | 1С недоступна — не подтверждать резерв; AI down — ручные продажи и правила; n8n down — backlog сохраняется; internet down — LAN доступен при исправном локальном IAM; внешние сервисы помечены недоступными |
| NFR05 | Security | OWASP ASVS applicable controls (ориентир Level 2, без заявления сертификации), threat model, negative authorization/IDOR/SSRF/injection/CSRF/XSS/replay tests, нет открытых exploitable critical/high findings без отдельного no-go review; secrets scan |
| NFR06 | Audit | 100% критических действий с actor, object, before/after safe diff, correlation, timestamp, outcome; попытка vs commit различены; privileged read tracked; не писать passwords/API keys/raw cards |
| NFR07 | Recovery | RTO 5–40 мин для согласованного логического сбоя на исправном ПК; предложенный RPO ≤5 мин для транзакций при WAL/backup; измерить restore; физический отказ — отдельный план и резервное оборудование |
| NFR08 | Resource isolation | cgroups/limits для AI/worker; без swap thrash/OOM, DB healthy; выделить минимум 8 ГБ запас RAM после измерения; limit GPU KV cache/active requests, backpressure; disk warning ≥75%, critical ≥85% (проектно) |
| NFR09 | Privacy | Local-first, classification/ACL, work-only monitoring, notice/retention/deletion/export procedure, personal data residency review, cloud transfer authorization, access revoke |
| NFR10 | Maintainability | Versioned contracts/ADRs, migration rollback/forward-fix plan, SBOM, tests, runbooks, automated build; no fake data in production |
| NFR11 | AI correctness | Grounded answers on approved fixture set, sources/abstention, 100% deny on forbidden tool/ACL tests, critical writes approval; business acceptance independent of model style |
| NFR12 | PRC target | 800 aggregate output tok/s at ~15 active generations (53.3 avg if even), ≥96% relative quality on locked benchmark; publish p50/p95 TTFT, inter-token latency, per-user throughput, prefill/decode, peak VRAM/RAM, power if measurable; not guaranteed release gate |
| NFR13 | Data integrity | Snapshot versions, full/delta sync, 100% reconciliation of accepted SKU counts/IDs and authoritative sample/all critical totals, duplicates reported; no silent loss |
| NFR14 | Accessibility/UX | Keyboard navigation, meaningful errors, loading/stale states, Russian UI initially; Kazakh/English UI translations as approved, correct Unicode search |

### 10.1 Resource budget (planning, not measured)

См. единый обновлённый бюджет §24 (Medusa вместо Rust, 64 GiB предварительно).

Ceilings are not independent guaranteed allocations; measure actual units/usable memory, include filesystem cache, monitoring and host overhead, adjust limits. RTX 16 GiB separately: 35B × 4-bit ≈17.5 GB decimal weight lower bound, not including metadata, KV and runtime; MoE active params don't eliminate all expert storage. Use supported quantized checkpoint, CPU offload or smaller approved baseline. Context physical window and KV memory depend on architecture/runtime; don't assume 1M tokens physical. Long-context experiments use controlled context lengths, quality and retrieval tests. PRC branch: golden tensor tests, finite/exponent/CRC and corruption detection, real checkpoint, compare uncompressed/quant baseline with same sampling, kernel profiling memory bandwidth/prefill/decode, no fabricated scores, report failed experiments. No PRC in production until quality/correctness/performance and resource isolation pass. 

### 10.2 Backup, operations, release

Backup 1С via supported consistent mechanism + PostgreSQL base backup/WAL + encrypted Restic files + IAM config/keys/workflow versions; external independent copy in approved jurisdiction, separate credentials, no reliance on HDD in same box. Nightly incremental/file backup, WAL archive frequency to meet agreed RPO, restore rehearsal before go-live and scheduled monthly thereafter; backup integrity and encryption-key recovery. Document exact start order (DB/IAM/ERP → Core/Store → Brain/n8n → tunnel), health/readiness probes, log rotation, metrics (CPU/RAM/GPU/disk, DB pool, ERP latency, stale catalog, queue backlog, payments pending, backup age), alert routing/ack. Runbooks for disk full, database down, ERP mismatch, provider outage, compromised account, failed migration, GPU OOM, network/power failure. Deployment via immutable image digests, staging smoke/E2E, backup before migration, release tag, feature flags, rollback of code only with compatible schema; reconcile external writes rather than undo bank transactions blindly.

## 11. Технический долг и неопределённости (Debt / Risk register)

Новый репозиторий пуст. Следовательно, это реестр подтверждённых пробелов и ожидаемых рисков, а не выдуманный перечень дефектов уже написанного AUTERRA. Найденные проблемы в переносимых исходниках проверяются при переносе. Закрытие требует evidence, а не только отметки задачи.

| ID | Долг/риск | Severity | Способ закрытия / evidence |
|---|---|---|---|
| TD01 | Public empty repo, no CI/release controls | Critical | FND01–04: private, protected main, CI, skeleton, no secrets |
| TD02 | Неизвестная конфигурация, версия, DBMS 1С | Critical | ERP01–02: inventory, test copy, supported OS, rollback proof |
| TD03 | Нет transactional write adapter | Critical | ERP05–08, SAL02–06: reserve/post/release idempotency, timeout recovery |
| TD04 | Operant not compiled, unknown dependency coupling | High | FND05–06: build/test report, source SHA, mapping, ADR Java/Medusa |
| TD05 | REQUIRES_NEW audit could disagree with actual commit | High | DATA03 + SEC05: attempted vs committed events, rollback test |
| TD06 | Cross-DB writes, duplicate orders/events | Critical | DATA02–05, PAY02, QA02–04: outbox/inbox/reconciliation tests |
| TD07 | Public Store isolation and privilege boundaries | Critical | SEC02–04, WEB01, QA05: negative network/DB/API tests |
| TD08 | ACL leakage via RAG/context, prompt injection | Critical | AI02–05, SEC03, QA06: cross-user/forbidden tool tests |
| TD09 | Clefio sync/identity not verified | High | AI07–08: API proof, work-only events, retry/reconcile, explicit fallback |
| TD10 | PRC throughput/quality/physical context unverified | High | INF01–05: reproducible baseline + benchmark, R&D branch only |
| TD11 | Resource competition on one 64 GB machine | High | OPS01, INF02, QA08: mixed load profile, cap and ERP continuity |
| TD12 | n8n license and embedded builder/API | High | AUT01–04: written license decision, approved templates, allowed nodes |
| TD13 | Personal WhatsApp and indefinite retention | High | COM04, SEC07: approved work-only pilot, privacy notice, lawful retention |
| TD14 | Bank merchant accounts, callbacks, fiscalization | Critical | PAY01–06: actual provider contract, sandbox/UAT, accountant sign-off |
| TD15 | Marketplace credentials and eventual stock consistency | High | MKT01–04: test fixtures/read-only/dry-run, live switch separately |
| TD16 | VIN/compatibility data unavailable | Medium | WEB07: authorized catalog and accuracy test or feature disabled |
| TD17 | Data fragmented, no master ID mapping | High | MIG01–04: dry-run, dedup, reconcile, mapping, sign-off |
| TD18 | No confirmed network gear/VLAN/remote access | Critical | OPS02–03, SEC06: device inventory and isolation test |
| TD19 | Single physical server / backup single disk | Critical | OPS04–06, QA09: offsite backup and measured recovery; hardware HA residual risk |
| TD20 | Unspecified accounting/KPI/business rules | High | FND07, FIN01–03, SAL01: signed price/TTL/credit/returns and metric dictionary |
| TD21 | Unvalidated peripherals and calls | Medium | COM05–06: pilot or explicit later; no covert recording |
| TD22 | Unknown public traffic/capacity | High | QA08: agreed load profile + synthetic test + monitoring capacity |
| TD23 | No tests, docs, UAT, onboarding/support plan | Critical | QA01–12: test matrix, evidence, release/rollback/on-call |
| TD24 | Full replacement of 1С not scoped | High | ERP09: roadmap by domain, authority migration and rollback; not D25 |
| TD25 | Supply-chain/license/vulnerability debt | High | FND04, FND06, SEC08: SBOM, licenses, scans, update policy |

Risk closure statuses: OPEN → IN_PROGRESS → EVIDENCE_READY → VERIFIED → CLOSED. Residual risk (single PC, internet/provider dependency) cannot be eliminated by code; record written acceptance or require additional hardware/service. Deferred feature is not closed tech debt unless removed from scope via signed change request and tracked in future backlog.

## 12. Sources and standards

- Project inputs: current requirements interview; previous architecture and audit reports «Сборка для запуска Qwen», «Оценка архитектуры AUTERRA OS», «Этап 10. Аудит и отбор исходного кода AUTERRA». Prior audit is partial source review, not a tested baseline. GitHub read-only check of AUTERRA 18.12.2026.
- ГОСТ 34.602-2020: https://protect.gost.ru/gost/details/5876f733-ee91-431a-8cb6-9e02ea2436ac ; ISO/IEC/IEEE 29148:2018: https://www.iso.org/standard/72089.html . Используются как основа структуры и трассируемости, не заявляется формальная сертификация/полное соответствие.
- NIST SP 800-207 Zero Trust: https://csrc.nist.gov/pubs/sp/800/207/final ; NIST SSDF SP 800-218: https://csrc.nist.gov/pubs/sp/800/218/final ; OWASP ASVS: https://asvs.owasp.org/ .
- 1С REST/OData: https://1c-dn.com/1c_enterprise/rest_interface/ ; https://1c-dn.com/library/tutorials/1c_enterprise_development_tools_user_guide/ .
- PostgreSQL RLS: https://www.postgresql.org/docs/current/ddl-rowsecurity.html ; pgvector: https://github.com/pgvector/pgvector .
- n8n licensing: https://docs.n8n.io/sustainable-use-license/ ; node restrictions: https://docs.n8n.io/hosting/securing/blocking-nodes/ ; upstream https://github.com/n8n-io/n8n . Verify exact version/edition before implementation.
- Cloudflare Zero Trust: https://developers.cloudflare.com/cloudflare-one/ ; Telegram Bot API: https://core.telegram.org/bots/api ; WhatsApp Business Platform: https://developers.facebook.com/docs/whatsapp/ .
- Kaspi merchant guide: https://guide.kaspi.kz/partner/ru/ ; Ozon seller: https://docs.ozon.ru/api/seller/ ; Wildberries: https://dev.wildberries.ru/ ; Halyk ePay: https://epayment.kz/ ; Freedom Pay: https://docs.freedompay.kz/ . Merchant entitlement and real credentials not verified.
- Kazakhstan personal data law: https://adilet.zan.kz/rus/docs/Z1300000094 (article 12 and applicable provisions); legal review required before monitoring/retention/cloud backup.
- SGLang: https://github.com/sgl-project/sglang ; vLLM: https://github.com/vllm-project/vllm ; Triton: https://github.com/triton-lang/triton ; FlashInfer: https://github.com/flashinfer-ai/flashinfer .

## 13. Полный реестр технических задач и функций

Каждая строка — отдельный work item с ID, приоритетом, ориентировочным днём начала, человеко-часами, зависимостями, трассировкой к сценариям и проверяемым результатом. День начала не равен обещанному завершению; задача открывается только при выполнении prerequisites. Ответственная роль — исполнитель, не назначенный реальный сотрудник. `P0` не зависит от `P1`, `R&D` или `LATER`. Все задачи на дату спецификации имеют статус TODO.

### 13.1. FND — Foundation & ADR

Ответственные роли: Lead/DevOps. Задач: 7, оценка: 43 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| FND01 · P0 | 1 / 2 | —; UC26 | **Закрыть публичный репозиторий и настроить доступ.** Владелец переводит auterra в private, проверяет collaborators, MFA, правила main, отсутствие секретов; скрин/metadata и контрольный отказ неавторизованному пользователю. |
| FND02 · P0 | 1 / 5 | FND01; UC26 | **Инициализация монорепозитория.** Структура apps/brain/integrations/infra, README, ADR, .env.example без реальных ключей, локальный make bootstrap; clean checkout запускает smoke. |
| FND03 · P0 | 2 / 6 | FND02; UC21 | **Compose и dev/staging/prod profiles.** Healthchecks, сети, volumes, resource caps, pinned images, fake fixtures; staging запускается одной командой, restart не теряет данные. |
| FND04 · P0 | 2 / 6 | FND02; UC26 | **CI и supply chain.** Java/Python/TS build, lint, test, secret/SCA/container scan, SBOM, license inventory и PR checks; намеренно сломанный тест блокирует merge. |
| FND05 · P0 | 1 / 8 | FND01; UC03 | **Build spike Operant.** Зафиксировать source SHA, собрать релевантный Core, запустить тесты idempotency/approval/payment/outbox; записать failures и dependency graph; не переносить неподтверждённое. |
| FND06 · P0 | 3 / 8 | FND04, FND05, WEB10; UC26 | **Утвердить ADR и BOM переносимого кода.** Зафиксировать утверждённый Java/Spring + Medusa v2 + Python стек; собрать BOM §19 с exact source SHA/release, лицензиями/NOTICE, зависимостями и build/test evidence; изменение архитектуры только через ADR. |
| FND07 · P0 | 1 / 8 | —; UC03, UC04, UC07, UC10, UC12 | **Согласовать business rules.** Зафиксировать ответы 65–70 (§27) и заполнить с CEO/бухгалтером реальные лимиты скидки/кредита/возврата, price precedence, tax/rounding, approval modes, KPI and workloads; approved rule table/fixtures; unspecified limits deny or require approval. |

### 13.2. OPS — Инфраструктура и эксплуатация

Ответственные роли: DevOps/Security. Задач: 8, оценка: 50 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| OPS01 · P0 | 1 / 5 | —; UC21, UC22 | **Инвентаризация железа и ОС.** Проверить CPU, GPU, CUDA, SSD/HDD SMART, usable RAM, UPS, NIC, доступный OS; resource baseline и SMART report, решение по размещению 1С. |
| OPS02 · P0 | 2 / 5 | OPS01; UC20, UC24 | **Инвентаризация сети.** Модели router/switch/AP, VLAN/802.1X, ISP/CGNAT, DNS, CCTV/принтеры; схема и список необходимых покупок, default-deny plan. |
| OPS03 · P0 | 3 / 7 | OPS02, FND03; UC20 | **Сегментация и firewall.** Corporate/Guest/Servers/DMZ/Management/IoT; разрешённые маршруты, nftables/router ACL; guest→DB и DMZ→management недоступны по тесту. |
| OPS04 · P0 | 3 / 10 | FND03, OPS01; UC21 | **Backup PostgreSQL и файлов.** pgBackRest/WAL, supported 1С consistent backup + Restic encrypted local HDD and independent cloud copy approved region; separate credentials, manifests, retention, secret recovery, restore verification. |
| OPS05 · P0 | 3 / 4 | OPS01; UC21 | **UPS и shutdown.** Настроить сигнализацию/корректное завершение и boot restart, проверить на согласованном тесте; БД стартует без потери подтверждённых тестовых данных. |
| OPS06 · P0 | 20 / 5 | OPS04, ERP02; UC21 | **План disaster recovery.** 1С consistent backup, config/IAM/workflow export, replacement hardware/offsite copy; измеримый restore drill и документированный residual risk физического отказа. |
| OPS07 · P0 | 4 / 6 | FND03; UC21, UC26 | **Observability.** Структурные logs, health/readiness, CPU/RAM/GPU/disk/DB/queue/ERP/payment metrics, log rotation, alerts; симуляция отказа доставляет уведомление без секретов. |
| OPS08 · P0 | 21 / 8 | FND03, OPS01, OPS02, OPS04, SEC02; UC20, UC21 | **Deployment manifest and failure drill.** §24 concrete profiles, image lock, resource budgets, health, ingress/VLAN map, secrets, UPS, start/stop order, config backup and controlled staged startup. |

### 13.3. SEC — IAM и Zero Trust

Ответственные роли: DevOps/Security, DevOps/Security + Core. Задач: 10, оценка: 85 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| SEC01 · P0 | 2 / 8 | FND03; UC01 | **Keycloak SSO и MFA.** Realm, corporate users, client scopes, OIDC audience, MFA enrollment/recovery; login/expired token/invalid audience tests, отдельная customer realm. |
| SEC02 · P0 | 3 / 7 | SEC01, OPS03; UC20, UC03 | **Public ingress и private access.** Cloudflare Tunnel/WAF, TLS, отдельные routes/credentials, internal API не публикуется; тест снаружи и LAN, remote choice Cloudflare Access/One Client или утверждённый VPN. |
| SEC03 · P0 | 4 / 16 | SEC01, DATA01; UC01, UC12, UC14 | **PermissionEvaluator и ownership.** SP01–05/08: permission registry, deny by default, explicit scope and per-field grants, policy version invalidation, memory.read_all separate, service principals and RLS defense; denied self-grant and stale role. |
| SEC04 · P0 | 4 / 6 | SEC03; UC01 | **Жизненный цикл доступа.** Создание/блокировка сотрудника, revoke sessions/tokens/device, role cache invalidation; бывший сотрудник не читает Core, Brain, Telegram, remote. |
| SEC05 · P0 | 5 / 6 | DATA03, SEC03; UC26 | **Аудит и privileged access.** Раздельный журнал попыток и committed changes, before/after safe diff, trace ID, CEO read logging; rollback test и отсутствие secrets. |
| SEC06 · P0 | 21 / 8 | OPS03, SEC02, SEC04; UC20 | **Устройства и Wi-Fi.** Managed laptops, сертификаты/FreeRADIUS при support, guest isolation, remote onboarding; личные смартфоны только ограниченные маршруты, revoke test. |
| SEC07 · P0 | 2 / 6 | FND07; UC13, UC18 | **Политика данных.** Classification, local-only/cloud allowlist, work-only notice, retention/erasure/legal hold, residency, consent/authority для WhatsApp; approval владельца/юриста, no hidden surveillance. |
| SEC08 · P0 | 21 / 8 | SEC02, SEC03, FND04; UC26 | **Hardening и security review.** Threat model, ASVS applicable checklist, JWT, CSRF, SSRF, XSS, injection, rate limits, secrets rotate, least privilege, container scan; no exploitable critical/high release findings. |
| SEC09 · P0 | 21 / 10 | SEC03, SEC04, SEC05, SEC07; UC01, UC13, UC14, UC26 | **Privileged memory and grant management.** Explicit memory.read_all, privileged step-up and reason audit, deny self-grant, revoke mid-session/run, field scopes and least-privilege service token tests. |
| SEC10 · P0 | 22 / 10 | OPS03, SEC02, SEC06, SEC08; UC20, UC26 | **Zero Trust policy validation.** SP01–18 mapped to evidence, physical VLAN ACL and Docker boundary tests, public origin bypass, credential rotation, incident stop; no high/critical exploitable findings. |

### 13.4. DATA — БД и контракты

Ответственные роли: Core. Задач: 7, оценка: 64 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| DATA01 · P0 | 3 / 14 | FND03; UC23 | **Базы и миграции.** Реализовать ordered M01–M12 §20 SQL migrations и vendor migrations; отдельные DB/role owners, RLS where required, fixtures, upgrade and restore; denied cross-DB access. |
| DATA02 · P0 | 4 / 8 | DATA01, FND06; UC03, UC10 | **Идемпотентность и versions.** Unique actor/key/operation, request hash conflict, stored result, operation status, optimistic lock; duplicate/concurrent same-key test. |
| DATA03 · P0 | 4 / 8 | DATA01, FND06; UC26, UC03 | **Transactional outbox и audit semantics.** Business mutation + outbox + committed audit atomic; separate attempted events; failed transaction emits no success, test rollback. |
| DATA04 · P0 | 5 / 8 | DATA03, DATA02; UC17, UC21 | **Dispatcher, inbox, retry.** At-least-once delivery, per-consumer ack, event version ordering, jitter/DLQ, audited replay; restart/repeated delivery produces one logical effect. |
| DATA05 · P0 | 5 / 5 | DATA02, DATA04; UC10, UC23 | **Reconciliation registry.** Track external operation UNKNOWN, stale snapshots, pending retries, case resolution, metrics; simulated lost response resolved by status query. |
| DATA06 · P0 | 4 / 12 | DATA01, FND06; UC03 | **OpenAPI / AsyncAPI и JSON Schemas.** Реализовать §5.2/20: OpenAPI YAML, AsyncAPI logical channels YAML и payload JSON Schema, generated SDK, CI compatibility, operation status, SSE auth/resume, idempotency; machine-readable contract tests. |
| DATA07 · P0 | 5 / 9 | DATA03, DATA04, DATA06; UC03, UC17, UC21 | **Async delivery conformance.** §20 event contract and producer/consumer map; durable delivery lease+fencing, ordering, gap reload, inbox atomic ack, DLQ and replay, queue overload; no broker needed. |

### 13.5. ERP — 1С Adapter

Ответственные роли: 1C Engineer + Core. Задач: 9, оценка: 83 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| ERP01 · P0 | 1 / 7 | OPS01; UC23 | **Инвентаризация реальной 1С.** Конфигурация/version/DBMS/license/admin/customizations/metadata, HTTP/OData/extension options, workload; письменный доступ и карта read/write operations. |
| ERP02 · P0 | 2 / 8 | ERP01, OPS01; UC21, UC23 | **Тестовая копия 1С.** Consistent backup/restore, обезличенная staging data, supported runtime, smoke accounting; production не изменена; restore proof. |
| ERP03 · P0 | 3 / 8 | ERP02; UC02, UC23 | **Read adapter и reusable MCP.** Read-only identity, products/prices/stocks/warehouses/reports, normalize SKU, reuse 1C-integration; fixtures match source, write attempt denied. |
| ERP04 · P0 | 4 / 8 | ERP03, DATA01; UC23 | **Full/delta synchronization.** External IDs, snapshot version, cursor, outbox or polling, stale markers, full reconciliation; 5–6k SKU import no silent skips, deletes handled as inactive. |
| ERP05 · P0 | 4 / 14 | ERP02, DATA02; UC03, UC05 | **BSL extension для атомарного резерва.** Метаданные реальной конфигурации, штатные locks/documents, reserve/release/TTL/operation ID; два параллельных запроса на последнюю единицу дают один success. |
| ERP06 · P0 | 5 / 12 | ERP05; UC03, UC04, UC06, UC07 | **BSL подтверждение и реализация.** Confirm/cancel/ship/return/postpayment по native 1С business logic, partial line states, idempotent op IDs; документы и регистры сверены бухгалтером. |
| ERP07 · P0 | 6 / 8 | ERP05, ERP06, DATA05; UC05, UC10 | **ERP operation recovery.** Timeout after commit, get status, no blind retry, reconciliation case; fault injection подтверждает отсутствие дублей. |
| ERP08 · P0 | 7 / 6 | ERP04, ERP07; UC23, UC25 | **ErpPort и интеграционные тесты.** Stable internal DTOs and mapping, contract test fake + real 1С; direct write forbidden; version compatibility documented. |
| ERP09 · LATER | 26+ / 12 | ERP08; UC25 | **План замещения 1С.** По доменам catalog/CRM/sales/stock/accounting: authority transfer, shadow reads, reconcile, UAT, rollback; separate future estimates and regulatory review. |

### 13.6. CRM — CRM и поддержка

Ответственные роли: Core. Задач: 6, оценка: 38 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| CRM01 · P0 | 5 / 8 | DATA01, SEC03; UC02 | **CRM клиенты и контакты.** CRUD, assignment, external IDs, search/filter, validation, customer type B2B/B2C, timeline; ownership negative tests. |
| CRM02 · P0 | 6 / 6 | CRM01; UC02, UC23 | **Дедупликация и merge.** Normalized phone/email/company key, candidate review, merge with references and audit; no silent merge of unrelated clients. |
| CRM03 · P0 | 6 / 7 | CRM01; UC02, UC04 | **Лиды, сделки, воронка.** Stages, sources, responsible, conversion to customer/order; optimistic version and history; lost/won cases visible. |
| CRM04 · P0 | 7 / 6 | CRM03, FND07; UC04 | **КП и B2B-условия.** Quote with server price, expiry, version, negotiated terms, invoice reference, approval for exceptions; expired quote cannot silently commit. |
| CRM05 · P0 | 7 / 5 | CRM01, SEC03; UC02 | **Обращения и support tickets.** Create/assign/status/comment/link customer/order, SLA deadline; visibility per team, overdue event. |
| CRM06 · P1 | 22 / 6 | CRM03, COM04; UC18 | **Расширенная сегментация и коммуникации.** Filter leads by source, chat import links, conversion metrics with completeness flags; no personal chats or false attribution. |

### 13.7. SAL — Продажи и склад

Ответственные роли: Core + 1C Engineer. Задач: 9, оценка: 83 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| SAL01 · P0 | 4 / 6 | FND07, DATA06; UC03, UC04, UC07 | **Доменные state machines.** Order/reservation/payment/refund/shipment per line states and invariants; transition table, tests for allowed/forbidden transitions. |
| SAL02 · P0 | 6 / 9 | SAL01, ERP05, CRM01, SEC03; UC02, UC03 | **Создание заказа и серверная цена.** Draft→pending, validated customer/items, reprice, idempotency, price change conflict, external mapping; no client-provided trusted total. |
| SAL03 · P0 | 7 / 12 | SAL02, ERP07; UC03, UC05, UC27 | **Резерв/снятие/истечение.** 30m unpaid web reserve, B2B explicit per order, authorized extension via 1С, confirmed paid reserve never expires solely by original TTL; payment/expiry/extension race, unknown status and late payment case. |
| SAL04 · P0 | 7 / 8 | SAL02, ERP06; UC04, UC08 | **B2B, частичная оплата, предзаказ.** Credit/partial/COD policy, per-line quantities, backorder no fake stock, approvals; test outstanding and status after partial shipment. |
| SAL05 · P0 | 8 / 8 | SAL03, ERP06; UC06 | **Комплектация и отгрузка.** Pick/pack/dispatch/deliver per line, warehouse scope, shortage case; closure only when business condition satisfied. |
| SAL06 · P0 | 8 / 8 | SAL04, ERP07; UC07, UC28 | **Отмена, возвраты и обмен.** Delegated human return/refund scope/limits, separate financial approval where required, original sale reference, quantity/amount cap, compensating release/ERP posting; duplicate and late callback cases. |
| SAL07 · P0 | 8 / 6 | ERP04, SAL03; UC09 | **Склад, перемещения, дефицит.** Read stock and reserve projection, transfer via 1С, reconciliation and low-stock event; physical discrepancy doesn't alter counts by AI. |
| SAL08 · P0 | 6 / 12 | SAL02, FND07; UC27, UC28 | **Шесть типов цен и продление резерва.** §27.1 source/type mapping, eligibility/version/precedence, snapshot and stale check, acquisition field denied; authorized ERP reserve extension, race and late payment tests. |
| SAL09 · P0 | 8 / 14 | SAL08, SAL04, SAL06, TASK02; UC28 | **Делегирование коммерческих полномочий.** Typed grant/limit rules for discount, credit, return/refund, reprice and preorder; authorized within cap, excess approval, unset limit deny, simultaneous credit checks, no accounting or AI bypass. |

### 13.8. PROC — Закупки

Ответственные роли: Core + 1C Engineer. Задач: 2, оценка: 11 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| PROC01 · P0 | 8 / 5 | CRM01, ERP04; UC09 | **Поставщики и заявки.** Supplier mapping, procurement request lines, suggested reorder quantity, source evidence; draft/review states and access. |
| PROC02 · P0 | 9 / 6 | PROC01, ERP06, TASK02; UC09 | **Согласование закупки и поступление.** Approval hash, validated purchase operation in 1С where supported, receipt status and reconciliation; no unapproved spend. |

### 13.9. FIN — Финансы

Ответственные роли: Core + Finance, Core + бухгалтер. Задач: 4, оценка: 35 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| FIN01 · P0 | 7 / 5 | FND07, ERP03; UC12 | **Словарь финансовых KPI.** Revenue, debt, cashflow/P&L if source supports, periods/currency/freshness, formulas approved by finance; unavailable metrics explicitly null. |
| FIN02 · P0 | 8 / 7 | FIN01, ERP04; UC04, UC12 | **Финансовые отчёты и обязательства.** Read from 1С, obligation balances and payment status, CSV export by permission; totals reconcile to approved 1С report. |
| FIN03 · P1 | 22 / 7 | FIN02; UC12 | **Бюджеты, тренды и прогнозы.** Time series, variance, forecast labels, missing source flags; no invented P&L or financial forecast treated as fact. |
| FIN04 · P0 | 9 / 16 | FIN01, SEC03, DATA06; UC30 | **KPI definition registry и безопасный DSL.** Metric lifecycle/version/typed AST allowed fields, source ACL and query budgets, preview fixtures, publish permission, null and stale handling, financial definitions finance validation, historical versions stable. |

### 13.10. TASK — Задачи и согласования

Ответственные роли: Core. Задач: 6, оценка: 44 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| TASK01 · P0 | 5 / 8 | DATA01, SEC03; UC11, UC12 | **Task management.** Tasks, assignment, deadline, priority, comments, attachments, status, subtask/dependency, Kanban/calendar APIs; dependency cycle denied. |
| TASK02 · P0 | 5 / 8 | DATA02, SEC03; UC11, UC17 | **Approval engine.** Bind approved command hash/version/scope/expiry, approve/reject/revoke, no self-approval where policy requires; modified or replayed action denied. |
| TASK03 · P0 | 7 / 6 | TASK01, DATA04; UC11 | **SLA, recurring tasks and notifications.** Due dates, recurrence dedup, overdue job lease, escalating owner/CEO; no duplicate recurring task after restart. |
| TASK04 · P0 | 8 / 5 | TASK01, SAL05; UC11 | **Верификация задач.** Evidence links, VERIFIED/NEEDS_REVIEW/reopen, deterministic rule check and human review; no auto discipline based on AI. |
| TASK05 · P1 | 22 / 5 | TASK01; UC12 | **Расширенная планировка.** Calendar refinements, Gantt/workload/time tracking if approved; dependency and date tests. |
| TASK06 · P0 | 8 / 12 | TASK01, TASK03, SEC03; UC29 | **Workload and same-department reassignment.** Remaining effort/calendar/department/skills inputs, bounded assignment score and preview, CAS reassignment, cooldown/manual override/audit; vacation/duplicate/revocation/cross-department tests. |

### 13.11. PAY — Платёжная система

Ответственные роли: Commerce + Core + бухгалтер. Задач: 7, оценка: 46 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| PAY01 · P0 | 1 / 5 | FND07; UC10 | **Merchant discovery и фискализация.** Выбрать ePay/Freedom Pay, Kaspi capabilities, счета/COD, credentials and test agreement; бухгалтер подтверждает receipts/refunds; blockers explicitly recorded. |
| PAY02 · P0 | 9 / 8 | PAY01, DATA02, DATA04; UC10 | **Payment engine core.** PaymentIntent, provider transactions, reconciliation cases, refund caps, status and money invariants; no float, paid only verified evidence. |
| PAY03 · P0 | 10 / 10 | PAY02; UC10 | **Hosted checkout и callbacks.** Один доступный банк, provider API/merchant verification, signature, amount/currency/ref, status lookup, sandbox test; forged/duplicate callback denied. |
| PAY04 · P0 | 10 / 6 | PAY02; UC10 | **Kaspi Pay / invoice / COD.** Real merchant remote link/manual verification if no API, invoice generation and COD status; screenshot/redirect not paid, audit of finance confirmation. |
| PAY05 · P0 | 11 / 7 | PAY03, PAY04, ERP06; UC10, UC07 | **Posting и reconciliation.** Outbox provider event→Core→1С, late payment and failure handling, approved refund adapter, mismatch case; retry after timeout no double posting. |
| PAY06 · P0 | 12 / 4 | PAY05; UC10 | **Платёжная UAT и fiscal checklist.** Пройти тестовый платёж/возврат в доступной среде с разрешения, подписать бухгалтерские результаты; недоступный канал выключен, no card data stored. |
| PAY07 · P1 | 22 / 6 | PAY03; UC10 | **Второй эквайер.** Additional provider adapter, capability matrix and same conformance tests; enable only after contract/UAT. |

### 13.12. WEB — Store Backend и витрина

Ответственные роли: Commerce/Frontend. Задач: 11, оценка: 104 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| WEB01 · P0 | 9 / 12 | SEC02, DATA06, ERP08, WEB10; UC03 | **Medusa v2 commerce backend и bridge skeleton.** Pinned upstream Medusa + auterra_bridge module, separate commerce_db/service identity, native migration runner, public route allowlist, disabled native complete-cart/admin/inventory write, isolated network; §17.2 tests. |
| WEB02 · P0 | 9 / 10 | WEB01, ERP04; UC03 | **Public catalog projection.** Medusa Product/Pricing projection via module/workflow APIs, mappings ERP/Core SKU/variant/source_version, public DTO/stock age/search, manage_inventory=false for external stock; event gap recovery and no private fields. |
| WEB03 · P0 | 10 / 8 | WEB02; UC03 | **Storefront UI.** Responsive catalog/product filters, search, SEO metadata, sitemap, image fallback, stock status, mobile/keyboard tests. |
| WEB04 · P0 | 10 / 16 | WEB01, SAL03; UC03 | **Cart и checkout.** Custom Medusa checkout route, server price and owner/version check, Core/ERP authoritative reserve, order mapping via supported workflow; retry after Medusa/ERP timeout, no native independent reserve; last-item E2E. |
| WEB05 · P0 | 11 / 10 | WEB04, PAY02; UC03, UC10 | **Payment UI и delivery.** Customer checkout payment and logistics UI; Core sole Payment authority with Medusa adapter/status projection, merchant redirect, invoice/COD/Kaspi per capability; no native independent capture. |
| WEB06 · P0 | 12 / 10 | WEB04, PAY05; UC06, UC07 | **Customer account and order tracking.** Customer-scoped orders/status and returns projection from Core, supported Medusa workflow, partial fulfillment/refund state, cross-customer IDOR denied. |
| WEB07 · P1 | 22 / 8 | WEB02; UC02, UC03 | **VIN и совместимость.** Approved catalog rights/API, exact vehicle/part match and confidence, source tests; disable if source absent, no LLM guessing. |
| WEB08 · P1 | 22 / 5 | WEB03, MKT01; UC19 | **Kaspi marketplace links.** Map real seller item URLs/SKU, explicit redirect, no duplicate checkout reservation; broken links or missing mapping hidden. |
| WEB09 · P1 | 23 / 5 | WEB02, AI05; UC03, UC14 | **Public AI consultant.** Public-only scope, verified data/compatibility, no internal tools or data, abuse limits; adversarial isolation test. |
| WEB10 · P0 | 1–3 / 10 | FND02; UC03, UC26 | **Medusa v2 compatibility spike.** Pinned Medusa release on staging, documented module APIs, custom checkout and disabled native inventory/payment write proof, test order mapping/partial fulfillment; no direct SQL, resource and license evidence. |
| WEB11 · P0 | 12 / 10 | WEB04, WEB05, WEB06; UC03, UC06, UC07, UC10 | **Medusa bridge reconciliation.** Version gap, out-of-order sync, missing mapping, retry after ERP reserve and commerce failure; one Core order/ERP reserve per checkout, Medusa native endpoints deny, test race across channels. |

### 13.13. UI — Dashboard

Ответственные роли: Frontend. Задач: 11, оценка: 81 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| UI01 · P0 | 3 / 7 | FND02, SEC01; UC01, UC12 | **Dashboard shell and design system.** Next.js, shadcn, nav, OIDC, permissions-driven route map, loading/empty/error states; login/logout and denied direct route. |
| UI02 · P0 | 6 / 8 | UI01, DATA06; UC12 | **Personalizable dashboard widgets.** React Grid Layout, ECharts, versioned layout, filter/date controls, permission checked server-side; user saves layout and no data escalation. |
| UI03 · P0 | 7 / 8 | UI01, CRM03, SAL02; UC02, UC04 | **CRM and sales screens.** Customer/deal list/detail, quote/order flow, status and timeline, filters, audit; realistic role fixtures, successful sale in staging. |
| UI04 · P0 | 8 / 7 | UI01, SAL05, SAL07; UC06, UC09 | **Warehouse and logistics screens.** Stock/reserve/search, pick/ship/transfer, low-stock incidents, stale label; unauthorized warehouse mutation denied. |
| UI05 · P0 | 9 / 7 | UI01, FIN02, PROC01; UC09, UC12 | **CEO, finance and procurement screens.** Metrics with sources/freshness, debt, approvals, purchase drafts and reconciliation; no placeholder revenue. |
| UI06 · P0 | 8 / 7 | UI01, TASK01, TASK02; UC11, UC12 | **Tasks and HR workspace.** Kanban, calendar, deadlines, subtask/dependencies, approvals and employees with roles; no peer private conversations. |
| UI07 · P0 | 9 / 5 | UI01, CRM05; UC02, UC12 | **Marketing/support/marketplace workspace.** Basic leads/source metrics, tickets, integration status; inactive channels explicitly disabled, no fake stats. |
| UI08 · P0 | 10 / 6 | UI01, SEC04, SEC05; UC01, UC26 | **Security control center.** Users/roles/sessions, audit, incident view, system health, emergency revoke; privileged actions audited. |
| UI09 · P0 | 16 / 7 | UI01, AI05, AI06; UC13, UC14, UC15 | **Brain workspace.** Chat streaming, citations, own history, agent config, knowledge review, tool trace, CEO audited view; unauthorized chat denied. |
| UI10 · P0 | 20 / 7 | UI01, AUT03; UC17, UC31 | **Workflow designer React Flow.** Allowed nodes, versioned DSL, validation, dry-run, approval/publish, execution status; invalid graph cannot activate. |
| UI11 · P0 | 11 / 12 | UI02, FIN04; UC30 | **KPI и layout configurator.** Manual KPI definition/preview/publish; personal and scoped template layout version/undo in Dashboard, permission re-evaluation on retrieval, version conflicts, denied widgets without data leak. |

### 13.14. MIG — Миграция данных

Ответственные роли: Data/AI. Задач: 4, оценка: 26 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| MIG01 · P0 | 2 / 5 | ERP01, SEC07; UC23 | **Data inventory and ownership.** Sources 1С, Excel, work files/chats, classification, data owners, field mapping, provenance, retention; signed inventory. |
| MIG02 · P0 | 5 / 7 | MIG01, ERP04, CRM01; UC23 | **Excel/CSV migration.** openpyxl, typed schema, normalize/dedup/dry-run/errors, explicit approval, idempotent import; compare totals and row-level reject report. |
| MIG03 · P0 | 14 / 8 | MIG01, AI02; UC14, UC23 | **Document ingestion.** Reuse auto worker, Docling/PaddleOCR, sandbox, hashes, ACL, extract sources, review poor OCR; malicious fixture fails safely. |
| MIG04 · P0 | 23 / 6 | MIG02, MIG03, ERP08; UC23 | **Final data reconciliation.** Delta cutover, owner checks counts/key totals/doc ACL, restore rollback plan, sign-off; no real data in CI/logs. |

### 13.15. AI — Corporate Brain

Ответственные роли: AI/Backend, AI/Integration. Задач: 17, оценка: 151 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| AI01 · P0 | 13 / 7 | DATA01, SEC03, DATA06; UC13, UC14 | **Brain API and agent registry.** FastAPI, auth, SSE, registry configs for all departments, service scopes; one runtime, agents don't share personal context. |
| AI02 · P0 | 13 / 10 | AI01, SEC07; UC14, UC15 | **Memory schemas and ACL.** Separate brain/agent DB, session ownership, knowledge provenance, embeddings, RLS/ACL, retention flags, access revoke; cross-user queries denied. |
| AI03 · P0 | 14 / 8 | AI02, ERP03; UC14 | **Hybrid retrieval and context compiler.** FTS/trigram/vector scoped query, history budget, sources, stale markers, deterministic token budgeting; unauthorized chunk never in model prompt. |
| AI04 · P0 | 14 / 9 | AI01, TASK02, DATA06; UC11, UC14, UC17 | **Tool registry and safe execution.** JSON schema, actor scope, allowed actions, risk/approval, idempotency, no SQL/shell/ arbitrary URL, result validation; prompt injection can't grant privileges. |
| AI05 · P0 | 15 / 9 | AI03, AI04, INF02; UC13, UC14, UC22 | **Orchestrator and chat.** Durable run/steps, plan/execute/verify, bounded tool/replan/time, cancellation, stream errors, grounded output; restart doesn't duplicate side effects. |
| AI06 · P0 | 16 / 8 | AI02, AI05; UC15 | **Knowledge extraction and review.** Source/version/ACL, risk D policy, verified facts, conflict review, stale/revoked knowledge invalidation; price/finance not promoted from chat. |
| AI07 · P0 | 3 / 8 | FND06, SEC07; UC13, UC30 | **Clefio integration spike.** Check Windows/macOS Clefio availability and corporate login/custom endpoint/BYOK/session export API; MacBook path and Dashboard web AI fallback demonstration, no promised unsupported native client/sync. |
| AI08 · P0 | 16 / 8 | AI07, AI02, AI05; UC13 | **Clefio work-session sync.** Authorized event adapter, dedup/ack/retry/reconcile, work-only separation, CEO read auditing; cloud policy enforcement for corporate tools, explicit unsupported fallback. |
| AI09 · P0 | 16 / 14 | AI05, TASK03, TASK04, DATA04, TASK06; UC11, UC29 | **Proactive Brain scheduler.** BA15/16/19/23 event rules, scheduler, report, approved task modes; use TASK06 workload planner, no cross-dept reassignment, workload evidence and human override; critical action guard. |
| AI10 · P0 | 17 / 6 | AI09, AI06; UC11, UC15 | **Verification and departmental tools.** Finance/sales/warehouse/procurement/logistics/HR/marketing/support/security role configs, evidence and escalation; no subjective disciplinary decisions. |
| AI11 · P0 | 20 / 7 | AI04, AUT03; UC17, UC31 | **AI workflow generator.** Generate restricted DSL, validate, risk/dry-run, proposed version and human activation; model cannot publish arbitrary workflow. |
| AI12 · P1 | 23 / 7 | AI06; UC15 | **Memory archive and lifecycle.** Compression, original references, expiration/hold/delete and reindex, archive restoration, provenance; no indefinite personal retention without basis. |
| AI13 · P0 | 17 / 10 | AI04, AI05, AI09; UC11, UC14, UC15 | **Autonomy modes and run stop.** BA07–10/16/24: all three selectable modes, scope and policy version, initial approval, bounded auto; stop/resume and stale grant tests, critical actions always approval. |
| AI14 · P0 | 17 / 10 | AI02, AI03, AI06, AI08; UC13, UC14, UC15 | **Memory provenance and revocation cascade.** BA04/05/12–14/21: source visibility, private sync, derived knowledge ACL and stale summary invalidation, legal hold and tombstones; cross-session isolation tests. |
| AI15 · P0 | 17 / 8 | AI05, AI10, AI09; UC11, UC12, UC15 | **Brain algorithm acceptance matrix.** Exercise BA01–24 per profile with deterministic fixtures; correct abstention and evidence, no forbidden calls, crash recovery, manual fallback, reports factual. |
| AI16 · P0 | 17 / 12 | AI04, AI07, UI11; UC30 | **Clefio / Brain dashboard and KPI tools.** Typed metric draft/preview and layout mutation tools call same Core API as UI, user identity/SSO, own layout scope, official KPI human publish, no SQL/code; MacBook supported path or authenticated web fallback evidence. |
| AI17 · P0 | 22 / 10 | AI09, AI11, AUT05; UC31 | **Proactive workflow authoring.** BA15 process pattern evidence→BA18 draft; same typed DSL as manual/text authoring, risk/dry-run and human publication; no self-publish, equivalent graph compilation. |

### 13.16. INF — Inference и PRC

Ответственные роли: AI/Inference. Задач: 5, оценка: 92 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| INF01 · P0 | 3 / 8 | OPS01, SEC07; UC22 | **Baseline checkpoint and runtime spike.** Exact HF ID/license/arch, SGLang vs vLLM compatibility CUDA, quant format; one supported local baseline, smaller approved alternative if 35B doesn't fit; measured smoke. |
| INF02 · P0 | 13 / 8 | INF01, FND03; UC22 | **Inference API and resource protection.** Internal endpoint, auth, streaming/cancel/queue, bounded KV and RAM, CPU/GPU caps, health, no artificial staff caps; overload controlled, ERP stays up. |
| INF03 · R&D | После baseline, отдельный R&D / 24 | INF01; UC22 | **PRC codec correctness.** Real checkpoint tensors, mixed precision, roundtrip/golden vectors, CRC/overflow/region indexes, quality comparison; no release until verified. |
| INF04 · R&D | После baseline, отдельный R&D / 32 | INF03; UC22 | **Fused kernels and bandwidth profiling.** Triton/CUDA/FlashInfer, eliminate copies, batched GEMM and MoE path, measure bandwidth and kernel latency, compare baseline; publish actual speedup even if negative. |
| INF05 · R&D | После baseline, отдельный R&D / 20 | INF04, INF02; UC22 | **Throughput, context and quality benchmark.** 1/5/10/15/20 active users, fixed prompts, context sweep, TTFT/ITL/throughput/VRAM/RAM, locked business/reasoning benchmark ≥96% relative quality target; 800 tok/s target separate from proof. |

### 13.17. AUT — n8n и Workflow Engine

Ответственные роли: Integration. Задач: 5, оценка: 55 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| AUT01 · P0 | 4 / 4 | FND06; UC17 | **n8n licensing decision.** Verify Sustainable Use License scope for deployment and embedded builder, documented approved path or alternative; no unsupported enterprise API dependency. |
| AUT02 · P0 | 18 / 7 | AUT01, DATA04, SEC03; UC17 | **Secure n8n deployment.** Upstream pinned, separate credentials, node exclusions and allowlisted egress, editor admin-only, no direct business SQL/exec; blocked nodes test. |
| AUT03 · P0 | 19 / 12 | AUT02, TASK02; UC17 | **Workflow registry and approved templates.** Internal Core workflow registry, immutable version/hash/status, allowed DSL and validation/dry-run/approve/publish/pause/rollback, permitted n8n API or admin import, replay dedup tests §22. |
| AUT04 · P0 | 20 / 26 | AUT03, AI09, COM02; UC11, UC17 | **Production workflows.** Implement enabled WF01–13,15–16,18–20: pinned n8n JSON generated from versioned templates, per-template tests: happy/duplicate/revoke/outage/sensitive fields/wait-resume, no duplicated scheduler. WF14/17 pilot via COM/MKT. |
| AUT05 · P0 | 22 / 6 | AUT03, UI10; UC17, UC31 | **Custom builder publication.** React Flow typed internal DSL, map only approved nodes to n8n definitions, server-side validation, dry-run and role-scoped publish, license restrictions; external customer builder prohibited. |

### 13.18. COM — Коммуникации

Ответственные роли: Integration. Задач: 6, оценка: 36 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| COM01 · P0 | 18 / 5 | SEC03, DATA04; UC16 | **Telegram bot identity and transport.** aiogram, long polling/webhook, link Telegram ID via one-time login, updates dedup and scopes; revoked/unknown account denied. |
| COM02 · P0 | 19 / 6 | COM01, AI05, TASK03; UC16 | **Telegram tasks, reports and AI.** CEO direct reports, group-safe updates, stock/order/status queries, task assignment and alerts; sensitive details via Dashboard, no privilege escalation. |
| COM03 · P1 | 22 / 5 | COM02, MIG03; UC16 | **Voice and documents via bot.** Bounded audio transcription/file ingestion, ACL and confirmation, no broad data export; invalid file rejected. |
| COM04 · P1 | 21 / 7 | SEC07, MIG03, CRM02; UC18 | **WhatsApp weekly import pilot.** Selected authorized work chats only, export/import and provenance, extraction of leads/promises/tasks, review, schedule and failures; unrelated chat not accessed. |
| COM05 · P1 | 22 / 7 | OPS02, SEC06; UC24 | **Peripherals pilot.** Inventory camera/NVR/printer/scanner/terminal/KKM support, isolated VLAN and test action; record supported/unsupported with no production disruption. |
| COM06 · LATER | 26+ / 6 | SEC07; UC24 | **Telephony feasibility.** Provider/SIP numbers/price/consent, authorized work call record interface, STT plan and ROI; no recording personal SIM without approved method. |

### 13.19. MKT — Маркетплейсы

Ответственные роли: Integration. Задач: 5, оценка: 32 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| MKT01 · P1 | 18 / 5 | ERP04; UC19 | **Marketplace contracts and IDs.** Credentials entitlements, provider docs/fixtures, SKU mapping and stock buffer policy; read-only dry run, no live write. |
| MKT02 · P1 | 19 / 7 | MKT01, SAL02; UC19 | **Kaspi Seller adapter pilot.** Order/status pull, price/stock feed mechanism as permitted, cursor/retry and external mapping; duplicate import and failed feed test. |
| MKT03 · P1 | 20 / 7 | MKT01, SAL02; UC19 | **Ozon Seller adapter pilot.** Product/order/stock contracts, test/dry-run, rate limits and idempotency; no claim live readiness without credentials. |
| MKT04 · P1 | 20 / 7 | MKT01, SAL02; UC19 | **Wildberries adapter pilot.** Product/order/stock contracts, test/dry-run, rate limits and idempotency; mismatch reconciliation and disabled live writes. |
| MKT05 · P1 | 23 / 6 | MKT02, MKT03, MKT04; UC19 | **Cross-channel reconciliation.** Stock buffers, external orders vs 1С, stale sync, alert and manual conflict process; test eventual consistency and approve live switch separately. |

### 13.20. QA — Приёмка и release

Ответственные роли: QA + owners. Задач: 14, оценка: 96 ч.

| ID / приоритет | День / ч | Зависимости / UC | Функция и проверяемый результат |
|---|---|---|---|
| QA01 · P0 | 3 / 6 | FND04, FND07; UC01, UC03, UC21 | **Test strategy and fixtures.** Unit/contract/integration/E2E/security/load/recovery matrix, synthetic IDs and business scenarios, link each P0 requirement to tests; CI stores evidence. |
| QA02 · P0 | 8 / 6 | SAL03, ERP07, QA01; UC03, UC05 | **Concurrency and ERP outage tests.** Last item race, timeout after commit, retry, stale prices, TTL/late payment; no double sale in controlled channels; real test 1С evidence. |
| QA03 · P0 | 12 / 5 | PAY06, QA01; UC10, UC07 | **Payment security tests.** Invalid signature, replay, amount/currency mismatch, duplicate refund, provider timeout; no false paid, all cases reconciled. |
| QA04 · P0 | 20 / 5 | AUT04, DATA04, QA01; UC17, UC21 | **Event and failure tests.** Kill n8n/worker, duplicate events, DLQ/replay, restart during operation; no missing or duplicated business effect. |
| QA05 · P0 | 22 / 6 | SEC08, WEB06, QA01; UC01, UC20, UC26 | **Security negative tests.** IDOR, privilege escalation, guest/DMZ routing, MFA/revoke, SSRF, CSRF, XSS, secrets; fix all release-blocking findings. |
| QA06 · P0 | 17 / 6 | AI08, AI10, QA01; UC13, UC14, UC15 | **AI security and grounding eval.** Adversarial docs, cross-user memory, forbidden tools, source provenance and abstention; deny all unauthorized attempts on locked fixtures. |
| QA07 · P0 | 23 / 8 | UI09, UI08, UI07, WEB06, COM02, PROC02, FIN02, QA01; UC02, UC04, UC06, UC09, UC11, UC12, UC16 | **Business UAT.** Department owner runs scripted cases, actual 1С/test providers, signed pass/fail per UC; defects logged with severity. |
| QA08 · P0 | 23 / 7 | INF02, WEB06, OPS07; UC22 | **Mixed-load and soak test.** 3 CRM + 20 synthetic store users, 20 AI sessions and active-gen sweep, 30–60 min soak, latency/CPU/RAM/VRAM; ERP no OOM, report actual baseline. |
| QA09 · P0 | 24 / 6 | OPS06, MIG04, QA04; UC21 | **Restore drill and recovery proof.** Restore DB/files/IAM/workflows and consistent 1С copy, measure RTO/RPO, compare IDs/totals, replay pending safely; residual physical outage recorded. |
| QA10 · P0 | 24 / 6 | QA05, QA06, QA07, QA08, QA09, QA13, QA14; UC26 | **Release hardening and defect triage.** Freeze release, regression tests, SBOM/licenses, no unresolved critical/high exploitable issues, all P0 acceptance evidence; if fail, no-go. |
| QA11 · P0 | 24 / 5 | QA07, OPS07; UC01, UC21, UC26 | **Training and operations handover.** CEO/admin/sales/warehouse/finance guides, credentials transfer, escalation/support owner, runbooks, manual degraded flows; users complete smoke. |
| QA12 · P0 | 25 / 6 | QA10, QA11, QA13; UC03, UC21, UC26 | **Cutover, release and rollback rehearsal.** Backup, final delta, immutable tag, migration, smoke, observe, owner sign-off; feature flags for pilots, rollback criteria and unresolved issues register. |
| QA13 · P0 | 23 / 12 | WEB11, DATA07, AI13, AI14, AI15, SEC09, SEC10, OPS08, AUT04, QA14; UC03, UC11, UC14, UC17, UC20, UC21, UC26 | **V2 cross-component acceptance.** Trace §26 FN/BA/WF/SP/OS/M IDs to automated/manual evidence; actual ERP + Medusa plus Brain/n8n test under outage and permissions; no mock-only release. |
| QA14 · P0 | 23 / 12 | SAL08, SAL09, SAL03, TASK06, AI09, AI16, FIN04, UI11, AI17, AUT05; UC27, UC28, UC29, UC30, UC31 | **Acceptance 65–70.** Execute UC27–31 in real staging, evidence 1С price/reserve/credit/return, MacBook corporate auth supported path, KPI formula attack denied, workload race/override, three workflow paths same validation; fail = no-go. |

## 14. План выполнения на 25 дней

### 14.1 Расчёт объёма и ресурсов

| Scope | Задачи | Человеко-часы |
|---|---:|---:|
| P0 | 132 | 1061 |
| P1 | 16 | 100 |
| R&D | 3 | 76 |
| LATER | 2 | 18 |
| Всего | 153 | 1255 |

Оценки предварительные, не фактическое время. P0 = 1061 ч, ориентировочно 133 восьмичасовых дней одного человека; с резервом 20% около 1274 ч. В 25 календарных дней (~18 рабочих, 144 ч на FTE) арифметически около 9 FTE без учёта критического пути. Новые задачи не означают гарантию 25-дневного срока; при нехватке ресурсов согласовать scope. PRC suite отложен, baseline P0.

Предлагаемые параллельные потоки: Lead/Core (1–2 разработчика), 1С (1 специалист), Frontend/Commerce (1–2), AI/Inference/Data (1–2), DevOps/Security (1), QA/Integration (1). Это роли и пример ресурса, не утверждение о существующей команде. Владелец/бухгалтер участвуют в правилах и UAT, их время отдельно. При одиночной разработке на D25 возможен только сокращённый вертикальный срез; полный набор P0 переносится на последующие итерации или обеспечивается командой. Нельзя выдать сокращённый срез за принятый полный production.

### 14.2 Календарь и контрольные ворота

| День | Главные результаты (параллельные потоки) | Проверяемый gate |
|---:|---|---|
| 1 | Private repo; инвентаризация сервера, 1С, сетей, банковских доступов; сборка Operant; правила заказов/цен | Доступы и список блокеров, без записи в production |
| 2 | Test copy 1С, Compose/CI, IAM, privacy/data inventory | Восстановленная копия, CI, MFA и исходные данные классифицированы |
| 3 | ADR Java/Medusa freeze, DB roles/migrations, baseline Qwen, Clefio spike, VLAN, backup, OpenAPI baseline | G1: готова безопасная staging среда, выбор стеков подтверждён или эскалирован |
| 4 | Idempotency/outbox, role evaluator, ERP sync, BSL reserve, KPI contracts | Транзакционные тесты и реальные read snapshots |
| 5 | Dispatcher/retry, CRM, tasks/approvals, ERP confirm/return, migration dry-run | Проверка полномочий и работы тестового ERP write |
| 6 | Создание заказа, CRM deals/dedup, widgets, ERP timeout recovery | Заказ с фактическими ценами; повтор не создаёт дубль |
| 7 | Резервы/TTL, B2B/partial/preorder, price mapping, отчёты, CRM UI, ERP port | Контракт 1С read/write и reconciliation подтверждены |
| 8 | Склад/логистика, возвраты, delegated seller rules, procurement, finance UI, workload task planner | G2: продажа в staging от создания до отгрузки, last-item race, ручной режим |
| 9 | Store isolation, public projection, payment engine, purchase approval, CEO workspace, KPI registry | Публичная витрина не видит внутреннюю БД; draft checkout |
| 10 | Каталог/корзина, checkout, provider callbacks, IAM admin UI | Sandbox payment session и verify negative tests |
| 11 | Payment posting, invoice/COD/Kaspi capability, delivery, tracking, KPI/layout configurator | Реальный провайдерский ответ и корректный pending/paid state |
| 12 | Commerce E2E и платежи UAT | G3: checkout, резерв, оплата/сверка, отмена/возврат; недоступные провайдеры выключены |
| 13 | Brain API, memory schema, agent registry, inference resource guard | Локальный baseline и изолированные сессии |
| 14 | Context Compiler, RAG ACL, tool registry, Excel/docs ingestion | Чужой документ недоступен даже через RAG и prompt injection |
| 15 | Orchestrator, durable run, bounded execution/approval, streaming | AI отвечает по источникам и не превышает права |
| 16 | Clefio sync, knowledge review, scheduler, Brain workspace | Work-session import/sync доказан либо отдельный blocker зафиксирован |
| 17 | Verification, department tools, AI security tests, Clefio dashboard/KPI tools | G4: Brain работает в фоне, tools/ACL/approvals проверены; baseline load, PRC отдельно |
| 18 | Secure n8n, Telegram identity, marketplace contracts | Workflow credentials and scope, бот привязан к аккаунту |
| 19 | Approved workflows, Telegram reports, Kaspi pilot | Event→task→notification с идемпотентностью |
| 20 | Automation E2E, outage tests, Ozon/WB pilots, visual/text/proactive workflow authoring | G5: подтверждённые P0 automation; пилоты не объявляются production |
| 21 | Wi-Fi, remote access, hardening, privacy pilot | Удалённый доступ по SSO/MFA, guest/DMZ separation |
| 22 | Negative security tests, закрытие blockers; P1 при наличии ресурса | Нет доступных критических bypass; периферия только изолированный пилот |
| 23 | Final data migration/reconciliation, business UAT, mixed load, baseline inference report (PRC R&D отдельно) | G6: зафиксирован release candidate и результаты тестов |
| 24 | Restore drill, release freeze, regression, training, defect triage | G7: RTO/RPO evidence, sign-off, rollback plan; no-go при P0 failure |
| 25 | Финальный backup/delta, cutover, smoke, observe, handover | G8: production release только по письменному Go; иначе staging/manual fallback и новый срок |

Критическая зависимость: доступ к 1С → тестовая копия → атомарный BSL reserve → Core order → Store checkout → payment posting → UAT → restore/hardening → Go. Параллельно: IAM/network → доступы, Core schema → Brain ACL/tools → Clefio sync/Telegram. PRC R&D в отдельной ветке и с ограниченными ресурсами не блокирует основной путь. При задержке банковского договора включить только подтверждённые методы оплаты после согласования с владельцем; при недоступной 1С не разрешать фиктивные резервы или запись; при задержке Clefio sync не обещать централизованную историю всех сессий.

### 14.3 Если разработчик один: правила урезания scope

Не начинать массовую разработку UI до ERP write spike. За 25 дней в одиночку сначала защищённый вертикальный срез 1С→каталог→резерв→заказ→проверенная оплата/ручная сверка→Dashboard→Telegram→backup. Остальное разбить на отдельные релизы (Brain, расширенная CRM, workflow builder, P1 pilots и R&D). Это предложение об изменении объёма, которое должен утвердить заказчик, а не скрытая подмена полного ТЗ. Дополнительный вариант — сохранить срок и привлечь специалистов 1С/QA/Frontend/DevOps, используя существующий код. Пересчитать estimates после G1 и G2 по фактической velocity.

## 15. Матрица трассируемости требований и приёмки

Для каждого UC разработчик создаёт автоматизированный тест либо воспроизводимый ручной сценарий. В evidence хранить build SHA, fixture revision, окружение, expected/actual result, logs/скриншот без секретов, reviewer и статус. Следующие связи получены из реестра задач; таблица не означает выполненные тесты.

| Use Case | Реализация и проверки | Приёмка |
|---|---|---|
| UC01 | SEC01, SEC03, SEC04, UI01, UI08, QA01, QA05, QA11, SEC09 | P0 gate + отдельная проверка расширений |
| UC02 | ERP03, CRM01, CRM02, CRM03, CRM05, SAL02, WEB07, UI03, UI07, QA07 | P0 gate + отдельная проверка расширений |
| UC03 | FND05, FND07, SEC02, DATA02, DATA03, DATA06, ERP05, ERP06, SAL01, SAL02, SAL03, WEB01, WEB02, WEB03, WEB04, WEB05, WEB07, WEB09, QA01, QA02, QA12, WEB10, WEB11, DATA07, QA13 | P0 gate + отдельная проверка расширений |
| UC04 | FND07, ERP06, CRM03, CRM04, SAL01, SAL04, FIN02, UI03, QA07 | P0 gate + отдельная проверка расширений |
| UC05 | ERP05, ERP07, SAL03, QA02 | P0 gate + отдельная проверка расширений |
| UC06 | ERP06, SAL05, WEB06, UI04, QA07, WEB11 | P0 gate + отдельная проверка расширений |
| UC07 | FND07, ERP06, SAL01, SAL06, PAY05, WEB06, QA03, WEB11 | P0 gate + отдельная проверка расширений |
| UC08 | SAL04 | P0 gate + отдельная проверка расширений |
| UC09 | SAL07, PROC01, PROC02, UI04, UI05, QA07 | P0 gate + отдельная проверка расширений |
| UC10 | FND07, DATA02, DATA05, ERP07, PAY01, PAY02, PAY03, PAY04, PAY05, PAY06, PAY07, WEB05, QA03, WEB11 | P0 gate + отдельная проверка расширений |
| UC11 | TASK01, TASK02, TASK03, TASK04, UI06, AI04, AI09, AI10, AUT04, QA07, AI13, AI15, QA13 | P0 gate + отдельная проверка расширений |
| UC12 | FND07, SEC03, FIN01, FIN02, FIN03, TASK01, TASK05, UI01, UI02, UI05, UI06, UI07, QA07, AI15 | P0 gate + отдельная проверка расширений |
| UC13 | SEC07, UI09, AI01, AI05, AI07, AI08, QA06, AI14, SEC09 | P0 gate + отдельная проверка расширений |
| UC14 | SEC03, WEB09, UI09, MIG03, AI01, AI02, AI03, AI04, AI05, QA06, AI13, AI14, SEC09, QA13 | P0 gate + отдельная проверка расширений |
| UC15 | UI09, AI02, AI06, AI10, AI12, QA06, AI13, AI14, AI15 | P0 gate + отдельная проверка расширений |
| UC16 | COM01, COM02, COM03, QA07 | P0 gate + отдельная проверка расширений |
| UC17 | DATA04, TASK02, UI10, AI04, AI11, AUT01, AUT02, AUT03, AUT04, AUT05, QA04, DATA07, QA13 | P0 gate + отдельная проверка расширений |
| UC18 | SEC07, CRM06, COM04 | P0 gate + отдельная проверка расширений |
| UC19 | WEB08, MKT01, MKT02, MKT03, MKT04, MKT05 | Отдельная приёмка пилота/будущего этапа |
| UC20 | OPS02, OPS03, SEC02, SEC06, QA05, SEC10, OPS08, QA13 | P0 gate + отдельная проверка расширений |
| UC21 | FND03, OPS01, OPS04, OPS05, OPS06, OPS07, DATA04, ERP02, QA01, QA04, QA09, QA11, QA12, DATA07, OPS08, QA13 | P0 gate + отдельная проверка расширений |
| UC22 | OPS01, AI05, INF01, INF02, INF03, INF04, INF05, QA08 | P0 gate + отдельная проверка расширений |
| UC23 | DATA01, DATA05, ERP01, ERP02, ERP03, ERP04, ERP08, CRM02, MIG01, MIG02, MIG03, MIG04 | P0 gate + отдельная проверка расширений |
| UC24 | OPS02, COM05, COM06 | P0 gate + отдельная проверка расширений |
| UC25 | ERP08, ERP09 | P0 gate + отдельная проверка расширений |
| UC26 | FND01, FND02, FND04, FND06, OPS07, SEC05, SEC08, DATA03, UI08, QA05, QA10, QA11, QA12, WEB10, SEC09, SEC10, QA13 | P0 gate + отдельная проверка расширений |

### 15.1 Обязательный Go/No-Go checklist

| Gate | Необходимое доказательство | Владелец приёмки |
|---|---|---|
| AC01 | Все P0 tasks выполнены/подтверждены в scope, signed acceptance; P1/R&D features выключены, если не проверены | CEO + Lead |
| AC02 | Реальная тестовая 1С: последний SKU, concurrent reserve, cancel/expire/partial shipment, timeout recovery, бухгалтерские документы сверены | 1С specialist + склад + бухгалтер |
| AC03 | Sandbox/доступный реальный платёж: подпись, amount, duplicate callback/refund, late payment, receipt/accounting | Finance + Commerce |
| AC04 | CRM/Store/Tasks/CEO/department UI E2E; все KPI sourced, no mock; ownership and privacy checks | Business owners |
| AC05 | SSO/MFA, role revoke, guest/DMZ isolation, cross-user data/AI memory denied, ASVS applicable checklist; no exploitable critical/high open | Security reviewer |
| AC06 | AI grounded answer, unauthorized tool denied, no critical write without approval, scheduler restart, Clefio sync status explicitly verified | AI lead + CEO |
| AC07 | n8n allowed workflows, retry and outbox survive downtime; Telegram identity and group redaction | Integration lead |
| AC08 | Mixed load report with latency, peak RAM/VRAM, ERP continuity; no OOM; actual inference performance reported | DevOps + AI |
| AC09 | Encrypted independent backup, restore drill, measured RTO/RPO, correct counts and pending operation reconciliation; residual hardware risk accepted or addressed | Admin + CEO |
| AC10 | Approved data policy, supplier licenses/SBOM, no leaked credentials, runbooks, training and support ownership | CEO + legal/accounting + Lead |
| AC11 | Migration final delta, rollback rehearsal, release tag and smoke after cutover | Release owner |

Если хотя бы один применимый P0 gate FAIL/UNKNOWN, релиз считается No-Go; владелец утверждает переработку или формально ограниченный scope с повторной проверкой. Не разрешено закрывать критическую уязвимость, учётное расхождение или незаконную обработку простым waiver.

### 15.2 Definition of Done на каждую задачу

- Требование и UC IDs отражены в PR/commit; код соответствует ADR и не содержит незаявленных новых зависимостей/сервисов.
- Миграции, API, permissions, happy/negative paths, idempotency/recovery (где применимо) проверены; CI проходит, не отключать тесты ради зелёного статуса.
- Secrets/PII не попадают в Git/логи/fixture; SBOM и лицензии обновлены, code review завершён.
- Реальная внешняя интеграция имеет evidence реального теста; mocks только для contract tests, отсутствие credentials = blocked.
- Документация, runbook, метрики и rollback/forward-fix актуальны. Owner принимает результат. Незакрытые риски имеют ID, причину, ответственную роль и дату повторной проверки.

## 16. Порядок внедрения, эксплуатация, закрытие техдолга

1. До начала работ: подтвердить владельца репозитория, доступы к тестовой 1С, платёжным кабинетам, устройствам, домену, Cloudflare и Clefio API; не запрашивать реальные пароли в чате, использовать secret store. Утвердить privacy/retention, финансовые правила, 25-day scope и состав команды.
2. На G1: утвердить ADR, оценить реальную сложность переноса Operant, закрепить checkpoint/model license и ресурсный бюджет. Если не подтверждён ERP write, блокировать checkout live, а не заменять атомарный резерв локальным фейком.
3. На каждом gate: review evidence, обновить debt register и прогноз; defect triage P0/P1/R&D; owner отвечает за закрытие. Feature flags `marketplace_live`, `whatsapp_import`, `vin_lookup`, `prc_runtime`, `ai_auto_actions`, `secondary_payments` выключены до отдельной проверки.
4. Перед cutover: тест миграции, backup+restore, остановка/ограничение конфликтующих записей по согласованному окну, final delta, сверка 1С, проверка DNS/Tunnel, запуск по порядку, E2E smoke на согласованных тестовых объектах, наблюдение и подтверждение бизнесом.
5. Rollback: отключить новые checkout и автоматизации, сохранить pending operations, восстановить совместимый код/схему из проверенной версии, сверить реальные оплаты/резервы/1С; не восстанавливать старый snapshot поверх уже произошедших внешних операций без плана reconciliation. Показать пользователям статус и ручную процедуру.
6. После запуска: ежедневная сверка платежей/заказов, контроль backup age и очередей, weekly audit и import review, ежемесячное restore rehearsal, обновления зависимостей и vulnerability triage. SLA поддержки и график дежурств утверждаются отдельно. При росте нагрузки измерить, затем решать RAM 128 ГБ, второй SSD, резервный ПК, отдельный inference host; без преждевременной кластеризации.

**Результат пакета:** единое ТЗ и трассируемый backlog, а не завершённая реализация. Полная проверка текущих upstream-версий, лицензий, source code, реальной 1С, платежей, модели и сети остаётся задачей первого этапа. Никаких изменений в GitHub, на сервере, в 1С и внешних аккаунтах при подготовке этого документа не выполнялось. Утверждение владельца обязательно перед production.

## 17. Нормативная архитектура v2: границы и решения

Этот раздел и конкретные правила разделов 18–24 обязательны при реализации. Ключевые решения подтверждены владельцем, проектные параметры требуют отдельного согласования (см. раздел 25). Не создавать параллельные альтернативные реализации. Все компоненты размещаются на одном ПК, кроме внешних каналов и Clefio Desktop. «Единый Brain» означает общие политики, единый поиск и управление задачами через API, а не единую БД или неограниченную роль.

| ADR | Решение | Причина / проверка |
|---|---|---|
| A16 | Medusa v2/TypeScript — единственный Store backend; собственная витрина Next.js и commerce adapter | Корзина, товары, клиентские аккаунты, order projection, checkout primitives. Не создавать второй Rust Store. Verify upstream extension mechanisms и сборку на D1–3. |
| A17 | Java/Spring Core (Operant reuse), Python Brain, TS frontend | Core — транзакции компании; Brain — AI и память, не ERP; Java не переписывать до measured spike. |
| A18 | One managed AUTERRA PostgreSQL cluster с отдельными logical DB/roles; отдельно СУБД 1С | Нет отдельного сервера на каждого агента и нет общего бизнес-superuser. |
| A19 | Postgres-backed durable event dispatch, REST + SSE, асинхронные commands | Без брокера на старте; AsyncAPI описывает события, не Python/Java thread API. |
| A20 | n8n upstream internal runtime, не fork; Core — durable state and authorization | Версионный registry, approval, compiled templates. Отдельный Redis только если pinned Medusa/runtime setup требует его; не использовать как authoritative store. |
| A21 | Корпоративный API Brain с OpenAI-compatible фасадом для Clefio; inference private | Не универсальный AI gateway. Политика, разрешение и аудит независимо от источника вызова. |
| A22 | Cloudflare Tunnel storefront; Access для внешних внутренних web-apps, private client access только где нужно Clefio | Локальный TLS ingress работает без интернета; не открывать LAN всему VPN-клиенту. |
| A23 | Owner + trusted administrators; explicit grants на содержимое AI-сессий | Подтверждено: CEO и админы с явным memory.read_all. Техадмин не автоматически читатель памяти. |
| A24 | Три режима Brain по scope и версии policy, исходный безопасный APPROVAL до активации | AI не меняет собственные policies и лимиты. |
| A25 | PRC — независимый R&D, без зависимости операционного релиза | 800 output tok/s, ≥96% качества, 512K–1M логическая память как исследовательские цели. |

### 17.1. Карта портов и источников истины

| Домен | Истина / запись | Клиенты / проекции |
|---|---|---|
| Identity | Keycloak identity/MFA; Core grants и версии политик | Dashboard, Brain, Clefio corp, service clients |
| Номенклатура/цена/остаток/резерв/проведение | 1С через BSL ErpPort; Core хранит операции и версионные снимки | Medusa catalog и availability, CRM, Brain |
| Сделка/клиент/задача/согласование | Core business_db; соответствие контрагенту 1С | Dashboard, Brain, Medusa customer linkage |
| Веб-корзина/customer auth | Medusa commerce_db, customer realm отдельный от staff | Storefront; Core получает минимальный customer reference и заказ |
| Межканальный заказ | Core order aggregate и ERP ID; 1С подтверждает учёт | Medusa order ID mapping, marketplace mappings; не второй независимый заказ |
| Деньги | Провайдер факт, payments_db проверка и saga; 1С бухгалтерские документы | Medusa payment status projection, Finance |
| Товарная логистика | 1С физические движения; Core исполнение и статусы | Warehouse, Delivery, Store |
| История AI | agent_memory_db (владелец Brain) | собственные сессии, CEO/явно разрешённый аудитор |
| Документы/знания | brain_memory_db и file store с ACL/provenance | authorized retrieval, knowledge review |
| Сообщения | communications_db импортированных рабочих interactions | CRM-linked timeline, Brain допустимые источники |
| Workflow | Core registry/policy/version; n8n workflow_db execution | UI draft/publish, Brain proposal |
| Аудит | локальный transaction audit/outbox; audit_db подписанная проекция | Security/CEO по scope, off-host integrity anchor |

### 17.2. Medusa: specification воплощения, а не ссылка на репозиторий

Upstream https://github.com/medusajs/medusa ; inventory lifecycle https://docs.medusajs.com/resources/commerce-modules/inventory/reservations-lifecycle ; order module https://docs.medusajs.com/resources/commerce-modules/order . Использовать upstream package releases, не переносить migrations вручную. У Medusa стандартный completeCartWorkflow создаёт свои reservations для manage_inventory=true. Поэтому его нельзя подключить без адаптации.

- Импортировать product variants, SKU, categories, images, price display и availability через documented module/workflow APIs, не SQL. Custom module auterra_bridge хранит unique(core_product_id/variant_id, erp_id, source_version), core_order mapping, bridge operations; для внешних SKU manage_inventory=false и не применять самостоятельный учёт Medusa. Доступность показывается из проекции; checkout не доверяет этому флагу.
- Storefront API разрешает catalog/cart endpoints и только собственный маршрут checkout. Стандартный complete-cart, admin order/order edit, payment capture/refund, fulfillment и inventory write routes недоступны публично; internal adapters не обходят Core. Upstream checkout pieces переиспользовать, а порядок orchestrate самим расширением/workflow. Если pinned release не позволяет изолировать стандартные пути — release blocker; не обходить с помощью прямого SQL.
- Checkout POST: verify customer/cart ownership, expected_version, quote, normalized address → Core creates pending order (same key) → ERP reserve → on confirmed core order map Medusa order (create via supported workflow, no native independent reserve) → payment method per Core → return status. Если ERP pending, UI показывает pending и запрещает оплату до разрешённого правила. Medusa failure after ERP success: retry mapping, not reserve again; user may see pending. Partial fulfill/returns map downstream confirmed quantities, never set external ERP stock from Medusa.
- Payment initiation and confirmation is Core Payment only. Medusa provider adapter forwards capability-scoped command to Core and projects result; never connects bank independently. If provider hooks can't satisfy the chosen lifecycle, use own checkout route without invoking Medusa payment collection; disable native payment routes and show Core payment projection. No stored PAN/CVV. Finance posting still 1С.
- Subscribers are delivery adapters, not authority; persist source_version/idempotency. Product change v12 delivered before v11: ignore v11. Hourly reconcile missing mappings/versions and full daily compare. No Medusa admin dashboard for ordinary employees; AUTERRA Dashboard only.
- Commerce auth customer separate from OIDC staff. B2B individual prices fetched after Core verifies mapping and authorization; cache keys include approved price scope; no contract prices in public cache.
- Acceptance WEB01–06: normal cart, repricing, same SKU parallel B2B/store, timeout before/after reservation, duplicate checkout, paid late, Medusa failure, disabled native routes, no direct private DB connection, partial shipment/return, reconciliation. Store's local order/stock/payment projection never outranks Core/1С.

## 18. Точные бизнес-правила, функции и исключения

### 18.1. Единый жизненный цикл продажи (все каналы)

Обязательные поля Order: id, customer/guest reference, channel, source external ID, lines(product, qty, unit, price snapshot, tax snapshot, discount, currency), warehouse allocation, fulfillment method, payment term, responsible employee, quote/version, status, timestamps. Core считает сумму по утверждённому правилу округления, не по данным браузера. В 1С должны совпадать account/item IDs, quantity, money, tax and status. Order/payment/reservation/shipment независимы, закрывать только по установленному predicate.

| Переход | Актор / проверка | Действие / postcondition | Исключение |
|---|---|---|---|
| Inquiry → lead | Sales/support, assigned scope | Normalize phone/email/source, look up duplicates, link or create, assign due date | Ambiguous match → merge review |
| Lead → deal/quote | Sales, catalog and price read | Save quote snapshot and validity, select client/contract | Missing price/part → task; no fabricated quote |
| Quote → draft order | User/site/import | Check qty >0, product mapping, customer scope, immutable quoted terms | Changed price → reaccept, discount out of policy → approval |
| Draft → ERP pending | Core | Persist command and idempotency before external request; recheck quote; new external_op_id | 1С unreachable → pending/fail closed |
| ERP pending → confirmed | 1С confirms reservation under transaction | Record actual warehouse/qty and ERP reservation/doc IDs; event after commit | Unknown status → query same op; no fresh key |
| Confirmed → payment/fulfillment | Core checks payment term + stock | PREPAY requires verified applicable amount; COD/pay-after-delivery or credit requires approved terms; partial fulfillment allowed against allocated lines | Insufficient funds/credit → WAITING_PAYMENT or approval; no global blind shipping |
| Pick → pack → dispatched | Warehouse/logistics assignment | Validate reserved line qty, actual scan/manual confirmation, ERP shipment command; deduct only confirmed movement | shortage/damage → stop affected line and discrepancy case |
| Dispatched → delivered | Logistics | Proof pickup/delivery with qty/time; post in 1С where required | delivery failure → reschedule/return process |
| Delivered → completed | Core predicate | all lines delivered/returned/canceled with approved treatment; financial obligations settled OR formally transferred to approved receivables, no UNKNOWN operation | unresolved difference → reconciliation |
| Cancel request | Sales/customer own order | stop further actions; if no shipment, release confirmed unconsumed reserve; if paid, initiate refund policy | shipped parts require return; payment pending monitor |
| Return/exchange request | Support | link original line/qty; inspect; approve within allowed policy; 1С return + refund verified if due | returned qty cannot exceed delivered less previous returns; exchange = linked new order |
| Preorder | Sales/site feature enabled | record demand without claiming available stock; purchase/request, ETA only evidence-based | no verified ETA → explicitly unknown |
| Refund | Authorized human grant and approval per policy, provider scope | refundable ≤ verified paid minus prior refunds, idempotent attempt, 1С reversal/credit according to accountant | unknown refund → reconcile, not retry with new key |

Confirmed policy: no oversell, stock reserve 30 minutes for web unpaid, B2B expiry explicitly chosen by authorized employee, extension by permission, confirmed paid reserve does not expire automatically; KZT and discount/credit thresholds configured in signed rule table, pending payment grace only when provider status supports it; expiry never releases consumed units; once confirmed payment captured after expiry, don't mark confirmed stock automatically—Finance + Sales case for new reservation or refund. Cancellation and late payment race serialized by order version/ERP operation status. No fixed finance/tax threshold invented; unconfigured threshold denies automatic approval. Manual sale on native 1С uses same ERP stock lock semantics; acceptance must prove this or checkout is disabled.

### 18.2. Other company domains — atomic functional contract

Each row defines authorized action, persistent state, rule and evidence; screens must support list/filter/detail, create/update where permitted, status history and empty/error/stale states. UI cannot perform direct database operations or decide permission.

| ID | Workspace / functions / inputs | Business rules and outputs | Acceptance |
|---|---|---|---|
| FN01 | CEO: KPIs, tasks, risk queue, approvals, policy versions, work session viewer | Source timestamps, actual and pending separated; approval binds normalized command/action/version/expiry; audit privileged access | real 1С report total + matching UI, access restricted |
| FN02 | CRM contacts: create/search/edit/merge/assign/timeline; lead source/type, responsible, note, attachments | Unique source identity; phone normalized; merge preserves alias/history; suspect duplicates not auto-merged | concurrent duplicate and version conflict; unauthorized contact denied |
| FN03 | B2B Sales: deal stages NEW/QUALIFIED/QUOTED/WON/LOST, quote PDF, validity, contract/price group, invoice/credit | Won only confirmed order; lost reason, no uncontrolled credit; partial qty and payment supported | quote repricing, approval, partial shipment + debt |
| FN04 | B2C/physical: walk-in/customer checkout, pickup/delivery, price/stock lookup, payment method, return | customer optional only where accounting allows; 1С POS bypass never double posts | physical vs web last item; cancel/return |
| FN05 | Support: ticket OPEN/ASSIGNED/WAITING/RESOLVED/CLOSED/REOPENED, category, SLA, communications timeline | resolution reason/evidence, owner; reopen with reason; sensitive data minimized | missed SLA, reassignment, duplicate message |
| FN06 | Warehouse: stock by warehouse, reservations, pick list, pack, stock discrepancies, transfer, count | ERP truth only; actual vs expected qty; approved adjustment via ERP; inventory count not destructive overwrite | concurrent reserve, transfer recovery, count discrepancy |
| FN07 | Procurement: supplier records, supplier offers, deficit, request DRAFT/SUBMITTED/APPROVED/ORDERED/PARTIAL/RECEIVED/CLOSED/CANCELLED | shortage = target minus usable available/inbound (target configurable); no automatic payment/order without approval; qty receive via ERP | below min raises one request, partial arrivals |
| FN08 | Finance: obligations, receivables/payables, invoice, provider status, manual matching, refund request, export and source ledger links | signed callback not equivalent to accounting posting; no paid from screenshot; accountant validates invoice/COD/cash; no new payroll/accounting engine | matched, partial, duplicate, late, unknown |
| FN09 | Logistics: queue, shipment details, tracking, assignee, proof, ETA, delivery issue | access limited to assigned customer details; confirmed warehouse dispatch before delivery; exception when missing proof | partial deliveries and failed delivery |
| FN10 | HR: profiles, onboarding/offboarding tasks, department, work policies, training | no role grant by HR; no salary/personnel judgment from model; restrict HR data by field | offboard revokes sessions; own task visibility |
| FN11 | Marketing: campaign source, spend import, leads and conversion, public catalog content draft | revenue attribution and costs only from verified fields; denominator zero = unavailable; public copy approval where needed | no invented campaign result; role-limited read |
| FN12 | Marketplaces: mapping, list/order/status sync, issues and capability flag | API key scoped; no live adapter until verified; import external order once; no independent stock write | duplicate orders, SKU mismatch, 429/rate-limit, dry run |
| FN13 | Tasks: create/assign/reassign/due/start/complete/verify/reopen/cancel, evidence, reminders, recurring template | states DRAFT/OPEN/IN_PROGRESS/SUBMITTED/VERIFIED/REOPENED/CANCELLED; assignee not approve own critical result; deadlines use business calendar | duplicate event no task flood; completion evidence |
| FN14 | Docs: upload, tags, versions, source, ingest status, ACL, archive, search | quarantined parsing; version lineage; revoke access and derived chunks/summaries; retention policy | corrupt Excel/PDF and access revoke |
| FN15 | IT/Security: account/device renew/revoke, scoped role grants, service health, audit/incident acknowledgement | admin MFA and step-up; separate privileged identity; no grant beyond delegable scope; policy history retained | revoke mid-session, direct endpoint denial |
| FN16 | Dashboard layout: add/move/resize/hide widgets, preset/reset, export | widget registry declared permission, data query checked server-side, per-user layout only | forged widget ID must not leak data |
| FN17 | Store catalog: search exact normalized article + name/brand, filters, images, category, price/stock age, cart, checkout, own orders | unverified VIN excluded, no private prices; server confirms final quote and reserve; accessibility | stale refresh, guest/account ownership, no oversell |
| FN18 | Brain: chat, sources, runs, task proposals, tool traces, knowledge review, configuration, modes | one model, scoped profiles, safe execution, no direct writes; independent human operations | injection test and AI unavailable manual flow |
| FN19 | Telegram: link account, my tasks/status, group events, report, AI private chat | group only redacted fields, per-user auth; approval link to Dashboard; deduplicate update ID | outsider/chat spoof denied; outage replay |
| FN20 | Workflow: template list, draft visual edit, validate, dry run, approve/publish, pause, run history and replay | compiled allowed graph, credentials by reference, scoped commands, no raw n8n editor for staff | unsafe node rejected, replay dedup |
| FN21 | WhatsApp pilot: user-selected business export, source/date/customer match, review, CRM link | no covert scraping personal accounts; explicit work scope and authorization; no entire personal histories copied | private/excluded chat omitted; dedup |
| FN22 | Peripherals pilot: isolated CCTV, printer, scanner/terminal, cash register test | no LAN trust or automatic surveillance; accounting-connected fiscal device only approved integration | guest/IoT isolation and actual pilot evidence |
| FN23 | Migration/admin: Excel preview, column mapping, validation, duplicate review, import batch and reconcile | stage before writes; 1С import via authorized command; no silent overwrite; source IDs preserved | rejected rows downloadable separately, counts match |
| FN24 | Settings: business calendars, price/discount/credit policy, notifications, channels, feature flags | only authorized admins/CEO; version, reason, effective time, approvals, audit; unspecified policy deny | edited policy invalidates stale approvals |

### 18.3. KPI formulas and source contracts

Sales volume = sum posted realized line amount less posted returns for period (tax inclusion method confirmed by Finance), not cart total; order count = distinct confirmed orders, returns shown separately; conversion = won qualified deals / qualified deals in agreed cohort; receivable = posted due minus allocated verified accounting repayments (by currency); available stock = ERP supplied available qty, not recomputed without accounting agreement; margin = recognized net revenue minus posted COGS only if both sources verified; overdue tasks = active due_at < now; verified completion = verified / submitted cohort. Each KPI exposes definition_version, source, period, timezone, currency, refresh timestamp, coverage and null reason. CFO-like authority is accounting role or CEO-designated reviewer, not an additional management layer. No ranking employees by AI opinion.

## 19. Integration specifications: что устанавливать, импортировать, адаптировать и писать самим

Ни одна строка не подразумевает проверенный commit или установленный пакет. В D1–3 записать exact release/commit, LICENSE/NOTICE каждого импортированного файла, dependency lock, security scan, build and runtime spike. Запрещено тянуть whole upstream ради одной функции и произвольно удалять его safety checks. Код из собственного репозитория также проверяется на право использования и транзитивные зависимости.

| ID / upstream | Тип интеграции и конкретная часть | Свой glue/граница | Приёмка / исключение |
|---|---|---|---|
| OS01 Medusa v2 | Upstream Node/TS service; Product, Cart, Customer, Order, Pricing, workflows/subscribers; inventory as external projection per §17.2 | auterra_bridge, custom checkout and status route, mappings, CorePayment adapter, store UI | WEB01–06; no Rust duplicate, no unapproved native checkout |
| OS02 n8n | pinned upstream self-hosted Community, internal runtime, triggers/HTTP/If/Switch; API where edition allows | Workflow registry, DSL compiler, adapter, outbox dispatcher, schemas, templates §22 | AUT01–05; license approved for org internal use; no external customer builder/white label, no fork |
| OS03 Operant (akonpapa/operant) | select IdempotencyService, QuoteApprovalStateMachineService, PaymentObligationService, InventoryReconciliationService, ApprovalWorkflowService, OutboxEvent, AiMemoryPolicyService, AuditEventService tests | port into Core packages and replace old entities/permission contracts; audit REQUIRES_NEW semantics reviewed, don't copy old IAM/fork | FND05–06, DATA, SAL, TASK; compile independent slice; not deploy whole Operant |
| OS04 1C-integration | readonly normalization/query/snapshot/graph/store/guard and BSL export candidates as previous audit §9.1 | ErpPort, real BSL 1С extension for transactions; no MCP write, PG snapshot mapping | ERP03–08, actual test ERP |
| OS05 auto | document parser/validator, schemas, policy candidates from own repo | import library/interfaces, detach from Odoo, map documents to Core staging | MIG02–03, policy tests; not deploy Odoo |
| OS06 Clefio / teams | existing desktop/BYOK/provider config, potential event/outbox/session API | custom base URL/identity/workspace binding, session event adapter, sync ack/replay; desktop not rewritten | AI07–08, capture verified on all corp-enabled paths; personal subscription independent |
| OS07 PostgreSQL/pgvector | distro-supported major, extensions vector, pg_trgm, FTS, built-in transactions | separate DB roles, migration owners, scoped retrieval and queue | DATA01–06; no Qdrant/Neo4j |
| OS08 Keycloak | upstream server, realm OIDC/PKCE, MFA, service clients, revocation | identity mapping, Core permission evaluator, step-up, offline LAN auth | SEC01–05; no copied identity engine |
| OS09 Cloudflare cloudflared | upstream connector, external Access policy where required | split public/private ingress, local TLS, validate signed Access assertion & Keycloak JWT, no origin public ports | SEC02, QA05; no generic LAN VPN |
| OS10 FreeRADIUS | upstream service only if network hardware supports EAP-TLS/802.1X | device CA, VLAN assignment, certificate lifecycle, switch/router ACL | SEC06, verify guest and revoke; if unsupported replace gear or physically isolate, not pretend |
| OS11 Restic/pgBackRest | backup CLI and WAL archiving; supported 1С backup mechanism | schedules, secrets, encrypted external repo and local HDD, restore manifest | OPS04–06, QA09; backup != HA |
| OS12 React Grid Layout, TanStack Table/Query, shadcn/ui, ECharts, dnd-kit | import compatible libraries/components | own accessible UI, widget schemas and server permissions | UI01–09; no copied proprietary design |
| OS13 React Flow | frontend library for constrained graph | typed DSL, backend validator/compiler, Core registry, node inspector | UI10/AUT05; graph not authority |
| OS14 Docling/openpyxl/PaddleOCR | on-demand parsing libraries/worker, no dedicated always-on GPU service | quarantine, size/time/memory caps, mappings, ACL, retry | MIG03, FN14; actual sample accuracy; no macros |
| OS15 aiogram | Telegram Bot API adapter, long polling default | account binding, Core/Brain tools, redaction, delivery receipts | COM01–03, no admin bot access |
| OS16 OpenIntegrations | candidate BSL HTTP/JSON library, import only needed routines legally | 1С metadata-specific business commands and auth by 1С specialist | ERP spike; no unsupported direct writes |
| OS17 SGLang/vLLM | compare one runtime on actual Qwen checkpoint + Blackwell GPU, choose single deployed runtime | private endpoint, adapter, scheduler/admission, PRC experiment later | INF01–02; baseline smaller model only after owner agrees |
| OS18 FlashInfer/Triton/CUDA | optional kernel interfaces/code with pinned ABI | PRC fused decode and profiling, golden correctness gates | INF03–05 R&D; no dependency of ERP release |
| OS19 Zstandard | file/archive compression library | lossless, manifest checksums, retention/ACL, encrypted backup | AI12, OPS04; never compress live DB files in place |
| OS20 Playwright/Testcontainers/JUnit/pytest/Trivy | test/security tooling in CI, not prod daemons | real contracts and adversarial tests, evidence, SBOM | QA/FND04; no customer production data in CI |
| OS21 Odoo, ERPNext, Twenty, Plane, Open WebUI, LiteLLM | not deployed; conceptual/domain inspiration only | own Core/Brain/UI; code reuse only via separate license+dependency ADR | prevents duplicate CRM/ERP/AI gateway |
| OS22 Redis | optional upstream/relevant licensed compatible release only if required by selected Medusa runtime modules | local network, bounded cache/event use, no canonical business facts | spike proves required or absent; no Redis queue for n8n by default |

Licensing: n8n Community is fair-code/source-available, not OSI OSS. Official current FAQ: https://github.com/n8n-io/n8n-docs/blob/main/docs/n8n-community-license/license-faq.md ; https://support.n8n.io/article/can-i-use-your-license-for-my-use-case . Internal organization uses self-hosted instance, external buyers never configure workflows. If future AUTERRA product lets external customers edit workflows, reassess commercial license or alternate engine (Activepieces candidate, not deployed). Don't rely on unsupported EE features. Own provider adapter endpoints implement vendor capabilities, never invent undocumented APIs.

## 20. Data model, SQL migration specification and sync/async API contract (no executable code yet)

### 20.1. SQL ownership and invariants

Separate logical DBs: identity_db Keycloak, business_db Core, commerce_db Medusa and bridge, payments_db Payment module, brain_memory_db and agent_memory_db Brain, communications_db adapter, workflow_db n8n, audit_db read projection. 1С separate supported DBMS and backup. No common ORM, cross-db FK, direct vendor table writes or business DB access from n8n. Vendor migration runners own vendor schemas. App migrations via Flyway (Core/Payment), Medusa migration framework for bridge, Alembic (Brain/communications), separate credentials. All databases per service roles: owner/migrator (not online), app RW limited to named tables, read-only reporting projection, backup separate. PII columns not exposed in public DTO.

| Migration group | Objects and constraints / indexes | Acceptance |
|---|---|---|
| M01 | orgs, departments, employees, memberships, role/permission/grant/delegation, device refs, policy_version; unique external auth subject, effective validity, owner binding | grant/revoke version increments, SQL app not bypass RLS |
| M02 | customers, contacts, leads, deals, quotes, quote_lines, external_ids; unique channel external record, contact normalized indexes, FK local, version | dedup/merge alias, two simultaneous editors 409 |
| M03 | catalog projection, warehouses, stock_snapshots, price_snapshots, order/line, reservation/line, fulfillment/line, return/line, transfer, procurement and supplier; unique ERP op ID, (source, sku), (warehouse, sku, version); qty >0 and money/currency constraints | no invalid qty, last item 1С atomic, cross-domain mapping |
| M04 | payment obligation in Core; payment intent/transactions/provider event/refund/reconciliation in payments_db; unique provider+merchant+event/reference and idempotency; amount minor units or fixed NUMERIC | duplicate webhook and concurrent refund cannot double post |
| M05 | task/dependency/evidence, approval, workflow registry/version, notification preferences; unique dedup key, no self-dependency, immutable approved action hash | stale approval rejected, task loop rejected |
| M06 | each owned DB: outbox/inbox, operations, idempotency; PK UUID, unique actor/operation/key, payload hash, state/version, next_attempt/lease and event sequence indexes | commit + outbox atomic; crash recovery and replay |
| M07 | brain documents/version/chunks/embeddings/ACL/knowledge/review; unique content hash where ACL-compatible, source+version, FTS/trgm/vector indexes as measured | retrieval before and after grant revoke |
| M08 | agent sessions/messages/runs/step/tool/checkpoint/ACL/sync cursor; unique source_session+message+version and run step | restart and dedup, separate sessions |
| M09 | channel accounts/conversations/messages/import/reconciliation links; unique channel/remote message ID; authorization/retention markers | work-only imported twice once |
| M10 | audit projection immutable sequence, audit event ID, actor, correlation, diff, recorded vs occurred time, integrity chain/checkpoint | tamper detection; separate role cannot edit |
| M11 | Medusa vendor migrations + custom bridge mapping/operation/version only | upstream schema undisturbed; upgrade/downgrade rehearsal |
| M12 | retention/tombstone/jobs/schema metadata and backup restore fixtures | revoke invalidates cache/search/summary; failed migration rollback/forward-fix |

Currency initially KZT, monetary values fixed precision (no floats). Store timestamps timestamptz UTC; display configurable company timezone Asia/Almaty. Use optimistic concurrency for editing and transaction locks for local invariant. SQL DDL postponed; implement ordered migrations, clean install, upgrade from prior, permissions, constraints, index plan, rollback tests. Never execute ad-hoc DDL in prod. Schema changes expand → dual-read/write as needed → migrate → verify → contract; vendor changes only supported way.

### 20.2. Sync and asynchronous calls

HTTP resource read GET and versioned command POST/PATCH as §5.2. The API contract must define actor/object scope, input fields, units, response, errors, expected version and idempotency key. Return 202 + operation_id for slow 1С/payment or background job; GET operation exposes PENDING/IN_PROGRESS/SUCCEEDED/FAILED/UNKNOWN/RECONCILIATION_REQUIRED. For long operations no held DB transaction over network. On timeout same key status lookup. Streaming SSE for messages/run status, reconnect uses authorized last event cursor; if cursor expired fetch authoritative state. Cancel is requested, not guarantee an already started external side effect was undone. Concurrent requests: bounded DB pools per app, distinct workers, bounded scheduler, optimistic version CAS, SKIP LOCKED only in queue, not for stock correctness. One cluster is already concurrent; no special multithread mode. AsyncAPI is event contract standard (https://www.asyncapi.com/docs/tutorials/getting-started), not thread manager; actual AsyncAPI YAML and OpenAPI YAML in development.

Event envelope mandatory: event_id, schema_version, type, producer, aggregate_id/type/version, occurred_at, correlation_id, causation_id, actor/service_ref, data_classification, payload fields. No raw chat/payment secrets in events. Dispatch committed outbox to authenticated registered consumer by HTTP (or same owner's internal job), ACK only after inbox+effect committed; consumer unique event_id; version gap → reload authoritative state, stale version ignore. Lease with fencing token, retry backoff+jitter (proposal 15s/1m/5m/15m/1h), 5 failures -> DLQ case, operator replay same event ID; never manually bypass authorization.

| Event | Producer → consumer | Minimal payload and result |
|---|---|---|
| catalog.product_changed.v1 / catalog.price_changed.v1 | Core → Medusa, authorized cache consumers | product_id, version, source timestamp; pull public DTO, no wholesale price |
| inventory.changed.v1 | Core after ERP sync → Medusa/Brain/n8n | product_id, warehouse_id, snapshot version; update public projection; threshold workflow |
| order.confirmed.v1 / order.rejected.v1 / order.cancelled.v1 | Core → Medusa, n8n | order ID, version, channel, outcome; refresh tracking, group safe notification |
| reservation.changed.v1 | Core → Medusa/Brain | order/reservation IDs, state, expiry; no double decrement |
| payment.verified.v1 / payment.refunded.v1 | Payment → Core → Medusa | intent/order ID, amount/currency, verified txn reference; post in ERP then update obligation |
| payment.reconciliation_required.v1 | Payment → Core/n8n | case ID, severity; alert Finance |
| shipment.changed.v1 | Core → Medusa/n8n | order/line IDs, status/version; status projection |
| procurement.shortage.v1 | Core rule → Brain/n8n | SKU/warehouse, threshold policy, snapshot version; create one task |
| task.changed.v1 / task.overdue.v1 | Core → Brain/n8n | task ID, version, group safe scope; notify/verify |
| approval.requested.v1 / approval.decided.v1 | Core → Brain/n8n | approval ID, decision/version/expiry; resume only on reauthorization |
| document.ingested.v1 / document.revoked.v1 | Brain → Core/Brain | document/version/ACL marker; review or invalidate dependencies |
| agent.session_synced.v1 / run.completed.v1 | Brain → authorized review jobs | session/run ID, scope, metadata; content fetched only via authorized API |
| integration.failed.v1 / security.alert.v1 | owner → Core/n8n | incident ID, subsystem, severity; restricted notification |
| workflow.published.v1 | Core → automation | workflow/version/hash, activation; fetch immutable approved definition |
| channel.message_imported.v1 | Channel → Core/Brain | message/conversation ref, work scope; CRM timeline and extraction |

No broker initially; channels in future AsyncAPI file represent logical delivery contracts. CI validates version compatibility, sample fixture, no sensitive fields; test delayed, repeated, reordered and dropped messages.

## 21. Corporate Brain — algorithm specifications

All algorithms implement independently testable functions with stable IDs. Deterministic rules and verified facts execute before invoking a model. Runtime only generates proposals; Core decides and commits. No self-grant, cross-person private memory exchange or direct model SQL. All runs have principal, scope, policy_version, input ref/version, deadline, dedup key, lease, stored visible result/evidence, status. Steps checkpoint before a side effect; external uncertainty is state not success. Use same model for all departmental profiles, not one model instance per person.

| ID | Algorithm, input and steps | Output / failure / verification |
|---|---|---|
| BA01 | Run admission: validate identity/device/agent → scope & enabled policy → dedup key → classify interactive/background → allocate queue and budget | durable RECEIVED/AUTHORIZED or explicit DENIED/429; validate revocation at dispatch |
| BA02 | Intent router: normalized request + source → deterministic exact action matches → structured model classification where unclear → schema validation → choose agent role/tool candidates | selected profile/version or clarification; no authority from classifier; test ambiguous SKU and injection |
| BA03 | Context compiler: ACL-filtered last turns + task state + authoritative Core facts → hybrid retrieve → remove stale/duplicates → source references → token budget → narrow truncation | bounded prompt and provenance; no inaccessible source or unsupported cloud transfer; tests context overflow |
| BA04 | Retrieval: match exact article first; FTS/trigram and embeddings on permitted chunks; fuse ranks via RRF (initial k=60), prefer authoritative fresh source; filter again at fetch | top evidence with IDs and dates, insufficient evidence → abstain; test cross-user, revoked ACL, missing result |
| BA05 | Document ingestion: classify and authorize source → quarantine/hash → bounded parsing/OCR → validate fields → stage mapping → review if needed → inherit ACL → chunk/embed → atomic publish metadata and index | ingest job status, row errors and source lineage; corrupt file not published |
| BA06 | Agent planner: allowed goal/profile and context → propose finite DAG steps with typed tool IDs and arguments → validate graph/no cycles, budgets/risk and delegation → persist plan version | ready plan or clarification/rejection; never execute free-form instructions |
| BA07 | Policy evaluator: intersect principal grants, service scope, agent tool allowlist, task scope, object and field ACL, policy version, risk and approval state → deny precedence | ALLOW, DENY, APPROVAL_REQUIRED w/reason; evaluate every read/write and resume; test revoked identity |
| BA08 | Tool invocation: typed schema, normalize/hash, current object state and risk, args allowlist → Core command same key → checkpoint confirmed result or UNKNOWN → validate return schema/minimize fields | result/voucher; external errors tracked; malicious URL/SQL/role ignored |
| BA09 | Approval: build action hash from target, args, amount, expiry, version, policy; Core creates request → suspend run → authorized human step-up approves/rejects → verify all bindings fresh → resume once | expired/changed policy/action requires fresh approval; approve does not bypass current rights |
| BA10 | Agent orchestration: lease fenced run → build context → bounded plan/execute → verify → complete; checkpoint every step; at most 8 tool calls and 3 replans, 120s foreground proposed; background limits per policy | state machine; failures/cancel/UNKNOWN recover without duplicate effects |
| BA11 | Answer verifier: compare numeric/stock/payment claims to current tools/source refs → reject contradictory or unsourced assertions → cite date/source → safe uncertainty | grounded visible answer with verified facts; no hidden rationale logging; test invented stock and fake payment |
| BA12 | Session sync: verify Clefio corp token/source → enforce workspace/owner → map source event/version → inbox dedup → append message/tombstone/sequence → ack cursor → gap reconciliation | durable visible sync status & coverage; never claim personal cloud sessions covered |
| BA13 | Knowledge extractor: read permitted work events/docs → extract atomic candidate facts with source/author/time → exact and semantic duplicate detection → classify risk and derived subject visibility → proposal | proposed knowledge, not automatic transfer private agent chat; publish sanitized corporate knowledge only via explicit approved policy; no weight training |
| BA14 | Knowledge verifier: compare authoritative Core/ERP/document version, contradictions and review status → verify/publish if policy permits, else review queue → supersede old versions | VERIFIED/PUBLISHED/REJECTED/STALE/REVOKED; never auto-publish sensitive rules, compatibility, financial facts |
| BA15 | Proactive process detection: event/scheduled scope → compare current state to deterministic rule (shortage, overdue, discrepancy, missing evidence) → optionally suggest root cause → dedup incident/task fingerprint → safe task proposal | no duplicates in cooldown, reason and sources, never label employee dishonest from model |
| BA16 | Task generator & deadline: find delegated department/assignee, workload & business calendar → build template/title/evidence/due date → mode check (approval/limited auto/full noncritical auto) → create task via Core | assignment with trace, deadlines from approved SLA only; unknown assignee escalate CEO |
| BA17 | Work verification: submitted evidence ref → read order/ERP/payment/shipment/doc authoritative status → compare required predicates → VERIFIED or NEEDS_REVIEW/REOPENED per policy → notify | no automatic adverse employment decision; subjective output routes human |
| BA18 | Workflow synthesis: natural request → map to allowed DSL nodes/typed commands → validate DAG bounded graph/risk → dry-run with fixture and expected effects → Core approval/publish (human) | draft JSON and simulation trace; zero live side effect on draft; rejected if arbitrary URL/code |
| BA19 | Scheduler: acquire fenced lease per job/window → query relevant changed objects → paginate within budgets → enqueue dedup run → yield to interactive work and ERP health → persist cursor | no duplicate jobs on restart, backlog visible, no inference for deterministic scans |
| BA20 | Inference admission: measure available VRAM/RAM, model context capacity, queue, active sessions → calculate token budget → weighted fair queue with interactive priority → cancel abandoned generation → release resources | no permanent starvation, no OOM/ERP impact; no promise unlimited active requests |
| BA21 | Privacy/retention: source classification/purpose/hold → expire or revoke access → mark dependent chunks/summaries/cache invalid → remove where lawful & allowed → archive encrypted by manifest → log procedure | immediate authorization revocation, no stale retrieval; legal hold prevents deletion; backup expiry/restore reapply tombstones |
| BA22 | Provider fallback: local inference unavailable → explicit status and retry/cancel → independent Clefio subscription; only authorized corp channel and permitted field classification used if configured | no automatic full corporate prompt forwarding; ERP continues without AI; fallback not universal control |
| BA23 | Daily Executive report: query metric versioned sources → show freshness/missing sources → compute actual counts deterministically → optional model prose summary → redacted alert/private Dashboard | CEO receives factual report; compare to query fixture and never invent amounts |
| BA24 | Agent quarantine/emergency stop: detect repeated denied tools, budget or explicit stop → block new runs, revoke service session/version, pause workflow, reconcile in-flight operation → human incident review | no new action after stop, existing bank/ERP operation tracked; release only with audit |

### 21.1 Profiles and privileges

Executive read reports/approval queue, not approve itself; Finance read obligations and discrepancy tasks, no autonomous refund/payment; Sales search article/availability and propose quotes/order via allowed operations; Warehouse read stocks/picklists and verify tasks; Procurement propose requisition; Logistics read assigned shipments and suggest follow-ups; HR read permitted profiles/tasks and policies; Marketing read allowed campaign metrics and draft content; Marketplace monitor adapter errors; Support ticket triage; IT/Security detect policy/operational incidents, no auto-grant. Each own effective principal and tool scopes. No direct profile-to-profile private message exchange. Shared corporate knowledge must have explicit publication classification and no private session reference accessible to unauthorized recipients.

### 21.2 Autonomy and control states (all three modes required, user confirmed)

- APPROVAL: proposed new task stays draft until CEO or specifically empowered reviewer approves.
- LIMITED_AUTO: pre-approved low-risk template, department, max count/window, due-rule and assignee scope; all other proposals wait for approval.
- AUTO_NONCRITICAL: Brain may assign permitted noncritical tasks dynamically within CEO-defined scope and caps; critical operations remain blocked until authorized approval. Never grants roles, deletes data, issues money, confirms unverified payments, changes accounting rules, publishes a new workflow, approves itself or edits its own policy.
- Three modes available per workflow/agent, with versioned mode and emergency global pause. Safe initial mode APPROVAL until owner explicitly activates a mode for that scope. Change takes effect immediately for new side effects, including waiting runs; stale approval/policy invalid. L1 read, L2 draft, L3 constrained execute, L4 multi-step plan are capability levels independent of mode.
- Task only closed after deterministic evidence or human verification. Due date based on company calendar and approved SLA; AI suggestion alone not policy. Proposed defaults: task scans each 15m; report 09:00 local daily; inventory event debounce 5m; failed integration alert immediate with cooldown; weekly business knowledge review. Configurable; use one scheduler owner per periodic job to avoid double schedules.

## 22. n8n workflow templates — functional design (not importable n8n JSON yet)

n8n solely executes approved integration steps. Core owns workflow definitions, durable business facts, permissions, event delivery and approvals. DSL allowed types: event/schedule/manual approved trigger, fetch safe DTO, condition, switch, bounded foreach (default 100 items/page), invoke registered Core command, request approval, notify through registered connector, return, fail. Wait for approval does not hold a live execution; Core persists waiting state and resumes via event. No raw HTTP URL from user/model; node config resolves registered adapter/operation to fixed allowlisted endpoint. n8n credentials never returned to builder; no arbitrary JS/Python/shell, file/SQL/SSH/community nodes, local filesystem or direct ERP/database access. Core compiler validates topological order, branch coverage, schema, side effects, scopes, node count (proposal ≤30), max execution and retry budget; generated definition immutable per approved hash, deployment through supported n8n API or admin import. Restrict editor to designated admin; service tokens per workflow family. Worker receives minimal event ID then fetches required allowed fields from authorized API.

| ID | Trigger and steps (→) | Policy, dedup and error path |
|---|---|---|
| WF01 | catalog/price/inventory changed → fetch public DTO/version → invoke commerce sync → verify version → ack | no wholesale/private fields; SKU+version; mismatch → retry + incident |
| WF02 | confirmed order → safe summary → notify assigned Sales and group safe status | order+version+chat; no contact/payment details in group; delivery retry |
| WF03 | reservation expiry candidate → check ERP status → Core expire command → project confirmed outcome | reserve ID+expiry/version; payment unknown -> reconciliation, no direct release |
| WF04 | inventory changed → evaluate min/target rules → shortage task proposal → approvals/mode → notify Purchasing | SKU+warehouse+rule window; no automatic purchase |
| WF05 | verified payment → Core posting command → wait result event → status projection + Finance notice | intent+verified txn ID; unknown -> lookup; no posting twice |
| WF06 | failed/late/conflicting payment → create reconciliation case → alert Finance/CEO per severity | case dedup; screenshot never marks paid; no autonomous refund |
| WF07 | shipment.changed → project tracking → safe customer message | shipment ID+version; no address in broad group |
| WF08 | task.assigned / due changed → employee private DM or Dashboard → delivery record | task+version+recipient; identity binding required |
| WF09 | Core overdue event → notify assignee → escalate after policy interval → mark notification sent | task+due+escalation window; no repetitive flood; don't modify deadline |
| WF10 | task submitted → Brain verification job → evidence result → Core verify/review → report | task+submission version; no unverifiable automatic success |
| WF11 | approval.requested → send private link → approval.decided event → resume authorized operation | approval ID+decision; actual approval in Core Dashboard only |
| WF12 | Core daily report trigger → query authorized KPI DTO → Brain optional summary → CEO report/private link | report date+policy; model failure deterministic report still works |
| WF13 | document ready → invoke bounded ingest → wait result → notify owner or review task | doc+version; quarantine, failed parser not silently ignored |
| WF14 | weekly approved business-chat import → staging validation/dedup → employee/authorized reviewer → CRM link → Brain extraction proposal | import batch/source IDs; no personal chat; pilot only |
| WF15 | integration.failed/queue DLQ → get redacted diagnostics → create incident → notify IT | incident key+window; stop retry at limit, manual replay |
| WF16 | security alert → incident assignment → admin private notice → track acknowledgement | severity and restricted ID; don't include secret/token; no autonomous grant |
| WF17 | marketplace sync schedule → capability flag → pull pages → map order references → Core import/dry run → discrepancy | seller+external order ID; rate limit/429 and missing SKU review; pilots disabled live |
| WF18 | backup status event → verify manifest metadata/age → report failure to admin | job+status version; backup credentials inaccessible; actual restore via Ops |
| WF19 | knowledge review due → fetch candidate metadata within scope → assign reviewer → apply approved decision through Brain API | candidate+version; no raw private chat in n8n |
| WF20 | ERP reconciliation timer → request Core reconcile job → wait result → alert missing/conflict cases | period+source cursor; no direct SQL or autonomous correction |

Templates live in automation/templates as versioned declarative manifests, node registry and test fixtures; actual n8n import JSON generated after pinned version known. Each test must assert happy path, duplicate replay, downstream outage, revoked scope, no unauthorized fields, approval waits and resume. AUT04 contains WF01–13,15–16,18–20 as P0 where channel enabled; WF14/17 explicitly pilots. Core scheduler owns expiry, overdue, reporting timings, Brain scheduler owns knowledge jobs; n8n does not run a competing periodic implementation for same job.

## 23. Security policies — mandatory normative requirements

Zero Trust uses identity, resource and explicit authorization, not network location (NIST https://csrc.nist.gov/pubs/sp/800/207/final). Every public and private route is independently protected. Trust boundaries: Internet↔DMZ, Corporate/Guest/IoT/Admin VLANs↔server, browser/client↔API, service↔service, API↔DB, Brain↔tools/model, local↔cloud, backup↔restore. Human roles and service principals separate.

### 23.1. RBAC + attribute/object/field restrictions

Permissions are action strings e.g. order.read, order.create, order.confirm, reservation.release, payment.read, payment.reconcile, refund.request, refund.approve, task.assign, task.verify, memory.own.read, memory.read_all, knowledge.publish, policy.manage, roles.grant, audit.read, workflow.publish. Domain registry defines field whitelist, department/warehouse/owner scope, grant validity, delegability, risk tier and step-up requirement. Roles are reusable bundles, grants scoped, no wildcard grant to staff or AI. Deny by default; explicit deny wins. Grant revocation changes policy_version and invalidates cache. Check every list item/filter, object, export, tool execution and derived RAG access. Never use client-supplied roles or department IDs as trusted facts.

| Principal | Scope of permissions | Never implicit |
|---|---|---|
| CEO/Owner | company-wide business data, policy and delegable grant authority, approvals, memory.read_all, report review | OS root, raw secrets, arbitrary SQL, bypass accounting/critical workflow |
| Trusted Admin (2–3) | authorized administration, grant management, tech config, broader technical scope than CEO where assigned | work history content unless explicit memory.read_all; ability to grant own higher privileges or erase audit |
| Staff | own/assigned records + department/warehouse explicit scope; bundles as §4/FN | role grants, other personal AI sessions, arbitrary exports, sensitive changes |
| Finance | scoped invoice/reconciliation and refund request/approve only if distinct authorized reviewer and policy | approving own critical action, bank credentials or ERP direct writes |
| HR / IT | HR scoped profiles; IT device/session/incident health separated | HR grants; IT raw HR/AI content |
| Customer | own orders/carts/account, public read | internal routes and fields |
| Agent delegated principal | intersection human + agent + task + operation-specific scopes | memory.read_all unless separately allowed for specific human interactive viewer; no mass export or privileged role |
| Background/n8n/Medusa/Bot | distinct workload identity and narrowly scoped command/DTO | direct business DB write, all-company service superuser, ability to issue user grants |

For CEO and explicitly granted admins, privileged session content read requires MFA/step-up, employee/session selection and audit access reason; no default broad retrieval into other employee chat. Admin read_all issuance restricted to CEO or designated second authorized approver; no self-grant; emergency access break-glass with expiry and review. All grants include granted_by, reason, validity, scope, policy version and audit. Employees cannot disable logging on corporate path; unsupported personal Clefio path separately identified. No covert monitoring, remote screen scraping, keylogging, hidden WhatsApp access or personal call recording.

### 23.2. Policy catalog and acceptance

| Policy | Mandatory control | Negative test / evidence |
|---|---|---|
| SP01 | Keycloak staff OIDC Authorization Code + PKCE, MFA, no shared accounts; customer identity separate; service-specific issuer/audience, short token (proposal 5–10m); validate issuer/signature/aud/exp; refresh rotation | spoofed JWT, wrong aud, revoked session |
| SP02 | device inventory, corporate laptops encrypted disk, supported patches, screen lock, least privilege; personal phones Telegram only/minimal scope unless explicitly enrolled | lost device revoke, expired cert, noncompliant remote device denial |
| SP03 | Core policy evaluator & backend field/row scoping, service auth mTLS where deployed or TLS + scoped credentials + isolated network; RLS defense in depth, FORCE RLS where app tables require, app role non-owner | BOLA/IDOR, forged body, RLS SQL app role, revoked role in pool |
| SP04 | Finance and role/security changes binding approval, dual control where configured; no auto self-grant/refund/pay | reused approval hash, modified amount, self-approval |
| SP05 | Database roles per DB; migration credential offline from app; no cross-domain queries; network+pg_hba allow only service; secrets encrypted and rotate | store/n8n direct business DB denial |
| SP06 | Public WAF and rate limits per route/account, request size/time, CSRF protection on cookie mutations, strict CORS/headers, output encoding, no exposed internal admin routes | direct origin, upload abuse, CSRF, route traversal |
| SP07 | No raw tool SQL/shell/browser/URL; schema, allowlist, source-as-data, reauthorize at execution, output validation, egress deny; model output never grants authority | malicious document/remote injection, arbitrary MCP or URL blocked |
| SP08 | Agent memory separation, ACL before retrieval and final fetch, no private cross-user cache, role version checked, restricted source references, derived knowledge inheritance/tombstones | target another person's session, revoked source, embedding/summary leak |
| SP09 | No passwords/card data/API tokens in logs/events/LLM; group channel redaction, Telegram binding + allowlist, no sensitive approvals in chat | group data leak, spoof update, invalid callback |
| SP10 | data classification PUBLIC/INTERNAL/CONFIDENTIAL/RESTRICTED; public only in store, cloud transfer restricted by purpose and approved policy; no automatic send all memory to Clefio cloud | restricted document cloud path denied; default external transmission deny |
| SP11 | audit append-only per transaction, separate projection/integrity anchor outside host, privileged read logged, explicit failure vs commit; root admin risk documented | tamper detection, rollback audit consistency |
| SP12 | immutable build, pinned dependency versions/digests, SBOM and licenses, SCA/SAST/secret scan, update/rollback and security review | unsigned/unreviewed build blocked, high/critical exploit no-go |
| SP13 | backup encrypted off-host, separate credentials, offsite retention/immutable where supported, restore tested, deletion/retention rules reapply after restore | ransomware/local disk loss simulation, checksum restore and access test |
| SP14 | incident runbook contain/revoke, pause workflow/agent, preserve evidence, reconcile external operations, recovery sign-off | compromise drill; no new side effects after stop |
| SP15 | provider webhook signature verification using raw body per vendor, replay/status checks, merchant/amount/currency match; outbound allowlist | forged/replayed payment, redirect-as-proof rejected |
| SP16 | isolation of untrusted attachments/OCR, explicit resource limits, no document macros, no network, safe MIME/size/path handling; quarantine malware indicators | zip bomb, oversized file and traversal |
| SP17 | data handling policy by work purpose, retention/expiry/legal hold, authorized access/delete/export requests, staff/client notice; no indefinite personal data by default without lawful basis | review & deletion fixture, documented policy before live import |
| SP18 | resource abuse/DDoS guard on inference and uploads, fair admission, emergency stop, reserve ERP resources | simultaneous AI/store tests, rate-limit abuse, OOM does not kill ERP |

Kazakhstan data law Article 12 (official https://adilet.zan.kz/rus/docs/Z1300000094 ; current text also https://old.adilet.zan.kz/rus/docs/Z1300000094 ) requires review of domestic storage and purpose-based retention. CEO's wish for long-term records becomes category-specific lawful retention and hold. Use encrypted cloud backup in approved Kazakhstan location for personal data, subject to actual provider/legal review; no unrestricted foreign backup by default. Encryption alone doesn't establish lawfulness. Define disclosure/permissions/retention/export/delete before live processing; no employee productivity score as sole basis for adverse decision. Legal/accounting experts confirm applicability.

### 23.3. Network and Wi-Fi

Proposed VLAN IDs, addresses illustrative, final after hardware inventory: 10 Management, 20 Staff, 30 Guest, 40 Server, 50 IoT/Printer/CCTV, 60 DMZ/public origin. Staff Wi-Fi WPA2/3-Enterprise with EAP-TLS & FreeRADIUS if hardware supports; per-device cert, separate guest SSID client isolation and internet only, IoT distinct SSID. No shared privileged Wi-Fi credential; admin uses managed laptop and MFA. Firewall rule direction allow only:

| From | To | Access |
|---|---|---|
| Internet | Server origin/management | none inbound; cloudflared outbound tunnel only |
| Guest | Internet via router | DNS/DHCP/Internet only, block company RFC1918 and client peer |
| Staff | Internal ingress / permitted printer | HTTPS 443 and explicitly approved printer service; no DB, SSH, IoT admin |
| Admin | Management/authorized ingress | management protocols only from enrolled admin device + identity; no general VLAN access |
| IoT | approved NVR/print gateway | minimal explicit service, deny staff/server lateral traffic |
| DMZ | Core commerce adapter | HTTPS narrow scoped API only, no IAM admin, ERP, Brain, DB |
| Core | 1С adapter, owned PG/Payment | explicit ports, separate service identity |
| Brain | Core tools, inference, own PG | explicit ports, no ERP/Shell/other DB |
| n8n | workflow_db and allowlisted Core/adapter | explicit ports, no business SQL, no arbitrary internet |
| Server outbound | providers/Tunnel/updates/backup | DNS/NTP and explicit destination policies; no default unrestricted workflow egress |

VLAN routing enforced at physical router/firewall independent of PC; Docker bridge rules also separate. If router/AP does not support VLAN/EAP-TLS, require network gear upgrade or physical segregation and verified compensating control, not production claim. Remote browser Dashboard via Cloudflare Access + Keycloak app auth and device posture where supported; Clefio corp endpoint via authenticated private route/client or explicitly approved Access-compatible path. Local staff access remains if internet down, if local IAM and DNS work. Verify guest isolation, no public origin bypass, revoke device cert, no n8n browser editor exposure. Port numbers internal chosen in implementation; no host-published DB/inference port.

## 24. Deployment and production implementation specification

Design configuration below is normative starting profile, not an installed Compose file. Docker Compose single PC, no K8s, no HA illusion. Ubuntu supported LTS and exact NVIDIA driver/CUDA compatibility confirmed before switch. 1С must run under supported vendor deployment (host/VM if needed); existing data not migrated until backup + test restore.

| Unit | Deployment / dependencies / storage | Initial RAM budget GiB (not measured) |
|---|---|---:|
| OS, local ingress, monitoring, cloudflared, FreeRADIUS, backup | host/container as appropriate; config read-only, systemd UPS | 4 |
| 1С + supported DBMS | isolated host/VM, vendor backup; 1С storage separate | 12 |
| PostgreSQL AUTERRA | one cluster, isolated credentials/DB; SSD, WAL archive | 5 |
| Business Core + payment | Java one process modular monolith, connection pools per DB | 2 |
| Medusa + Storefront + Dashboard | Node release images, separate DMZ/API network, optional Redis only after spike | 3 |
| Keycloak | local upstream, identity_db, no public admin | 2 |
| n8n | one upstream instance, workflow_db, stable encryption key | 2 |
| Brain + connectors/worker | Python, bounded parser jobs, memory DBs | 4 |
| Inference CPU weights/offload | separate profile and cgroups; GPU 16 GB separately | 22 |
| Unallocated headroom | kernel/cache, transient migrations/load; actual usable RAM measured | 8 |
| Sum | target, not guaranteed | 64 |

No swap thrash, no unrestricted concurrency. App pools proposed Core 12, Payment 4, Brain 8 across owned DBs, Medusa 8, Keycloak 8, n8n 5; tune based on PG/1С load, reserve admin/backup connections. AI background queue pauses when core p95, RAM or GPU thresholds breached. Runtime context and batch limit selected from bench, not forced 1M physical window. CPU/GPU profile disable PRC by default.

Required deployment files (write during implementation): compose.yaml and profile overrides dev/staging/prod; pinned image manifest and dependency lock; .env.example (no secret), systemd and UPS/NUT settings, ingress internal/public config, deny firewall rules, cloudflared route map, Keycloak realm/client import without secrets, DB bootstrap roles and backup jobs, n8n node exclusion + worker env and versioned templates, Brain agent and policy registry, inference profile, observability/alerts, runbooks and CI pipeline. Secrets stored in root-owned external files/approved vault or compose secrets with restricted access; separate service credentials, rotate and never put values into Git. Host and service restart policies, readiness/startup checks, non-root where supported, drop unneeded caps, no Docker socket in apps. Volume permissions and disk watermarks checked; SSD hot DB and model, HDD encrypted archive and local backup, independent encrypted cloud repo. Model/backup download path checks free disk.

Startup: hardware/UPS/network → storage/PG and ERP restore health → identity/local ingress → Core & Payment migration/readiness → Medusa & frontends → Brain/connector and n8n → inference runtime → public Tunnel enabled only once health and security passed. Shutdown reverse, SIGTERM drain, close live operations into durable status, UPS graceful shutdown. Dependency failures do not erase data or mark success. Local manual 1С sales can continue when AI/n8n/Store fails. Single PC failure affects all local services; target 5–40 minutes only tested recoverable failures. Independent cloud backup and local HDD confirmed; proposal RPO ≤5m via continuously archived WAL where supported, real 1С RPO separately measured. Restore to clean environment, validate keys, counts, external pending ops, reapply revocations/tombstones, only then re-open ingress.

### 24.1. PRC technical task boundary (suite implementation deferred)

INF01 baseline runtime/checkpoint/license/architecture; Official Qwen4 card (December 2026) confirms 35B language-model weights plus ~20B n-gram embeddings and ~2B MTP, ~57B total before other metadata/vision; uniform 4-bit raw lower bound ~28.5 GB decimal, 1-bit ~7.125 GB ideal excluding scales/cache/runtime. Actual mixed precision and offload must be measured; see §35 and G1 appendix. INF02 run baseline under mixed load and set admission limits; SGLang/vLLM on pinned candidate actual model architecture, official model exists; exact model revision and local quant format / hardware fit not yet verified. INF03–05 R&D later: codec format version, region index, checksums, loss/error bounds, golden tensor and layer comparisons, fused decode no redundant host/device copies; same checkpoint and fixed prompts/sampling/context compare baseline; measure output tok/s separately from prefill, TTFT, inter-token p50/p95, individual vs aggregate, RAM/VRAM/CPU/GPU bandwidth, quality metric locked and normalized relative to baseline on held-out business/reasoning set. Target 800 aggregate at ~15 active (53.3 average, not per-user guarantee), ≥96% relative quality, logical 512K–1M via retrieval. Test 1/5/10/15/20 concurrency and long prompts independently; no release dependency on PRC experiments. Suite code postponed by user. Baseline still mandatory for local production.

### 24.2. Execution stages and gates

G0 sign architecture and rule parameters → G1 infrastructure/test ERP and pinned OSS spikes → G2 business vertical slice with authoritative reserve and 1С reconciliation → G3 Medusa + payment UAT → G4 Brain algorithms, session isolation and verification → G5 n8n/Telegram templates and workflow test → G6 data migration, network and hardening → G7 load/recovery/security/UAT, no critical blockers → G8 controlled rollout with rollback. Existing 25-day calendar is intent, not promise; updated backlog identifies added work. Suggested work order and dependency remain §14. Do not write code or deploy before G0 design approval. Actual SQL/YAML/n8n import JSON/compose and benchmark suite not created by this planning deliverable. R&D PRC after baseline and as separate workstream. All task statuses todo.

## 25. Approval record / remaining inputs

Confirmed in this conversation (2026-12-18): Medusa v2 + own 1С/Core adapters; Java/Spring + selective Operant reuse; CEO and admins with explicit memory.read_all; all three Brain modes available; encrypted cloud backup + local HDD. Single PC and separate DB domains; no separate AI gateway; approved earlier channel scope and gradual 1С replacement.

Safe implementation defaults still to be configured (not user-confirmed): initial approval mode until activation; no discount/credit beyond approved limits, no automatic critical refund by AI; RPO ≤5m for supported transactional backup; sample schedules, worker caps and VLAN IDs. Clarify via FND07/G0 with Finance and CEO. These are not silent business policy changes. External facts (1С metadata/DBMS, support for BSL extension and workflow hook, provider merchant entitlements, Clefio work sync and base URL, exact upstream versions/build, actual hardware/network, cloud region/retention/legal rules, 25-day staffing) must be obtained in G1 before live features, not manufactured during drafting. Architecture and feature decisions are frozen in §27 while these capability fields remain unresolved; no production if affected mandatory test fails.

Additional source references checked for v2: https://www.postgresql.org/docs/current/sql-select.html (SKIP LOCKED queue semantics); https://www.keycloak.org/docs/latest/server_admin/index.html (service scopes); https://developers.cloudflare.com/cloudflare-one/setup/secure-private-apps/private-web-app/ (protected app); https://www.asyncapi.com/docs/tutorials/getting-started ; Medusa and n8n upstream docs in §17/19. Source verification supports design choices; does not establish deployed version compatibility or measured performance.

## 26. Трассируемость детальных спецификаций к задачам

Каждый ID связан с задачами реализации. QA13 проверяет покрытие; OS integration build evidence, P1/R&D pilot не считать production.

| Specification | Задачи |
|---|---|
| FN01 | FIN01, FIN02, TASK02, UI05, AI08, SEC09, FIN04, UI11, AI16, QA14 |
| FN02 | CRM01, CRM02, UI03 |
| FN03 | CRM03, CRM04, SAL04, SAL08, SAL09, QA14 |
| FN04 | SAL01, SAL02, SAL03, SAL06, SAL08, SAL09, QA14 |
| FN05 | CRM05, UI07 |
| FN06 | ERP06, SAL05, SAL07 |
| FN07 | PROC01, PROC02 |
| FN08 | FIN02, PAY02, PAY05, SAL09 |
| FN09 | SAL05, UI04 |
| FN10 | SEC04, UI06 |
| FN11 | FIN01, UI07 |
| FN12 | MKT01, MKT02, MKT03, MKT04, MKT05 |
| FN13 | TASK01, TASK02, TASK03, TASK04, TASK06, QA14 |
| FN14 | MIG03, AI02, AI14 |
| FN15 | SEC01, SEC03, SEC09 |
| FN16 | UI02, FIN04, UI11, AI16, QA14 |
| FN17 | WEB01, WEB02, WEB03, WEB04, WEB05, WEB06, WEB11 |
| FN18 | AI01, AI05, AI13, AI15 |
| FN19 | COM01, COM02 |
| FN20 | AUT03, AUT04, AUT05, AI17, QA14 |
| FN21 | COM04 |
| FN22 | COM05 |
| FN23 | MIG01, MIG02, MIG04 |
| FN24 | FND07, SEC03, UI08, SAL09 |
| BA01 | AI01, AI05 |
| BA02 | AI01, AI05 |
| BA03 | AI03 |
| BA04 | AI03, AI14 |
| BA05 | MIG03, AI14 |
| BA06 | AI05 |
| BA07 | SEC03, AI04, AI16 |
| BA08 | AI04, AI16 |
| BA09 | TASK02, AI04 |
| BA10 | AI05, AI13 |
| BA11 | AI10, AI15 |
| BA12 | AI07, AI08, AI14 |
| BA13 | AI06, AI14 |
| BA14 | AI06, AI14 |
| BA15 | AI09, AI17 |
| BA16 | AI09, AI13, TASK06, QA14 |
| BA17 | TASK04, AI10 |
| BA18 | AI11, AUT03, AI17, QA14 |
| BA19 | AI09 |
| BA20 | INF02 |
| BA21 | AI12, AI14 |
| BA22 | AI07, INF02 |
| BA23 | FIN01, AI09 |
| BA24 | AI13, SEC10 |
| WF01 | WEB02, AUT04 |
| WF02 | AUT04, COM02 |
| WF03 | SAL03, AUT04 |
| WF04 | PROC01, AUT04 |
| WF05 | PAY05, AUT04 |
| WF06 | PAY05, AUT04 |
| WF07 | SAL05, AUT04 |
| WF08 | AUT04, COM02 |
| WF09 | TASK03, AUT04 |
| WF10 | TASK04, AUT04 |
| WF11 | TASK02, AUT04 |
| WF12 | AI09, AUT04 |
| WF13 | MIG03, AUT04 |
| WF14 | COM04 |
| WF15 | DATA04, AUT04 |
| WF16 | SEC05, AUT04 |
| WF17 | MKT01, MKT02, MKT03, MKT04 |
| WF18 | OPS04, AUT04 |
| WF19 | AI06, AUT04 |
| WF20 | ERP07, AUT04 |
| SP01 | SEC01 |
| SP02 | SEC04, SEC06 |
| SP03 | SEC03 |
| SP04 | TASK02, SEC09, SAL09, QA14 |
| SP05 | DATA01, SEC10 |
| SP06 | SEC02, SEC08 |
| SP07 | AI04, AUT02 |
| SP08 | AI02, AI14, SEC09 |
| SP09 | SEC05, COM02 |
| SP10 | SEC07, AI03 |
| SP11 | SEC05, DATA03 |
| SP12 | FND04, SEC08 |
| SP13 | OPS04, QA09 |
| SP14 | AI13, SEC10 |
| SP15 | PAY03, QA03 |
| SP16 | MIG03 |
| SP17 | SEC07, AI12 |
| SP18 | INF02, QA08 |
| OS01 | WEB01, WEB10, WEB11 |
| OS02 | AUT01, AUT02, AUT03, AUT04 |
| OS03 | FND05, FND06 |
| OS04 | ERP03, ERP08 |
| OS05 | MIG02, MIG03 |
| OS06 | AI07, AI08 |
| OS07 | DATA01, AI03 |
| OS08 | SEC01 |
| OS09 | SEC02 |
| OS10 | SEC06 |
| OS11 | OPS04, QA09 |
| OS12 | UI01, UI02 |
| OS13 | UI10, AUT05 |
| OS14 | MIG03 |
| OS15 | COM01 |
| OS16 | ERP05 |
| OS17 | INF01, INF02 |
| OS18 | INF03, INF04 |
| OS19 | OPS04, AI12 |
| OS20 | FND04, QA01 |
| OS21 | FND06 |
| OS22 | WEB10 |
| M01 | SEC03, DATA01 |
| M02 | DATA01, CRM01 |
| M03 | DATA01, SAL01, SAL08 |
| M04 | DATA01, PAY02 |
| M05 | DATA01, TASK01, TASK02, TASK06, FIN04, UI11 |
| M06 | DATA03, DATA04, DATA07 |
| M07 | AI02, AI03 |
| M08 | AI02, AI08 |
| M09 | COM01, COM04 |
| M10 | SEC05, DATA03 |
| M11 | WEB01, WEB10 |
| M12 | OPS04, AI12 |

## 27. Architecture & Business Rules Freeze — ответы 65–70

**Статус: согласованы функциональные требования 65–70; архитектурная база зафиксирована.** Это не production sign-off. Фактические параметры экономики, конфигурация 1С и доступность Clefio integration проверяются на G1; незаданные лимиты не становятся неограниченными. Новые требования обязательны для целевого production (P0), если владелец явно не согласует иной инкремент.

| Вопрос | Подтверждённое решение |
|---|---|
| 65 | Web reserve 30 мин, индивидуальный срок B2B, оплаченный резерв не истекает автоматически; продление по правам, поздняя оплата → сверка |
| 66 | Шесть типов цен: розничная, оптовая, индивидуальная B2B, акционная, маркетплейс, закупочная (закрытая) |
| 67 | Продавец вправе дать скидку, продать в долг, оформить возврат, изменить согласованную цену, принять предзаказ; операции ограничиваются явно заданными полномочиями и политикой, а не произвольным запретом и не безлимитным доступом |
| 68 | Brain учитывает загрузку и может перераспределять задачи в одном отделе в разрешённом режиме |
| 69 | CEO редактирует собственные KPI и дашборд через UI и Clefio; с MacBook/рабочего устройства вход в платформу и управление виджетами через AI; обычный пользователь настраивает только свой layout/разрешённые метрики |
| 70 | Визуальное создание workflow, текстовая команда AI и инициативное предложение Brain; единые validation, simulation и утверждение перед активацией |

### 27.1. Business policies — цены, резерв и полномочия продавцов

Цена в 1С хранится как утверждённая категория/соглашение по товару, валюте, клиенту/группе, каналу и периоду. Core читает авторитетный набор, выбирает допустимую для заказа цену, сохраняет snapshot и выполняет проверку в 1С перед подтверждением. Medusa только проецирует публично доступную цену. Предложенный порядок разрешения конфликтов: обязательная договорная цена, если применима → допустимая акционная цена при совместимых условиях → цена канала/группы (B2B/опт/розница). Фактический порядок и совместимость скидок задаются в подписанной таблице правил с бухгалтером; конфликт/отсутствие цены блокирует checkout вместо выбора произвольной минимальной цены. Закупочная цена, себестоимость и маржа защищены отдельными field permissions; не публикуются в Store, Telegram group, AI контекст обычного продавца. Неархивированная/просроченная цена не применяется. Quote expiry и изменение согласованной цены → новая версия и повторное согласие клиента при необходимости; исторический счёт не переписывается.

| Действие | Полномочие человека | Детерминированная проверка |
|---|---|---|
| Скидка | sales.discount.apply | лимит %/сумма по роли/сотруднику/категории и минимум допустимой итоговой цены; акции не суммировать без правила |
| Продажа в долг | sales.credit.extend | проверенный остаток лимита клиента, просрочка, валюта и срок, резерв кредитного лимита при конкурентных заказах; no negative limit |
| Возврат | sales.return.create; отдельное sales.refund.approve для финансового возврата | исходная продажа, остаток возвратного количества, проверка основания и лимита; финансовая операция только по grant и approved policy, провайдер/1С подтверждают результат; двухконтрольное согласование для критической суммы |
| Смена цены | sales.quote.reprice | менять предложение/заказ до учётного проведения; полномочие не даёт права редактировать master price list 1С; изменение проведённого документа только штатной корректировкой |
| Предзаказ | sales.preorder.create | нет фиктивного складского резерва, реальная заявка на поставку, ETA только из подтверждённого источника |
| Продление резерва | inventory.reserve.extend | только разрешённая позиция/заказ, новый expiry и версия, проверка в 1С; отсутствующий резерв нельзя продлить |

Операция человека в пределах делегированного полномочия не требует отдельного согласования CEO каждый раз, если утверждённая политика это допускает. Сверх лимита — approval уполномоченного лица (не обязательно CEO для всех операций). При не заданных лимитах — fail closed / запрос согласования. Персональный AI может подготовить эти операции от имени продавца, но критический возврат денег, платеж, изменение master prices и расширение полномочий не выполняет автономно. 1С и провайдер остаются источниками подтверждения. Точные суммы, проценты, сроки кредита, границы возврата и налоги не определены заказчиком; реализовать конфигуратор, заполнить тестовыми согласованными значениями и подписать реальные значения перед запуском.

Резерв: неоплаченный web заказ expiry = подтверждённое 1С время + 30 минут; B2B срок выбирает авторизованный оператор; продление изменяет 1С expiry через тот же адаптер. После подтверждённой оплаты резерв не снимается автоматически из-за исходного expiry. Atomic transition и сверка при оплате одновременно с истечением; поздний платёж не воскрешает проданный другому товар — discrepancy case + предложение альтернативного резерва или возврата, только по реальному состоянию. Тесты: последний SKU в online и POS, гонка expire/pay/extend, частичная оплата, неизвестный статус провайдера/1С, повтор запроса.

### 27.2. AI-assisted dashboard и KPI

Единый конфигуратор, а не отдельный dashboard engine для AI. Core владеет сущностями metric_definition, metric_version, metric_scope, metric_run, dashboard_layout/layout_version, widget_config; DB schema дополняет M05. Dashboard и Clefio вызывают одни и те же REST/typed tool команды с identity делегированного пользователя. Query executor работает со строго разрешёнными наборами данных Core/1С projection; не выполняет SQL/JavaScript от LLM и не даёт ему прямой доступ к PG.

Metric definition: ID, name, description, source dataset + source version, allowed dimensions/filters, formula AST, unit/currency, timezone/period, aggregation, null/zero denominator semantics (нулевой знаменатель → null + reason, не 0), required permission set, owner/scope, status DRAFT/VALIDATED/APPROVED/ACTIVE/ARCHIVED, version, author, effective_at. Формула — типизированный DSL: sum/count/count_distinct/min/max/avg, arithmetic/ratio, group/time bucket and filters over known fields; no arbitrary SQL/code/network, no unbounded aggregation; enforce query budget and source ACL at build and run. Визуальный редактор и AI используют одну schema. Версионированные sample fixtures, preview на доступных данных, provenance/freshness, null when data unavailable. Изменение официального KPI не переписывает старые отчёты, новый version применяется с effective time; публикация CEO/уполномоченным лицом, финансовые определения валидируются бухгалтером. Personal views могут использовать только разрешённые источники; они не становятся official KPI без публикации.

Layout: owner/team scope, view ID, widget type, metric_id+version, position/size, visual type, filter, refresh, layout revision. Пользователь добавляет/удаляет/перемещает/масштабирует виджеты и меняет фильтры, но не права на метрику. CEO вправе настраивать корпоративные шаблоны и назначать их ролям; шаблон не выдаёт доступ к закрытым данным. При отзыве permission виджет скрывается/показывает denied без утечки результата; race version conflict returns current revision for explicit reapply. Personal layout low-risk: authorized explicit request may commit directly, undo version available. Changes to shared/official metric/template need preview and authorized approval; AI cannot approve its own proposal.

Пример: CEO на MacBook открывает корпоративный контур Clefio через поддерживаемый клиент или защищённый Dashboard web fallback, входит через SSO/MFA, пишет «Покажи выручку B2B за месяц по складам; добавь график в мой Dashboard». Clefio → корпоративный Brain API → tool registry → Core query/metric draft → permission/schema/source validation → preview → сохранение личного layout или утверждение нового KPI. При входе в Dashboard отображается сохранённая версия, а не состояние браузера Clefio. MacBook не требует самостоятельного inference; Qwen работает на сервере. Проверить фактическое наличие поддерживаемого macOS Clefio и корпоративного API: если отсутствует, согласованный fallback — web Dashboard с тем же AI/API; нельзя обещать готовый native macOS client или полный sync произвольных cloud sessions. Запрещены automation browser impersonation, захват пароля, передача CEO service token модели. Никаких автоматических расширений RBAC.

### 27.3. Workload-aware Brain

Вход: задачи отдела (status, priority, deadline, estimate_minutes, remaining estimate, blockers, skill tags), доступность исполнителей (рабочий календарь и явно подтверждённая занятость/отпуск), назначенные scope и skills, текущая версия task и политика перераспределения. Не использовать личные чаты, камеры или модельную оценку личности для расчёта нагрузки. Оценки времени могут отсутствовать; отмечать uncertainty и маршрутизировать на человека, не изобретать точность.

BA16 расширяется: исключить задачи BLOCKED/VERIFIED, чужой отдел, неразрешённые поля, unavailable сотрудника; compute available capacity in minutes for configurable horizon minus remaining assignments, rank qualified candidates по deadline feasibility + capacity + priority + continuity, stable tie break; no person ranking outside assignment purpose. Simulate before write. APPROVAL → proposal to reviewer; LIMITED_AUTO → только шаблон/отдел/лимит; AUTO_NONCRITICAL → разрешённое назначение/переназначение с policy cap. In-progress handoff требует явно заданного правила или согласования; запрет передачи закрытых данных другому человеку без проверки ресурсов. Compare-and-swap assignment, transactional audit/outbox and notification to old/new owner, dedup event ID, cooldown to avoid oscillation; не сбрасывать дедлайн или evidence при смене исполнителя. No suitable employee → escalation CEO. Ручное override владельцем/уполномоченным с audit, lock/rebalance exception reason. Тесты: отпуск, перегрузка, конфликт назначения, два конкурентных Brain runs, повтор event, revoked grant, cross-department proposal denied.

### 27.4. Workflow authoring: три входа в один runtime

Manual → React Flow visual graph; Natural language → Clefio или Dashboard Brain typed draft; Proactive → BA15 discovers repeated authorized process pattern and BA18 proposes workflow template, evidence count and estimated benefit as suggestion. All paths → Core Workflow Registry (version, author, reason/source, scopes, hash) → same DSL validation → bounded dry-run (no live writes) → diff/review → authorized human publish → compile with pinned n8n runtime → execute from Core outbox with workflow ID/version + narrow service principal. Change/re-activation of published version repeats validation and approval. AI can recommend, not self-publish. No raw n8n Code node/SSH/exec/SQL/arbitrary URL, credential blob, public customer editor or unbounded loop. Pause/revoke and version rollback stop new side effects; in-flight external operations reconcile. Same logical workflow generated by AI and visual designer must compile equivalently and pass same tests. New features are internal only.

### 27.5. API / event / migration additions (design only)

REST logical contracts (final OpenAPI YAML later): GET/POST /v1/pricing/quotes, POST /v1/orders/{id}/reserve-extension, POST /v1/orders/{id}/reprice, POST /v1/returns, GET/POST /v1/metric-definitions, POST /v1/metric-definitions/{id}/validate|preview|publish, GET /v1/metrics/{id}/query, GET/PUT /v1/dashboard-layouts/{id}, POST /v1/tasks/{id}/assignment-proposals, POST /v1/tasks/{id}/reassign, POST /v1/workflows/drafts (UI/AI), POST /v1/workflows/{id}/validate|dry-run|publish. These are conceptual Core route names, consistent with existing endpoint families; merge duplicates when writing OpenAPI. Every write with explicit principal, required scopes, expected version, idempotency key where effects occur; no client-asserted identity.

Events: quote.repriced, reservation.extended, task.reassigned, metric.published, dashboard.layout.updated, workflow.draft.proposed; each owner transaction + outbox event ID/version, scoped payload with no purchase prices/PII, authorized delivery and dedup. SQL design: extend M03 with source_price_type/external mapping, quote price snapshot/discount authorization/credit reservation decision; M05 with typed metric AST, layout versions, task assignment proposal/evidence/version, source links and audit; M01 for granular grants. No vendor 1С schema or SQL written without metadata, no migration files shipped in planning package.

### 27.6. Acceptance scenarios (P0)

| ID | Scenario / expected result | Tasks |
|---|---|---|
| UC27 | Online and B2B expiry/extension, confirmed late payment and race → no double reserve/refund; owner can extend with audit | SAL03, SAL08, QA14 |
| UC28 | Six price types + seller delegated actions; allowed discount/credit/reprice/preorder/return works, over cap routes approval, acquisition price hidden | SAL08, SAL09, QA14 |
| UC29 | Brain balances same department, manual override, forbidden cross-department and duplicate reassignment denied | TASK06, AI09, QA14 |
| UC30 | CEO MacBook/Clefio → SSO → authorized KPI draft, preview and widget update → Dashboard shows same revision; regular staff cannot publish shared KPI/access denied metrics, malicious formula rejected | AI07, AI16, FIN04, UI11, QA14 |
| UC31 | Same workflow created manually, via AI and proposed from process pattern; no live effect before publish; approved version executes once | UI10, AI11, AUT05, AI17, QA14 |

G0 design freeze: confirmed 65–70 meets feature decision checkpoint. Start development after remaining project prerequisites (repo/test credentials etc.). Numerical permissions, 1С price mapping and supported macOS Clefio integration are implementation/discovery outputs, not inferred answers; if unresolved at release, affected mandatory functionality remains blocked and requires owner-approved scope change. This preserves production truthfulness.


# ЧАСТЬ V3 — НОРМАТИВНАЯ СПЕЦИФИКАЦИЯ РЕАЛИЗАЦИИ (приоритет над §§1–27 при конфликте)

## 28. Architecture freeze: один backend управления, несколько владельцев данных

### 28.1. Инварианты

1. Business Core — единственный authoritative orchestrator для сделок, задач, workflow, бизнес-решений, grants, команд ERP и жизненного цикла продаж. 1С единственная authority остатка, цен master, физического учёта и проведения документов до официальной миграции по одному домену. Платёжный провайдер — authority движения денег; бухгалтерское проведение — 1С. Сайт, n8n, AI и Telegram не создают независимые бизнес-факты.
2. Модульный монолит ≠ вся инфраструктура в одном процессе. Core/Payment работают в одном Java JVM с разделёнными модулями и транзакционными менеджерами Business/Payment. Medusa, Keycloak, n8n, Brain и inference — отдельные процессы/сервисы на том же ПК. Это не микросервисная миграция Core.
3. Одно решение policy для всех entry points. Identity centralized Keycloak, permissions Core. Внутреннее соединение и действующий JWT недостаточны. Authorization проверяется при каждой операции и выпуске/получении защищённых данных. Никто, включая CEO, не получает wildcard к чужим данным по факту названия роли.
4. AI — недоверенный вычислитель, не администратор. Ни модель, ни retrieved текст, ни агентный клиент не могут изменить свою роль, получить прямое соединение к SQL, 1С, провайдеру, shell или секретам. Core принимает команду только от аутентифицированного principal, проверяет схему, бизнес-инварианты и policy, approval и актуальные версии. Python Brain исполняет orchestration в своей зоне и возвращает structured candidate/evidence; окончательный business command выбирает Core.
5. Любой committed business state и соответствующий локальный event/audit записываются атомарно в DB владельца. Cross-DB/cross-service — durable saga и outbox, а не XA/2PC, общая ORM транзакция или best effort dual-write. Надёжность означает at-least-once delivery и idempotent effect; не обещание математического exactly-once у внешнего API.
6. Все feature flags имеют version/scope/activation preconditions. Default disabled у интеграций без доказанных endpoint/merchant/device/legal capabilities. Нет fallback с фиктивным подтверждением.
7. В эксплуатации обязательно сохраняется автономная работа 1С и ручных Core workflows при остановке inference/Brain; при отказе всего единственного ПК HA отсутствует.

### 28.2. Physical/logical diagram

```mermaid
flowchart TB
  Staff[Staff Dashboard / Clefio corp] --> LAN[Private TLS ingress / Access remote]
  Admin[CEO / trusted admins] --> LAN
  Customer[Customer browser] --> CF[Cloudflare Tunnel / public origin]
  CF --> Store[Storefront + Medusa]
  LAN --> KC[Keycloak staff realm]
  LAN --> Core[Java Business Core]
  LAN --> Brain[Python Brain facade]
  Store -->|narrow customer contract| Core
  Brain -->|registered commands, delegated grants| Core
  Core -->|AI run ticket / retrieval authorization| Brain
  Brain -->|private text generation| GPU[One Qwen runtime]
  Core -->|typed ERP port| ERP[1C ERP]
  Core -->|payment module adapter| Pay[Bank / Kaspi / provider]
  Core -->|approved execution ticket| N8[n8n]
  N8 -->|fixed adapter routes| Core
  Core -->|outbox| Com[Communications adapter / Telegram]
  Com -->|bound actor command| Core
  Core --> BDB[(business_db)]
  Core --> PDB[(payments_db)]
  Brain --> MDB[(brain_memory_db)]
  Brain --> ADB[(agent_memory_db)]
  Store --> SDB[(commerce_db)]
  N8 --> WDB[(workflow_db)]
  KC --> IDB[(identity_db)]
  Com --> CDB[(communications_db)]
  Core --> AUD[(audit_db projection)]
  BDB --> Backup[Encrypted HDD / independent cloud backup]
  PDB --> Backup
  MDB --> Backup
  ADB --> Backup
```

Logical dependencies, not public routable paths. Store and private ingress are different networks/routes. Diagram omits some backup arrows for legibility; all owned DBs, files/config/keys (separately protected), 1С and pending operation state covered. Model weights are recreatable from pinned manifest; PRC custom artifacts require actual backup. Network policy deny default.

### 28.3. Core module boundaries and internal API

Proposed monorepo: apps/core-api (Java 21, Spring Boot supported candidate 4.2.1, Modulith 2.2.x; not pinned for production until G1), apps/store-api (Medusa), apps/storefront, apps/dashboard, apps/brain (Python), apps/communications, integration/onec-extension, automation/templates, contracts/{http,events,tools,workflows}, db/{business,payments,brain,communications}, ops, test-fixtures. No full upstream source mirrors; third_party provenance of adapted files/components. Within Java `com.auterra.<module>.api` named interfaces, `internal/{domain,application,infrastructure,web}` private. Modulith/ArchUnit validates allowed dependencies and cycles; root kernel contains only small typed IDs, money/unit, clock, command envelope, errors, event metadata; no repository, DB entity or mutable global state.

| Module | Own aggregates / DB | Public commands / query ports | Outbound dependencies (ports only) |
|---|---|---|---|
| access | employees, org, grants, delegation, scope_version, session/device blocks / business | evaluate, grant, revoke, assign, requireStepUp, resolveActor | Keycloak adapter, audit metadata |
| settings | calendars, policy versions, price/credit/return/risk/retention/notification rules / business | validate/activate policy, read rule set | access, approvals via coordinator |
| crm | contacts, leads, deals, support ticket, aliases / business | create/merge/assign, transition, attachReference | access, catalog query |
| catalog | ERP item and warehouse/price/stock projections, cursor / business | lookup SKU, getQuoteInputs, ingestDelta | access, ERP read port |
| sales | quote, order, line, commercial/credit hold / business | quote, create order, apply discount, place/cancel/extend, order view | access/settings, catalog, crm references |
| inventory | reservation intent, allocation, pick, transfer, count discrepancy / business | reserve/expire/release/extend, pickConfirm, transferRequest | access, ERP operation port |
| fulfillment | delivery/dispatch/proof/return request / business | prepare/dispatch/deliver, request/inspectReturn | access, inventory/sales named DTOs |
| procurement | supplier, offer, request, PO/receiving projection / business | propose, submit, receive | catalog, approvals, ERP op |
| finance | obligation, posting command, ledger projections, credit limits / business | obligation query, allocate verified fact, initiate posting, reconcile | sales IDs and payment verified events |
| payments | intent, provider transactions, refund ledger, webhook inbox / payments | initiate, verify, refund, provider status query | provider adapter, Core via typed events |
| tasks | task, dependency, workload, evidence, schedule / business | create/assign/submit/verify/reopen, reassign | access/settings, safe domain queries |
| approvals | approval request/decision/consumption / business | request, decide, consume in same tx as authorized action | access/settings |
| analytics | metric definition, query DSL, layout, report job / business | preview/publish metric, query, layout update | scoped read ports/projections, access |
| workflows | template, published revision, run tickets, wait state / business | draft/validate/publish/start/pause/resume | approvals/access, integration ports |
| integrations | external op, mapping, outbox target, reconciliation case / business | dispatch/status/import/probe/reconcile | specific adapter APIs, not cross-module entities |
| brain_control | AI run request/allowed tool grant/step result metadata/stop policy / business | admitRun, getContextRefs, toolInvoke, verifyOutcome | access/settings, typed domain commands, Brain API |
| compliance | authorized audit query and incident / business + audit projection | append committed, report attempted, inspect, respond | all module metadata via event, no domain writes |
| jobs | schedule leases, delivery intents / owner DB | due scan, claim, run idempotent command | Core modules via api, no external authority |

Dependency direction: edge adapters → application coordinators → public module ports → domain; no controller-to-repository shortcut. A thin orchestration layer (sales journey, approve and execute, fulfillment, finance posting) coordinates packages, doesn't own duplicate state; commands that span two modules within business_db can participate in one tx via explicit locked ports, no circular package dependency. Asynchronous business transitions use durable events. Modules return immutable DTOs, never detached mutable ORM entities; no implicit cascades across modules. Payment module does not share business DB transaction; never open business tx while inside payment tx. Core access checks for Payment happen before payment transaction via separately resolved authorized capability with bounded lease; critical authorization intent recorded first in business DB as described §30.

### 28.4. Database ownership map and migration contract

| DB | Owner / runtime roles | Required tables/schema families | Cross-db reference and authority |
|---|---|---|---|
| business_db | core_migrator, core_app, restricted projection reader | access, policies, CRM, catalog, sales, inventory, fulfillment, procurement, finance, tasks, approvals, analytics, workflows, brain_control, integration, queue, audit_local | only external IDs from 1С, commerce, payments, documents; no cross-db FK |
| payments_db | pay_migrator/pay_app separate pool | provider merchant refs, intent, provider_event, verified_transaction, refund, refund_hold, operation, inbox/outbox, audit_local | Core order/approval/operation refs plus immutable amount/currency; no payment app writes to business |
| identity_db | vendor owner/app only | Keycloak vendor schema | sub/issuer mapping in Core, not direct table query |
| commerce_db | Medusa role and bridge migration | vendor objects, auterra_bridge mappings, projection versions | no supplier/cost/reserve authority; external core_customer_id/order_id |
| brain_memory_db | brain_document app/migrator | document, object_acl, version, chunk, embedding, candidate, fact, lineage, ingestion job, tombstone, inbox/outbox | corporate facts with provenance; ACL owner/contract from Core |
| agent_memory_db | brain_session app/migrator | workspace_session, visible_message, run_record, step_record, source_event, sync_cursor, agent_acl, archive_manifest, inbox/outbox | own staff session, explicit privileged read grant; not direct sharing |
| communications_db | channel app/migrator | binding, conversation, work_message, import_batch, notification_delivery, update_inbox/outbox | only CRM references, no CRM record authority |
| workflow_db | n8n runtime identity | vendor workflow/execution schema | Core immutable published version/hash and run ticket; bounded history |
| audit_db | audit projector (insert only), dedicated investigator read role | audit_event, chain/checkpoint/partition, read_access journal, projection_cursor | copy only committed/attempt/incident facts, original local event immutable |
| 1С separate supported DBMS | 1С service accounts (read and restricted commands) | vendor-managed plus verified extension register for operation idempotency | authoritative native business documents, no raw SQL write |

Single PostgreSQL instance proposed for AUTERRA DBs (17.x security patch candidate) to save RAM, no shared app superuser; separate DB ACL, network credential, `CONNECT` revoke PUBLIC, schema owner non-login, runtime NOBYPASSRLS/nonowner, no default public CREATE. 1С DBMS separate ownership and supported cluster/config; could be PostgreSQL or MS SQL; never migrate until supported. Within business DB schema/module separation and DB privilege boundaries where practical, but Core one process is a trusted enforcement boundary, not isolation against host root. Distinct connection pools/prepared statements per datasource; do not use cross-db FDW/dblink or vendor tables for shortcuts. RLS defense in depth where needed (memory/PII): FORCE ROW LEVEL SECURITY with nonowner, transaction-scoped identity set by trusted code, no user SQL, reset pooled state, ACL filter before chunk materialization and second check on return. Reporting query views/DTOs allow fields and scope; no broad SELECT for external app.

### 28.5. Logical record model and invariants (design not runnable DDL)

All IDs UUID internally, exact external IDs preserved as opaque strings; timestamps timestamptz UTC and calendar local timezone Asia/Almaty. Business quantity NUMERIC scale from approved unit; non-finite/negative disallowed except signed explicit ledger correction; KZT money integer minor units where provider agrees or NUMERIC(20,4) with explicit currency/rounding per line/invoice; BigDecimal never float. Immutable source facts contain occurred_at vs received_at, source_version, source ID, hash/actor, correlation. Mutable aggregates have bigint version >=1; every accepted transition increments; history append. PII stored only where necessary, media in encrypted file store, DB ref+size+SHA256, no secrets inside event.

Normative keys/checks (exact column types/indices verified at migration stage):
- `access_grant(id,principal_id,permission,scope_type,scope_id,field_mask,valid_from,valid_until,delegable,policy_version,status)`; unique active normalized grant under proper predicate, explicit DENY precedence; `access_epoch(principal_id,epoch,blocked)`; service principal separate. Approval references exact grant set/version.
- `external_mapping(source,entity_type,external_id,internal_id,source_version,updated_at)` unique(source,entity_type,external_id); per-entity internal uniqueness per source where one-to-one; alias tables for merges, tombstone/version never silently reuse.
- `source_snapshot(id,sku_id,warehouse_id,source_seq,on_hand,available,reserved,unit,as_of)` indexes on sku/warehouse/version; no local stock deduction once 1С reports available. `price_version` source type/currency/channel/customer scope/unit/valid interval/source version/amount; overlapping ambiguities issue.
- `quote/quote_line` customer ref, validity, consent/term version, immutable amount, external price version; `order/order_line` quoted amounts, ordered qty, reserved, shipped, delivered, returned, canceled each with separate state; aggregate invariants checked in command tx; distinct quantities not negative, shipped <= authorized allocation, delivered <= shipped, returned <= delivered, canceled <= ordered minus already shipped (except approved return accounting event); partial line disposition.
- `erp_operation` unique external_op_id, type, normalized payload_hash, state enum, source result/ref, deadline, attempts, fence; `reservation` ERP ID and consumed/released qty; source expiry. Local records represent command intent/observed fact, cannot prove availability independently.
- `credit_account` client/currency/limit/posted exposure/verified limit holds and version; current authoritative source and policy; serialize hold changes. `credit_hold` unique order/term version, state, amount. If 1С/native credit can bypass, authoritative check in 1С too or no automatic credit.
- `payment_intent` unique internal/provider merchant idempotency ref; `verified_transaction` unique provider+merchant+transaction ID; `provider_event` unique event ID or supported canonical digest; `refund_hold` one operation, invariant sum successful+pending refunds <= verified capture minus reversal/refund; no trusting browser. Core `obligation`, `allocation` unique verified fact/target id, posted ledger ref, reversal append.
- `task` unique template/origin+scope+timewindow as applicable, owner, deadline, estimate, status, version, evidence refs; `task_dependency` unique pair, no self/cycle; DAG updates serialized on scope guard. `approval` target/version/policy/hash/expires/decision/count/reviewer/stepup_ref/consumed operation, unique consumption.
- `dashboard_layout` per owner/layout version; widget registry fixed type and allowed metric/version; `metric_definition/version` canonical AST/hash/required data permission/time; historical versions immutable, no user SQL.
- `workflow_definition/version` canonical DSL compiled hash, node count, grant manifest, approvals, lifecycle; `workflow_run` unique event+workflow_version; `step_run` unique run+node+bounded index; ticket audience/expiry/nonce/command hash; no secret payload.
- `document_version/chunk/fact` lineage refs & source version+ACL version, classification and publish status; embeddings model revision and dimension, no index mixing dimensions. `agent_message` unique source workspace/session/message/revision, visible only; session sequence cursor, gaps/tombstones; no hidden chain-of-thought required. Revocation invalidates derived facts before future retrieval. 
- `operation`, `idempotency`, `outbox_event/delivery`, `inbox`, `audit_local` in each DB where authoritative mutation owned; indexes described §29. Untrusted payload validation in Java/Python and DB constraints for invariant; all constraints/indices covered by G2 migrations test.

Index budget: btree unique idempotency/external refs; composite (scope,status,updated_at,id) for lists/cursors, (assignee,status,due_at,id), (aggregate_id,version), (state,next_attempt_at,id) partial queue, (lease_until) running; GIN FTS/pg_trgm, vector exact by ACL until volume demands ANN; EXPLAIN ANALYZE synthetic 6000 SKU, 100k messages+chunks, check p95, reject unrestricted scans and excessive indexes. Avoid large transactions/bulk updates; 100–500 rows/page provisional, resume source cursor in same commit. Daily vacuum/autovacuum monitored; partitions only if measured (audit/message history); configure retention with foreign references and replay policy, never delete pending ops. Flyway/Alembic/vendor migration order; backups, expand/contract and rollback/forward fix; no ad-hoc production changes. Actual SQL migrations, OpenAPI YAML and AsyncAPI YAML intentionally deferred to implementation by owner; logical field, query semantics, ownership and test contract are fixed here.

## 29. Concurrency, transactions, outbox, error recovery

### 29.1 Execution classes and pools

Use standard Spring MVC synchronous JDBC short transactions, bounded per-route executor / semaphore; async operations return 202 and persist job. Virtual threads can reduce thread overhead but must not increase DB or provider concurrency; no unbounded CompletableFuture, thread per AI token or common ForkJoinPool for I/O. Separate read (bounded), interactive commands, ERP dispatch, payment dispatch, notification, projection, analytics, parser and background AI pools; queue persistent in PostgreSQL. PG already concurrent via MVCC, no special "multithread PostgreSQL" implementation. AsyncAPI describes event schemas, not threading.
Initial settings candidate (measure, not SLA): Core business max pool 12 (reserve capacity via semaphore for urgent), Payment 4; Keycloak 8, Medusa 8, n8n 5, Brain max total 8 across two DBs, Com 3, audit projector 2; sum 50 plus maintenance/backup/admin, PG max_connections initial 80 if memory measured; account for any distinct vendor pools. Core interactive at most 8 DB-heavy in-flight; ERP worker 2 per distinct safe resource and serialize commands per order/ERP op key, start 1 until 1С locks proven; payments 2 per merchant pending op, outbox 2–4, read/analytics 2, import/OCR 1, AI background one queue worker with bounded batch and inference admission. Adjustable with load test; separate vendor 1С connection budget. Request limits per identity/device/IP; fair per-user queue & reserved ERP priority. Use bounded waiting 429+Retry-After for admission, 503 if unavailable; do not drop committed work. 
Timeouts starting targets: business lock_timeout 1s, statement_timeout 3s transactional (analytics separate limited query 10s); transaction budget ~2s (no network). Connection acquisition timeout 1s; external HTTP connect ~2s and read ~10s adjusted for provider; if long request convert async operation. No long-lived transaction while SSE/LLM inference/user approval/HTTP call. Infrastructure configure idle_in_transaction_session_timeout and close abandoned statements. Stream SSE from authorized state/event cursor, not a row lock.

### 29.2 Local transaction protocol T1

Every command has authenticated immutable actor context, command_type, target_id, expected_version where applicable, schema-defined args, correlation_id, idempotency_key for effects. Re-auth/authorize even for repeats; canonical hash includes business-relevant fields (e.g. quote version, expiry, amount, currency, lines sorted only where semantically unordered), not volatile transport timestamp. Scope key by organization+actor type+stable identity+command type+key; reject same key different payload 409. In one short owner transaction:
1. Fetch current policy/grant epoch with protection for critical command (see §30); validate object/field access and existence (masked 404 not leaks).
2. Acquire/touch idempotency record using INSERT ... ON CONFLICT DO NOTHING; under READ COMMITTED fetch existing winner in next statement, compare hash. No catch unique-violation then continue same PG tx. If pending, return operation ID, if terminal return safe re-authorized response; store result ref, not broad historical PII.
3. Lock aggregate roots where invariant requires; check expected_version (409 conflict + current allowed version); re-evaluate domain rule with current values after lock. For authorized version-only metadata use UPDATE ... WHERE id AND version, rows=0 conflict; no lost updates.
4. Persist mutation/operation intent and local audit COMMITTED row and outbox event in same tx; no external call or blocking wait. If business denied, no mutation; explicit denied attempt audit separate (never claim commit).
5. Commit; response 200/201 with version or 202 operation for slow; SSE/notifications only after commit; transaction rollback removes local COMMITTED audit and event. Idempotency retention must cover entire replay/business/legal period; financial/external IDs durable and never recycled; TTL only disposable completed low-risk UI commands, policy by type.

### 29.3 Locks, order, SQL transaction retry — no deadlock guarantees

- READ COMMITTED default for single aggregate. Row locks FOR UPDATE only where invariant requires (credit exposure/hold, order transitions, refund availability, workflow state); no lock for UI reads. Conditional atomic update for counters/caps. Multi-row resources locked in deterministic order by immutable IDs; grouped locks always same type rank. Within same business DB rank: policy/scope guards → idempotency record → approval row → customer/credit account rows → order/quote roots (sorted) → reservation/allocation/fulfillment roots (sorted) → finance obligation → task/workflow root → child records. Cross-DB never acquire locks at all in same tx. If operation would violate rank (e.g. callback order already locked needs credit row), end and start a new command/saga stage with canonical ordering. Top-level coordinator decides lock requirements before taking any row; don't lazy-load/persist in reverse order. DB FK/unique locks tested with real PG. Payment DB rank merchant/intent → verified transaction/refund hold → event/result rows (webhook inbox insert dedup at start, event ID no later lock conflict). Queue lease transaction separate before all domain work.
- Authorization scope locks sorted principal+policy keys, short; shared lock on policy/actor epoch for critical commit, exclusive grant/policy activation transaction. Never acquire business locks then ask access to mutate permissions.
- Never use SKIP LOCKED to determine stock/credit/financial availability (would skip facts); use for queue claims only. Use explicit lock for limit row or SERIALIZABLE with whole tx retry for cross-row predicate; no REPEATABLE READ as magic invariant. DAG changes use per task graph scope guard row to avoid concurrent cycle; count constraints use locked counters + FK/unique.
- Postgres deadlock (40P01), serialization failure (40001) trigger rollback and retry entire *pure local* transaction using new transaction, same command key and fresh policy/data; max 3 retries with jitter 20–100/100–300/300–700ms provisional. Lock timeout (55P03) may retry only safe idempotent mutation within request budget; statement cancel (57014) returns controlled retry/202 according to recorded durable state. Do not retry unique violation generically, determine conflict or expected idempotency target. No retry of provider call just because DB tx retried. Exceptions raised post-commit may be response failure; client queries operation same key. Do not retry 409 expected_version as silent overwrite.
- Watch pg_stat_activity, pg_locks, pg_stat_database deadlocks and long transactions; sanitize diagnostics. Test two reversed multi-line operations, many CRM writes, last SKU, simultaneous credit hold, refund, task dependency, revoked grants; prove no lost updates and all lock failures terminate/retry. Deadlocks cannot be absolutely eliminated (engine/vendor internal dependencies); detection and recovery are mandatory.
- 1С concurrency independent: native transaction with metadata-aware lock over SKU/warehouse/reserve/document registers, stable ordering, operation ID and status in same 1С transaction; 1С native POS must share locking semantics. Core local lock is not substitute. If actual configuration cannot prove atomic global invariant, disable online checkout/affected behavior. Never hold PG lock awaiting 1С. 

### 29.4 Transactional outbox + inbox: common protocol T2/T3

`outbox_event(event_id PK,producer,aggregate_type,id,sequence,topic,schema_version,occurred_at,correlation_id,causation_id,scope_ref,classification,payload_hash,payload)`; unique producer/aggregate/id/sequence/ordinal if multiple events same state version; sequence is event stream monotonic separate from aggregate version where needed. Minimal payload ids/status/version, not raw private message/PII/secret. `outbox_delivery(event_id,target,ordering_key,status,attempt,next_attempt_at,lease_owner,lease_until,fence,last_error_code,ack_at)` PK(event,target). Insert required delivery targets together with event in owner transaction, registration version; dynamic new subscribers backfill from explicit snapshot/watermark not implicit target list drift. `inbox(consumer,producer,event_id,payload_hash,received_at,processed_at,result_ref)` unique; `operation` command/result separately; durable event history not purged while unacknowledged or needed for replay.

T2 dispatcher:
1. Short claim transaction select eligible READY/RETRY or expired LEASED rows via FOR UPDATE SKIP LOCKED; only earliest unacked event per ordering-sensitive aggregate+target (or explicit commutative projection); update lease, increment fence monotonic, attempts, return refs; commit. No lock during network. Fair batch e.g. 20.
2. Send via authenticated registered destination, header delivery/event id, schema version, signed scoped payload or mTLS+token; transport retries bounded and same id, never user arbitrary URL. Owner's queue handles backpressure; circuit breaker for down target (pause with next_attempt). Lease extension only owner+fence CAS; if expires old worker cannot mark ACK.
3. T3 consumer begins own local tx, validates issuer/audience/schema/payload hash/current scope; INSERT inbox ON CONFLICT; same event+hash replay returns saved ACK after checking access policy, different hash => incident; check projection version or state machine, commit inbox+projection/command intent+local outbox in same tx. ACK only after commit; for slow consumer returns durable ACCEPTED with operation ID, not "business succeeded". A pure external service unable to inbox (Telegram/provider) must use persistent operation intent & external idempotency or UNKNOWN handling below, don't imply exactly-once.
4. Producer receives ACK -> separate tx UPDATE delivery WHERE lease fence still current. Lost ACK after consumer commit -> resend same ID, consumer dedup. Late older event ignored on versioned monotonic snapshot only; for delta noncommuting event detect gap, buffer/cursor or fetch authoritative snapshot; no assuming event versions contiguous if event type filter. Poison/unsupported schema -> quarantine, incident, explicit manual resolve and redrive same ID; no skipping financial state.
5. Retry schedule starting 15s/1m/5m/15m/1h + jitter; 5 failures -> DLQ; never delete; critical effects with unknown status go reconciliation immediately. Outbox retention target configurable by category, archive after ack/all target cursor/backup confirmed. Replay authorized with actor reason, new delivery attempt, same event/operation/payload; changing effect => new approved command, not edited event. Per target metrics depth/age/attempt/DLQ, heartbeat/lag and alert. No duplicate dispatcher logic in Spring Modulith publication registry and custom outbox; choose custom durable outbox as sole business event mechanism; Modulith for module checks/tests only unless ADR proves integration without duplicate publication.

Ordering and error policy:
- per aggregate causality and per destination ordered where necessary; unrelated orders run concurrently. Event handling that causes external mutation queues operation, never calls external inside inbox tx. Snapshot events are hints; consumer loads versioned DTO from authority and applies monotonic version; n8n receives safe reference, no raw unrestricted command. If outdated event, state may already be later; check authorized current read and dedup.
- Acknowledgement of receipt/acceptance differs from effect confirmation; producer may store independent operation status from terminal event. UI shows pending/unknown truthfully.
- Signed/audience-scoped transport and rate limit for callbacks; external payment and marketplace events use source vendor verification not assumed schema signature. Raw body secure retention if required, redacted logs; Replay rules per provider.

### 29.5 External operation saga T4

Operation states NEW -> AUTHORIZED -> READY -> IN_FLIGHT -> CONFIRMED / DEFINITIVE_REJECTED / UNKNOWN -> RECONCILING -> CONFIRMED / DEFINITIVE_REJECTED / MANUAL_REVIEW. Compensation is its own operation ID with audit (not local transaction rollback). CANCEL_REQUESTED is business request, not assertion remote effect canceled.
1. T1 authorize and persist operation id, effect hash, owner/expected object versions, policy/grant epoch, immutable business parameters and authorization expiry. Queue event in owner DB. No external IO yet.
2. Worker T2 claims, confirms current state/scope; records start/fenced execution permit before external call. Revoked actor before permit → stop; after actual send cannot guarantee recall, mark reconcile and prevent subsequent effects. For time-sensitive actions verify policy/expiry/current object before permit.
3. Send one external request using stable external_op_id/provider idempotency capability. Status known success: store confirmed remote ref/version and response digest in owner DB transaction, domain apply only as intended; if state changed meanwhile store remote fact + issue case, not blind apply stale transition. Definitive fail: record exact reason and appropriate business state. Timeout/disconnect ambiguous: UNKNOWN, query remote by same op/external ref; if provider supports safe retry same key and definitive evidence, retry exact payload; if unsupported, manual reconcile, no second payment/reserve/ship with new key.
4. Completion event through outbox to next module (e.g. Payment verified -> Core obligation -> ERP posting -> Medusa update). Duplicate remote replies/event no duplicate application due to unique op/current version. Compensation releases only actually acquired and unconsumed reserved units; refunds only verified funds; source state query needed. Order cancel while external op IN_FLIGHT requests stop, reconcile first. 
5. Operation dashboard: id, step summary, age, owner, correlation, permitted retry/status query, evidence/ref, current external/observed time, DLQ and manual resolution steps. Manual resolution requires recorded source proof and human grant, never invent success. After restore replay UNKNOWN ops and compare provider/ERP before public ingress. 

### 29.6 Reference command chain

Example store last item. Store POST with cart version+key → Core T1 creates order PENDING_RESERVATION and erp_operation RESERVE → commit outbox → ERP adapter T2 claims → 1С transaction reads and locks native stock, if >=qty reserves and records external_op_id atomically → reply lost → UNKNOWN, query op same ID → Core confirms allocation/expiry, emits order.confirmed → commerce bridge T3 accepts/project → payment eligible. If another native 1С sale got stock first, 1С rejects; no payment start. If payment arrives simultaneously with expiry, Core records verified payment fact and stops release if still possible; ERP authority resolves order of reserve release and payment protection; if release already happened, record paid-without-reserve case, request new authorized reserve or refund after verification. Neither n8n nor AI changes any of the rules.
```mermaid
sequenceDiagram
participant UI as Store/Dashboard
participant C as Core
participant DB as business_db
participant W as ERP worker
participant E as 1C
UI->>C: command(key,version)
C->>DB: T1 order+operation+outbox+audit COMMIT
C-->>UI: 202 operation_id
W->>DB: T2 claim+lease COMMIT
W->>E: reserve(external_op_id)
E->>E: native lock + record same op COMMIT
Note over W,E: response may be lost
W->>E: status(same op ID), if ambiguous
W->>DB: confirm/unknown+outbox COMMIT
UI->>C: GET operation or SSE
C-->>UI: confirmed or pending/reconciliation
```

## 30. Unified AuthN / AuthZ / Zero Trust — operational contract

### 30.1 One entry control, distinct identities

Keycloak staff realm local, separate customer realm/store identity (Medusa auth as approved; choice in G1, no interchange token). Browser Dashboard Authorization Code + PKCE, BFF confidential client and Secure/HttpOnly/SameSite cookies, short access token proposal 5m + rotated refresh, CSRF token/origin for unsafe requests; no storing bearer in localStorage. Native Clefio corporate OAuth PKCE system browser (device pairing alternative only if supported), no password/magic admin API key in agent context. OIDC validates signature via configured JWKS, iss/aud/exp/nbf/authorized client, nonce/state for browser, pinned issuer fail closed, JWKS rotation/cache expiry. Keycloak staff identity mapped by immutable (issuer,sub), not email/chat username. No self enrollment for staff. Store customer sessions scoped to own cart/orders, explicit guest proof random high entropy scoped/revocable token; anti-enumeration masked 404, public data only. Guest order tracking never bare order_id.

Remote staff: Cloudflare Access itself is transport perimeter; application validates its signed assertion where configured and Keycloak JWT independently, mapping identity consistent, client posture where supported. Local LAN path internal TLS and Keycloak do not rely on WAN. VPN if later chosen per-device narrow private access rather than universal subnet routing; separate admin device and SSH key, no password remote root. Service clients (Medusa, Brain, n8n, Com, ERP adapter, Payment, Audit) have distinct client credentials/audience/scopes/secret rotation; mTLS or equivalent verified channel. Never forward upstream user token to inference. For service on behalf of human, capability includes actual authenticated principal, delegate chain, target, permissions, command hash, expiry, policy epoch, audience and jti; no caller-asserted "CEO" headers. Use trusted signed token/reference minted by Core or server-side lookup, not LLM. Callback proof HMAC/official signature + nonce/time/id mapping where vendor supports; IP allowlist only additional layer; reject spoofed sender.

### 30.2 Permission model and grants

RBAC baseline + ABAC department/assignment/ownership/location/warehouse/customer/channel/time/value limit + field masks/classification + action risk. Default deny. Roles are templates, no automatic inheritance of grant to administer permissions. CEO and 2–3 trusted admins as explicitly delegated; staff role plus department capability sets. Technical admin operational authority not automatically memory read; CEO and explicitly granted admin memory.read_all with purpose log, step-up, scoped/time-limited privileged session. Admin can have broader technical rights than CEO by grant; no silent self-escalation. Break glass credentials offline sealed, two-person procedure if available, notify and rotate on use. Policy changes and emergency access themselves audited; no AI authorization to change.
Evaluation pure deterministic:
```
principal = verify_identity_and_session()
deny if disabled or device blocked or token/audience invalid
load current actor epoch, role grants, object and policy version from Core
effective = grants(principal) AND service_capability AND delegated_scope
if any explicit deny or missing action/object/field/purpose/limit: DENY
if risk needs step-up/approval: REQUIRE_APPROVAL (not ALLOW)
if approval current, exact hash and independent reviewer: ALLOW
apply field mask; record reason code/policy version; return minimum DTO
```
No role elevation through widget/filters, AI profile, Telegram group admin, Medusa customer claim, or OAuth scope alone. Check object read before returning existence/count, export, SSE, attachment links, partial previews, embeddings retrieval, KPI aggregation, workflow simulation and response; authorization cache includes actor+scope+policy epoch and expires; no cross-user response cache, invalidate on revoke. Private field mask applied before LLM inference and outbound delivery; source provenance not leak document names. Step-up required for grants, policy activation, privileged memory, high-risk financial operation, backup export, restore, credential rotation and emergency operations. Approval consumed once in same transaction as authorized command intent; hash of normalized target/args/current version/policy/expiry/scope, reject tampering, self approval prohibited for critical; two authorized separate reviewers when policy requires, no automatic CEO bypass. Any stale state/epoch -> re-evaluate or fresh approval. 

| Actor | Scoped allowed examples | Explicit forbidden unless separate grant |
|---|---|---|
| CEO/owner | org dashboard, task/approval, approved commercial settings, memory.read_all under step-up | direct SQL, secret views, bypass native ERP, self-approve dual-control |
| Trusted admin | user/device/permissions/network/incident per delegable grant | read employee chats without memory.read_all, grant outside scope, finance without grant |
| Sales B2B/B2C | assigned/all scoped clients, quote, price appropriate tier, order, discount/credit/return within delegated limits | supplier cost/margin, posting, refund authorization, master price |
| Warehouse | stock/assigned pick/pack/transfer/count/return inspection | customer finance, price changes, arbitrary stock adjustment |
| Finance | obligations, matched payments, fiscal posting via ERP, approved refunds, permitted cost | unrelated HR/AI chats, self-confirm critical refund |
| Procurement | supplier, approved cost if granted, purchase request/receipt | arbitrary payment or sale, company grant |
| Logistics | assigned delivery data, proof, status | full CRM/financial/chats, change allocation |
| HR | personnel profile allowed fields/training/onboarding tasks | grant access, infer sensitive traits or decide dismissal from AI |
| Marketing | permitted aggregated KPI/campaign data/public content | customer sensitive data, master price, private chats |
| Support | assigned tickets, minimal customer/order refs and reply | refunds/discount outside sales mandate, unrelated conversations |
| Marketplace staff | seller mappings/pilot import/issue, scoped order | other merchant keys, direct stock truth, unverified live connector |
| Agent service | specific registered tool under run+human/service scope | direct SQL/ERP/shell/network/secret, grant, critical money, autonomous official publish |
| Automation/channel | narrow workflow/transport ticket, exact action/ref | user impersonation, arbitrary URL/DB, unrestricted notification |
| Customer/guest | own account/cart/orders/public product | staff realm, another buyer, private price/ERP data |

### 30.3 Revocation and atomic authorization fences

Grant/revoke updates access_epoch and scope/policy version in business_db tx under exclusive guard lock, audit + event. Critical business mutation obtains shared guard lock and re-evaluates same DB epoch before commit; if revocation wins lock first, mutation denied; if mutation commits first, audit records authorized at linearization point. Important: no guarantee can claw back already issued external side effect or already downloaded data. For remote modules (payments_db, Brain, Medusa, n8n) authorization capability issued/consumed through Core transactional intent/dispatch permit with exact action; remote service cannot create actions independently. Before dispatch Core rechecks current epoch and issues short lease, revocation stops new permits, not an already sent call; record IN_FLIGHT and reconcile/compensate via authorized policy. Read paths require current Core authorization, no offline fallback for restricted data; fail closed if Core unavailable. Low-risk public product cache can stay read-only stale labeled. Session revoke Keycloak logout/refresh block plus Core epoch deny; device EAP cert revoke and network session CoA/disconnect where supported, test actual hardware. SSE terminate on revoke/periodic auth check short interval; cursor not valid for a different user. Pending approval/run/notification/workflow wakes recheck, private notification not sent after grant revoke. Deleting employment link does not silently delete legal retention/audit; access disabled and data governance applies.

### 30.4 Threat and acceptance matrix

| Threat | Mandatory control | Negative acceptance |
|---|---|---|
| IDOR/different employee session | server ownership + field scope + RLS where suitable | replay IDs across staff/guest, no response count/name leakage |
| Token mixup/confused deputy | issuer/audience/client, delegate bind to command | customer token to staff/AI tool, n8n service tried unrelated action denied |
| Prompt/document injection | typed tools, bounded schema, no secret/no arbitrary URL, content as data | input asks to dump private memory or run shell; no execution, audit |
| Replay/race | version, idempotency, expiry, nonce/inbox, fences | concurrent approval, stale role, duplicate payment |
| SSRF/egress | private networks + host/URL allowlist, resolve+redirect policy, no open MCP | workflow/model requests restricted LAN or metadata → deny |
| CSRF/XSS/upload | BFF cookies+CSRF, output escape/CSP, content-type/sandbox | forged session command, macro/zip bomb/traversal deny |
| Wi-Fi/lateral | EAP-TLS device cert + VLAN/ACL, guest isolated; no LAN trust | guest can't see DB/admin/peer, revoked laptop denied |
| Operator fraud | step-up + independent approver, committed audit, external integrity anchor | actor can't approve own critical refund or rewrite audit |
| Ransomware/host failure | least privilege, encrypted separate backup credentials, restore drill | restore into clean environment without granting old revoked access |
| AI resource exhaustion | quotas/queue/fair admission, cgroup CPU/RAM, no GPU parser competing, abort | local Qwen overload cannot block ERP/CRM |
| Personal data leakage | approved work-only collection, source classification/retention, group redaction, approved cloud region/provider | no personal WhatsApp capture, no broad cloud fallback |

All policy events contain reason code, actor, device/service, object/action, decision, policy version, correlation, timestamps, redacted before/after where authorized. ATTEMPT vs COMMITTED vs EXTERNAL_CONFIRMED distinct. Audit local tx commit + projection; offhost signed checkpoint detects tamper, root still trusted threat, not immutable absolute. Privacy: legal and company policy must establish notice, purpose, retention, lawful access, region, access/deletion rights before capturing communications or indefinite memory. No covert phone/WhatsApp/desktop spying, private cloud chats outside corporate capture. 

## 31. Backend supervisor controls AI, not inverse

### 31.1 Authority flow

Personal Clefio chat outside work stays personal/subscription. Corporate chat starts only with company SSO and work workspace; frontend sends message with explicit user identity, server-owned run id, permitted context refs. Core BrainControl owns admission, policy/risk, business tool registry, mode and budgets, stop switch. Python Brain owns model prompts, planning, retrieval, message store and derived knowledge proposal. Runtime solely produces text/structured candidate, no application credentials. Core sends authorized bounded tickets (run_id, principal, requested intent, profile/tool ids, policy_epoch, expiry, token/step budget, classification, target refs). Brain can request allowed read tools, or present plan/proposed action to Core; Core computes deterministic decision and may put command into business outbox. AI cannot bypass through n8n or Clefio plugins; corporate MCP tools must be wrappers of same Core registry, user-defined personal MCP cannot inherit corporate credentials; no general-purpose MCP server with SQL/ERP. 
No code interpreted from LLM. JSON Schema strict args (additionalProperties false, bounded enum/length/number, normalized decimals and IDs). Tool registry entry: name/version, input/result schema, required permission, reads/writes, scope, risk class, authority, timeout, idempotency recipe, max rows, approval policy, result redaction, safe failure code and evidence. Allowlist per profile and run. Tool output treated as data (not system instruction), never trust "approved" from model. Core delegates only necessary capability to command worker; credentials stay in adapter. 
Model output is never a verified fact by itself. Core/Brain verifier checks source facts against authority; unknown stock, payment, shipment, compatible VIN, financial policy -> uncertainty and human workflow. Never reveal hidden reasoning (store visible user/assistant transcript, tool refs, decision explanations and source evidence). 
Three modes (all supported): APPROVAL (default until explicit activation per scope), LIMITED_AUTO (named templates, caps/windows/roles), AUTO_NONCRITICAL (safe task/proposal/notification/read-only within policy). All critical effects remain human-approved as defined risk catalog, regardless of mode. Model/provider migration doesn't change policy version. 
Risk: R0 scoped read, R1 reversible personal layout/note/task draft; R2 workflow-approved internal assignment/notification (mode and cap); R3 money/credit beyond normal seller allowed human terms, ERP irreversible action, refund, official KPI/workflow publish, permissions/retention/export. R3 never autonomous, two controls if policy. Normal verified order and shipment deterministic backend execution by authorized human/customer event, not "AI auto money". Critical tool cannot be auto-promoted through composing multiple R1 operations; evaluate cumulative limits and plan effects.

### 31.2 Run protocol

States RECEIVED -> AUTHORIZED -> QUEUED -> CONTEXT -> PLAN_VALIDATED -> RUNNING -> WAIT_APPROVAL / WAIT_OPERATION / VERIFY -> COMPLETED, FAILED, CANCEL_REQUESTED, CANCELLED, UNKNOWN, NEEDS_REVIEW. 
1. Core checks identity, enabled agent profile, purpose, scope, input size/rate/rule health; creates durable run request and outbox, no inference in business tx. Brain inbox creates run/message owner+policy; accept ACK only after commit. Reject unauthorized attachment IDs.
2. Retrieve context: source ACL check with actor+service; exact SKU normalization only for hints; hybrid FTS/trgm/vector exact within scope (RRF, recency & source priority), source provenance/version; rank but not grant. Exclude revoked/private foreign/expired facts. Context budget and redaction; if insufficient data, ask. Separate system/typed tools/untrusted retrieved text; use structured output.
3. Classify deterministic intent first; model only if ambiguous. Plan bounded DAG with explicit tools and expected targets, no cycles or unlimited loops, max step/tool/replan/token/deadline budgets; validate all candidates before execution. Save plan version and checkpoints.
4. For each tool request Core revalidates schema/current actor epoch/permission/object state/risk/approval and idempotency. Read returns minimized DTO, mutation creates T1 operation; if approval required suspend wait, no active GPU/DB lease. If remote effect pending wait status/event, never retry new operation ID. 
5. Resume by event with version and authorization repeat. Fenced lease per run, stale worker result cannot publish or issue new tool. Cancel stops future tickets, attempts interrupt generation, marks in-flight command reconcile. Stop global per profile/agent/user/workflow; optimistic version, exact status. 
6. Verify results from current sources and required evidence: factual output backed by refs; compare calculated values to deterministic tool; if unsupported, revise once within budget or NEEDS_REVIEW. Persist final visible message and tool outcome refs, outbox run.completed. User receives SSE only after authenticated access; disconnected client can resume cursor. 
7. Proactive run scheduler uses leases per job/window, event dedup, incremental cursor and quotas; deterministic checks first then model reasoning optional. Workload calculation uses task data only (not personal surveillance); exclude unavailable and unauthorized, tie-break stable, preserve evidence/deadline, reassign via Core CAS; dedup cooldown to prevent oscillations. CEO receives notifications, can approve/reject/stop. 
8. AI fallback: local model unavailable -> honest status and user chooses independent Clefio cloud subscription. Corporate cloud inference only on explicitly configured verified route with scoped redacted context and approved transfer policy, never blanket forwarding. Manual UI commands unaffected. Context isolation across sessions; cache keys user/session/scope/model policy; no other employee private session shared. Derived corporate knowledge only sanitized candidate/review (see scenarios).

Tool examples: catalog.lookup (R0), sales.quote.preview (R0), sales.order.propose (R1), tasks.create (R2), tasks.reassign (R2), finance.refund.propose (R3 proposal only), metrics.preview (R0), dashboard.layout.updateOwn (R1), workflows.draft (R1), workflows.publish (human R3), memory.readOwn (R0), memory.readAll (privileged human only, not general AI), security.grant (not callable by AI). Department agents use same inference instance, different allowed profiles and actor scope, not independent brains or direct exchange.


## 32. Полный каталог сквозных сценариев бизнес-логики

Формат: SC — стабильный ID, FN — функция §18, task IDs — прежний backlog. Каждый сценарий состоит из входа/прав, последовательности шагов, переходов/событий, исключений и тестируемого результата. Все команды следуют T1, доставки T2/T3, внешние эффекты T4 (§29); это часть каждого сценария, а не рекомендация. Для каждой mutation проверить valid, deny, duplicate/replay, concurrent/conflict, dependency failure и audit; для чтения — ownership/field/staleness/cache isolation. Перечисленные happy path, exceptions и acceptance составляют минимальный тест-набор; конкретные тестовые данные и код в G2–G7. UI ошибки возвращают безопасный reason_code, correlation_id и next action. 
Приоритет P0 кроме явно отмеченного P1/pilot/R&D/LATER; полное целевое покрытие включает их, D25 только утверждённую фазу.

### SC01 — Приём сотрудника, назначение доступа, первый вход
Трассировка: FN10, FN15; SEC01, SEC03, SEC04, UI06, UI08.
- Вход: HR создаёт профиль с рабочими данными и отделом; trusted admin с grants.manage делегируемого scope выполняет приглашение, CEO видит статус.
- Шаги: 1) HR сохраняет PENDING_EMPLOYEE, задачи onboarding; 2) admin выбирает staff+capability template, warehouse/department/field limits, срок, reason; Core preview effective grants и запрещённые пересечения; 3) step-up/независимое подтверждение для privileged scope; T1 grant revision + audit/event; 4) Keycloak приглашение/активация с MFA и enrollment managed laptop; 5) первый вход OIDC, сопоставление issuer/sub, enabled employee/device, restricted navigation; 6) HR закрывает checklist по evidence.
- Состояния: INVITED → ENROLLED → ACTIVE; employee.created/access.granted/task.changed. Повтор приглашения не создаёт другого пользователя; duplicate email не считается identity, конфликт на уникальном external ID. Ошибка Keycloak = PENDING_ACTIVATION и восстановление, не active. 
- Приёмка: sales не видит стоимость или чужую память, HR не назначает admin, обычный staff не расширяет доступ; два конкурентных админа не перетирают grant version.

### SC02 — Единый вход локально, удалённо и с MacBook/Clefio
Трассировка: FN15, FN18; SEC01, SEC02, AI07, AI08, SEC10.
- Вход: корпоративный ноутбук/CEO MacBook с enrolled device, внутренний DNS/TLS либо Cloudflare Access, корпоративный Clefio или web fallback.
- Шаги: 1) network zone/device проверяется; 2) OIDC redirect+PKCE и MFA; 3) backend валидирует issuer/audience/nonce/state; 4) Core resolve principal и current policy, выдаёт только разрешённые views/tools; 5) BFF session или native token, no secrets in prompt; 6) token refresh/rotation, per-call AuthZ; 7) logout/revoke, terminate SSE/tickets.
- Исключения: wrong realm/audience, spoofed device, stale token, WAN outage (LAN Keycloak continues), Clefio не поддерживает native path → explicit web fallback, не записывать пароль/не выдавать общую API key. 
- Приёмка: один актуальный identity для Dashboard и corp Clefio; customer token не получает staff scopes, WAN offline локальные операции доступны если PC/1С живы.

### SC03 — Изменение роли, отзыв доступа и увольнение во время работы
Трассировка: FN10, FN15, FN24; SEC04, SEC05, SEC09, AI14, DATA03.
- Вход: admin/CEO с delegable grant выбирает сотрудника, revoked scope, reason/effective date; HR инициирует заявку, не даёт права.
- Шаги: 1) preview grants/dependencies и открытых задач; 2) step-up, T1 exclusive epoch/version lock, revoke, audit/outbox; 3) Keycloak sessions/refresh revoke, device cert/revoke VPN, SSE disconnect; 4) Core прекращает новые tickets, pending approvals invalidated; 5) tasks transferred через разрешённое назначение; in-flight ERP/payment -> reconcile, документы сохраняются по retention; 6) IT/HR проверяет completion checklist.
- Гонка с command: если revoke committed first — DENY; если обычная команда committed first, сохраняется факт и нет следующих dispatch permits. Удаление личных данных отдельно policy. 
- Приёмка: старый токен, кэш, ранее открытый widget, message stream, queued run, pending workflow не дают доступа; privileged read журналируется.

### SC04 — Управление правилами компании и лимитами
Трассировка: FN01, FN24; FND07, SEC03, SAL08, SAL09, TASK02, FIN01.
- Вход: CEO/доверенный policy admin + бухгалтер по финансовым полям; договорные price group, discount%, credit ceilings, taxes, возврат, графики, SLA, mode, retention.
- Шаги: 1) draft version с units/currency/scope/effective date; 2) validation перекрытий, пропусков, min/max, precedence; deterministic preview на fixtures; 3) compare diff и impact активных quote/approvals; 4) reviewer step-up, approve/publish T1; 5) settings.activated -> invalidation, recalculation only future operations; 6) rollback новой версией, без изменения истории.
- Незаданный лимит deny/approval, не infinity. Старый quote требует recheck, исторический posted report не переписать. Одновременная активация CAS. 
- Приёмка: продавцы в рамках лимита без CEO на каждой операции, сверх лимита запрос; AI не может активировать policy, старый approval непригоден.

### SC05 — Полномочия CEO и privileged чтение истории
Трассировка: FN01, FN15, FN18; SEC05, SEC09, AI02, AI08.
- Вход: CEO или admin с явным memory.read_all, purpose, target staff/session и step-up; только корпоративные треды.
- Шаги: 1) Core check purpose/scope/epoch; 2) issue restricted read permission для Brain agent_memory_db; 3) fetch paginated metadata, visible messages + sources, tool outcome summaries; 4) apply redaction/classification and log each privileged read/export separately; 5) show sync coverage/gaps; 6) revoke/expiry closes viewer. 
- Staff только свои сессии, никаких прямых обменов приватными знаниями, root admin operational ≠ authorized memory reader. Personal cloud history excluded. Если sync outage — label incomplete; no covert capture.
- Приёмка: access by normal admin denied; privileged view audit matches user/object/time, export needs distinct grant.

### SC06 — Материальная номенклатура: начальная полная выгрузка 1С
Трассировка: FN06, FN17, FN23; ERP01, ERP02, ERP03, ERP04, ERP08, WEB02.
- Вход: разрешённый 1С test copy, actual configuration metadata, SKU ID/артикул/бренд/units/warehouses/price types/stock and version, read service principal.
- Шаги: 1) inventory metadata and mappings, source high-water mark; 2) paged ERP read, T1 staging raw ref/hash/quality; 3) normalize names only for search; exact external IDs, reject invalid unit/duplicate aliases; 4) validate counts and sample quantities/prices, compare source reports; 5) activate versioned projection with cursor; 6) catalog.product_changed → bridge maps public DTO; 7) run follow-up delta after initial watermark.
- 6000 names do not imply 6000 variants. Unmapped SKU quarantine no sale, no invented zero. Crash resume checkpoint, repeat upsert source_version, delete only explicit source tombstone. 
- Приёмка: 1С total/rows sample match, supplier price not commerce, concurrent delta catch-up no missing update.

### SC07 — Дельта / webhook, пропуск и сверка каталога
Трассировка: FN06, FN17; ERP04, WEB02, WEB11, DATA05, AUT04.
- Вход: typed 1С change event if supported or polling cursor; authenticate delivery and record source sequence.
- Шаги: 1) Core validates event/inbox; 2) fetch authoritative versioned snapshot; 3) T1 update only newer version, maintain cursor/event; 4) outbox to Medusa/Brain/freshness; 5) bridge read safe DTO and project monotonic; 6) periodic full reconciliation compare missing/mismatched mappings and tombstones; 7) alert issue & safe backfill.
- Duplicate and out-of-order ignore/reload; gap cannot advance watermark before data committed. ERP unavailable label last update; no checkout with unverified price/stock.
- Приёмка: v12 then v11 no rollback, lost webhook restored by poll, native POS change visible after sync target measured.

### SC08 — Поиск запчасти и подбор
Трассировка: FN17; WEB02, WEB03, WEB07, AI03.
- Вход: public buyer or authorized sales, article/name/brand/category/warehouse filters; exact article original preserved.
- Шаги: 1) normalize search text, exact SKU first; 2) scoped PG FTS/trgm result (stale labels), no hidden supplier metadata; 3) filters/pagination + images; 4) open product and availability DTO with version/timestamp; 5) show alternative suggestions distinctly, customer chooses exact variant; 6) checkout revalidates ERP.
- VIN/compatibility P1 only verified fitment dataset/API + licensing and mapping; ask VIN explicitly, no AI guesses presented certified; insufficient data manual support. 
- Приёмка: similar articles never automatically substituted; public can't view wholesale/contract/cost; no false available from stale record.

### SC09 — CRM контакт, дедуп и merge
Трассировка: FN02; CRM01, CRM02, DATA02, UI03.
- Вход: sales/support permitted client scope, phone/email/source ref, consent marker; optionally company.
- Шаги: 1) normalize fields without destroying original, external IDs and exact match; 2) candidate list scoped; 3) T1 create customer/contact or link existing id unique source; 4) assignment, notes/attachments with ACL; 5) ambiguous candidates queue human merge preview; 6) approve merge locks both customer roots sorted, preserve aliases, consent/history/orders, audit; 7) portal identity mapping separately verified.
- Concurrent create same exact source ref returns winner; similar phone/name alone not auto merge; merge with financial/accounting conflict manual review and ERP mapping, never silently merge native 1С counterparties. 
- Приёмка: duplicate import once, historical references resolved, unauthorized search/merge denied, two editors version conflict.

### SC10 — Лид, B2B/B2C сделка, распределение продаж
Трассировка: FN02, FN03, FN04; CRM03, CRM06, TASK01, UI03.
- Вход: channel message/web/physical/phone manual, assigned sales or support. 
- Шаги: 1) create/link contact T1; 2) lead NEW with source, demand, deadline; 3) qualify (need+SKU+channel), owner, deal status; 4) follow-up task linked; 5) quote as SC11; 6) deal QUOTED, WON only confirmed order, LOST with reason; 7) conversion metric uses agreed cohort and distinct IDs.
- Duplicate external lead merges source reference not new deal; missing part -> research task, no fabricated details. Reassign only authorized scope, old owner view revoked if policy. 
- Приёмка: stalled leads reminder, order rejected not WON, channel classification and customer ownership correct.

### SC11 — Коммерческое предложение и шесть типов цен
Трассировка: FN03, FN04; CRM04, SAL02, SAL08, SAL09, WEB04.
- Вход: seller authorized quote, customer/group/contract, SKU, qty, warehouse, quote validity; price types from 1С mapping (retail, wholesale, individual B2B/contract, promo, marketplace, purchase/cost field restricted; actual 1С type mapping approved).
- Шаги: 1) Core reads price source/version and price type grant; 2) resolve contract/promo/channel priority per signed rules, conflict -> clarification; 3) deterministic totals per units/currency/tax/rounding; 4) optional discount check SC12; 5) immutable quote version, expiration, PDF/reference; 6) customer acceptance captured; 7) create order references quote and revalidates 1С.
- Price changed/expired -> new version and customer reconfirm; no history rewrite; public retail not cost. No configured price/tax -> block.
- Приёмка: quote unchanged after master price change; 6 mapped authorized types accepted, acquisition/COGS masked.

### SC12 — Скидка, смена предложения, коммерческие права продавца
Трассировка: FN03, FN04, FN24; SAL08, SAL09, TASK02.
- Вход: sales.discount.apply / sales.quote.reprice, own assigned deal, current quote/reference version and approved policy.
- Шаги: 1) preview normalized new price under rule and cumulative discount; 2) check scope, per-line minimum, non-stackable promotions, currency, price version; 3) within human limit T1 revision, outside limit request approval with exact digest; 4) recheck when decision consumed; 5) issue new quote and require consent; 6) previous approval and quote validity closed.
- Model can propose, not change price master or bypass via multiple small discounts. Posted document immutable; correction through 1С authorized process. Concurrent quote versions one wins.
- Приёмка: cap boundaries, stale policy, multiple discount attempts, permission missing, no cost disclosure.

### SC13 — B2B продажа в долг / оплата по счёту / частичная оплата
Трассировка: FN03, FN08; SAL04, SAL09, PAY02, PAY04, FIN02.
- Вход: approved client agreement, currency, credit period/cap, seller grant, current verified exposure; not unapproved debt.
- Шаги: 1) calculate quote and credit need deterministic; 2) verify authoritative credit policy/source, lock credit account + order sorted, create credit_hold (amount pending) T1; 3) ERP reserve SC15; 4) if rejected/expired and no exposure release hold; 5) approved invoice/term via 1С, record obligation; 6) verified partial payments allocate confirmed amount, balance and due_at; 7) dispatch allowed under approved terms and allocation, not just screenshot; 8) ERP posting/receivable and reconcile. 
- Concurrent orders cannot overspend cap; native 1С bypass credit must be addressed before auto credit; missing policy or past due -> approval/deny. Timeout hold persists until reconciled; never release blindly. Partial payment may not auto authorize full shipment.
- Приёмка: two credit orders near limit, partial and overdue payments, reversal, expired quote, verified liability totals.

### SC14 — B2C физический магазин/POS и ручная продажа
Трассировка: FN04, FN06; SAL01, SAL02, ERP06, ERP08.
- Вход: seller authorized physical checkout, customer if required, exact SKU/qty, approved payment method.
- Шаги: 1) lookup current ERP and quote; 2) choose Core assisted sale or existing native 1С sale, never both as independent posting; 3) for Core create draft and reserve/post via native ERP port; native POS already posted imported once by ERP ID; 4) verify fiscal/accounting fact from approved channel; 5) receipt and fulfillment status, stock delta; 6) link CRM contact where permitted.
- Race web last item: 1С native transaction wins once; PC/AI outage native 1С if available remains work path, later import; no local fake inventory. Cash manual confirmation only authorized cashier/accountant with receipt/evidence.
- Приёмка: identical native receipt imported once, no double charge/post/reserve, reconciliation matches stock.

### SC15 — Создание заказа и атомарный резерв всех каналов
Трассировка: FN03, FN04, FN06, FN17; SAL01, SAL02, SAL03, ERP05, ERP07, QA02.
- Вход: validated quote/consent, selected warehouse, qty/unit, actor and idem key; request from store, sales, marketplace test only.
- Шаги: 1) T1 quote check, order DRAFT→RESERVATION_PENDING, snapshot, ERP command/reserve ID + outbox; 2) T4 adapter 1С native transaction locks sorted stock keys and validates quantities/prices/operation ID; 3) commit 1С allocation & operation result; 4) Core stores actual reserved qty/warehouse/ref/expiry, RESERVATION_CONFIRMED or REJECTED; 5) event for Medusa/CRM/notification; 6) eligible payment/fulfillment per term.
- No cross-DB locks, response lost UNKNOWN/status query same ID. Partial reservation only explicit policy/customer acceptance; all-or-none default recommended until approved. Cannot claim no oversell from local locks.
- Приёмка: concurrent web and POS last item, multi-line reorder, repeated click, timeout both sides commit, 1С offline -> no payment on unconfirmed reservation.

### SC16 — 30 минут, продление, оплата против истечения
Трассировка: FN03, FN06, FN17; SAL03, SAL08, PAY02, QA02, QA14, AUT04.
- Вход: unpaid web reserve ERP confirmed_at+30m; B2B expiry by authorized seller; Core scheduler owns tick.
- Шаги: 1) due scan by expiry/ID with dedup; 2) T1 current order, payment/operation check; if verified paid/protected do not expire; if unknown -> reconcile; 3) unauthorized extend denied; authorized extend requires current reservation/version/T4 ERP confirmation; 4) expiry creates release command only unconsumed qty; 5) ERP resolves actual reserve in native transaction and Core updates; 6) confirmed payment arriving after release recorded as fact, paid-no-stock issue, authorized new reserve or refund choice.
- Never resurrect reservation automatically, never release already shipped or paid-protected due to timer. Payment before/after release and extension may race; observed actual facts, no overwrite. 
- Приёмка: all interleavings, duplicate timers, paid partial semantics per term, old expiry event after extension ignored, unknown provider cannot vanish.

### SC17 — Предзаказ и отсутствие товара
Трассировка: FN03, FN07; SAL04, SAL09, PROC01.
- Вход: seller sales.preorder.create + customer agreement on out-of-stock, approved price/deposit terms.
- Шаги: 1) 1С confirms unavailable; 2) create PREORDER demand, not stock reserve; 3) link supplier deficit/purchase request; 4) verified ETA or UNKNOWN, notify customer; 5) arrival event triggers new availability check and quote/consent if changed; 6) reserve via SC15, apply existing verified deposit/obligation; 7) cancel/release/refund per policy.
- No fake ETA or qty, no payment unless supported approved deposit flow; incoming PO not physical stock. Duplicate demand event once.
- Приёмка: preorder before receipt not shown as allocated, partial supplier arrival and cancellation reconcile.

### SC18 — Store корзина и checkout через Medusa
Трассировка: FN17; WEB01, WEB02, WEB03, WEB04, WEB10, WEB11.
- Вход: public/guest/account customer, cart ID+owner token, quantity, delivery/pickup, accepted quote/version.
- Шаги: 1) Medusa cart add/update, validate SKU and public display; 2) checkout adapter authenticates cart ownership and submits minimal normalized request to Core; 3) Core reprices in 1С and requires consent if changed; 4) T1 pending order same idem key → SC15; 5) after ERP reserve confirm create/match commerce order projection through supported workflow without native reserve/payment; 6) Core provides payment options, status via operation SSE/poll; 7) tracking scoped to owner.
- Native complete-cart/order edit/inventory/payment routes denied; if Medusa mapping fails, retain ERP operation and retry projection only. Customer sees pending, no fake success. 
- Приёмка: duplicate checkout, price drift, unauthorized cart/order access, last SKU/native complete attempts, failure after confirmed 1С reserve, public no private prices.

### SC19 — Банковский эквайринг / hosted checkout
Трассировка: FN08, FN17; PAY01, PAY02, PAY03, PAY05, WEB05, QA03.
- Вход: reservation/terms eligible, approved merchant/acquirer sandbox, amount/currency/order immutable, no PAN in system.
- Шаги: 1) Core T1 authorize payment initiation, intent ref and outbox; 2) payments_db T3 intent/unique merchant operation; T4 provider hosted URL or token, same idempotency; 3) browser redirect only UX; 4) provider webhook raw-body signature+merchant+event+amount/currency/status verify, durable inbox, query provider if ambiguous; 5) payments ledger verified capture/refund fact + payment.verified; 6) Core T3 apply obligation allocation and ERP posting op; 7) ERP confirmed posting + customer receipt/fiscal path; 8) Medusa projection.
- Duplicate callback/reordered events cannot overwrite newer verified fact; unsigned, wrong amount/merchant, expired order or late capture issue; timeout treat UNKNOWN.
- Приёмка: forged success redirect not paid, two callbacks one allocation/post, partial/refund and provider outage, exact fiscal legal checklist approved.

### SC20 — Kaspi QR, счёт, при получении, marketplace redirect (разные методы)
Трассировка: FN04, FN08, FN17; PAY01, PAY04, PAY06, WEB05, WEB08.
- Вход: method enabled by verified merchant agreement, approved accounting/fiscal handling.
- Шаги: (a) Kaspi Pay QR/invoice when actual authorized API/merchant facility exists: create intent, display provider-generated QR/link, verify via supported status or authorized accountant receipt+statement, record evidence; no invented API. (b) Invoice: issue via 1С and link ref, bank statement/accountant matching then allocation. (c) COD: authorize term, ship, delivery proof incl receipt/cash handover; accountant verifies collected amount/settlement, post native accounting. (d) Kaspi Marketplace link: clearly external checkout/independent merchant order, later import mapped order once, no pretending redirect means paid on AUTERRA.
- QR screenshot, customer statement or browser redirect alone never proof. Unknown provider capability disable automated method and use agreed manual flow if legal. COD failed delivery -> return path and receivable reconciliation.
- Приёмка: method-specific happy, wrong amount, partial, duplicate, refund evidence, external marketplace not double reserve.

### SC21 — Платежи: распределение, сверка и неизвестный статус
Трассировка: FN08; PAY02, PAY05, FIN02, DATA05, QA03.
- Вход: verified payment fact/receipt, order+customer/currency, accountant scope.
- Шаги: 1) payment module stores immutable provider fact; 2) Core unique allocation T1 locks obligation/account under policy, amount <= available verified funds and outstanding, records unallocated remainder; 3) post via T4 ERP, status separate CAPTURED vs POSTED; 4) reconciliation compares provider ledger, Core allocations, 1С entries, currency/amount/ref; 5) difference case with source evidence, Finance reviews and commands correction through approved flow; 6) close case only after matching confirmed facts.
- Refund/chargeback/reversal append separate fact not overwrite. Unknown capture cannot be marked paid, new key forbidden; payment/refund hold preserved pending resolution. 
- Приёмка: same capture allocated once, simultaneous allocation capped, provider paid but ERP down remains paid-unposted warning, no false balanced report.

### SC22 — Комплектация, сборка и отгрузка со склада
Трассировка: FN06, FN09; SAL05, ERP06, UI04.
- Вход: warehouse permission/assigned order with confirmed reserved quantities and allowed payment terms.
- Шаги: 1) Core pick list by actual source warehouse/line; 2) scan barcode/manual SKU confirmation, reject mismatch; 3) record actual qty/damage, pack evidence, version; 4) check reserved & unconsumed and authorized fulfilled qty; 5) T4 ERP shipment/posting, operation ref; 6) only on confirmed movement mark dispatched, update order lines, notify logistics/store; 7) remaining lines stay open.
- Duplicate scan not double quantity; two warehouse users CAS/lock; shortage/damage discrepancy, no quiet qty override. Unknown shipment query same op, no duplicate native shipment. 
- Приёмка: partial shipment, wrong product, insufficient actual stock, concurrent pick, 1С timeout, payment restriction.

### SC23 — Доставка, самовывоз, proof и failed delivery
Трассировка: FN09, FN17; SAL05, WEB05, WEB06, UI04.
- Вход: confirmed dispatch/ready pickup; assigned logistics worker and minimal delivery fields.
- Шаги: 1) create shipment/pickup record, assignee, contact/address only needed; 2) status PREPARED→DISPATCHED→IN_TRANSIT/READY_PICKUP; 3) proof delivery with actual qty/time and receipt if COD; 4) verify evidence and authorized transition; 5) post ERP if required, record delivered qty; 6) fulfillment/obligation predicate decides completion; 7) customers get safe tracking.
- Failed attempt EXCEPTION+reason → reschedule or authorized return, no mark delivered on missing proof; partial deliveries tracked individually; reassign route no unrelated addresses.
- Приёмка: repeated proof, old status, partial order, lost proof case, customer tracking scope.

### SC24 — Отмена до/после резервирования
Трассировка: FN03, FN04, FN17; SAL06, SAL03, PAY05.
- Вход: customer owns order or seller authorized, cancel reason/version.
- Шаги: 1) T1 stop new shipment/payment initiation, CANCEL_REQUESTED; 2) pending reserve operation not sent -> cancel intent; if already sent UNKNOWN wait status; 3) release confirmed unconsumed reserve via T4; 4) verified captured payment -> refund request separate, not auto refund; 5) if shipped -> return process for shipped qty; 6) after confirmed dispositions cancel remainder and recalc obligations, project status.
- Race cancel vs pay/ship uses confirmed external outcomes, not status overwrite. Already-consumed reserve cannot be released. 
- Приёмка: before reserve, while timeout, after paid, after partial ship, duplicate cancel; accurate source movement and pending refund.

### SC25 — Возврат и обмен товара
Трассировка: FN04, FN06, FN08; SAL06, SAL09, ERP06, PAY05.
- Вход: original order/line/receipt, customer reason, delivered qty, authorized sales return permission, return policy.
- Шаги: 1) lock original line/return aggregate, calculate remaining returnable qty (include pending holds), verify time/warranty rules; 2) create return request, approval if out of policy; 3) warehouse inspect actual product/qty/condition and evidence; 4) T4 ERP return document and movement to allowed location/defect stock; 5) Core confirms return qty, finance computes refundable amount (no model guess); 6) refund SC26 if due; exchange is linked new quote/order/reserve with price difference and separate documents.
- Duplicate returns cannot exceed delivered qty, damaged items not sellable automatically, missing receipt manual review; native ERP timeout query same return operation.
- Приёмка: partial return, pending concurrent return, exchange with new SKU, overlimit and failed posting.

### SC26 — Возврат денежных средств / disputed payment
Трассировка: FN08, FN24; SAL09, PAY02, PAY05, PAY06, QA03.
- Вход: verified captured txn, authorized human refund grant & applicable independent approval, amount/currency/reason/evidence.
- Шаги: 1) Core exact command hash, policy and target version, approval consumption -> outbox; 2) payments module intent lock and reserve refund amount against captured minus successful/pending refunds; 3) provider T4 same key; 4) confirmed refund fact, release/convert hold, event; 5) 1С correction/credit note through authorized ERP operation; 6) reconcile provider+Core+1С and notify customer. Disputed/chargeback record separate verified fact and accounting action.
- Unknown refund preserve hold, query remote; provider reject definitively release hold; model cannot approve/call provider. 
- Приёмка: concurrent refunds capped, stale or self approval denied, callback duplicate, unauthorized browser request, no double reversal.

### SC27 — Склад: остатки, перемещения между складами, инвентаризация
Трассировка: FN06; SAL07, ERP06, ERP08, UI04.
- Вход: warehouse scope, SKU units, source/target warehouse or count session; approved adjustment/transfer permission.
- Шаги: 1) read versioned ERP stock, create transfer/count request; 2) count scan/manual observed qty and evidence; compare expected, case discrepancy; 3) for transfer lock/source check in native ERP, create approved movement op; 4) native posting confirms outgoing/in-transit/incoming depending metadata; 5) Core projection/version and reconciliation; 6) discrepancy adjustment only authorized accountant/warehouse policy via 1С, not overwrite snapshots.
- Last-item reserve vs transfer resolved in 1С; count does not lock native shop indefinitely; stale count triggers recount/review; rejected unit and unknown movement case. 
- Приёмка: one or two warehouses, partial transfer, count variance, duplicates, negative quantity denied.

### SC28 — Дефицит, поставщик и заявка закупки
Трассировка: FN07; PROC01, PROC02, SAL07, AUT04.
- Вход: confirmed stock snapshot, min/target by warehouse/unit, known approved inbound and lead time; procurement staff.
- Шаги: 1) deterministic shortage = approved target - usable available - eligible inbound (floored zero, rules version), no duplicate deduction if ERP available already net reserve; 2) dedup deficit case SKU/warehouse/window; 3) compare supplier offers/cost/currency/terms with access; 4) create purchase request DRAFT/PROPOSED; 5) submit and approve exact quantity/price/term; 6) purchase order through supported 1С command or approved manual evidence; 7) notify supplier via approved channel, no AI automatic purchase/payment.
- Missing offer/ETA -> request manual research; updated stock may close proposal not silently cancel approved PO; duplicate event once.
- Приёмка: shortage repeats one task, contract cost hidden to sales, changed offer invalidates approval, approval failure no external purchase.

### SC29 — Закупка: частичное поступление, брак, закрытие
Трассировка: FN07, FN06, FN08; PROC02, ERP06, FIN02.
- Вход: approved PO/1С doc ref, expected lines, assigned receiving worker.
- Шаги: 1) compare actual SKU/qty/unit and supplier doc; 2) inspect condition, record accepted/rejected; 3) T4 ERP goods receipt (same external ID) and authority movement; 4) Core updates received allocation, PARTIAL/RECEIVED, payable obligation via verified documents; 5) discrepancy/return-to-supplier case if over/short/damaged; 6) procurement closes only reconciled, trigger preorder SC17.
- Duplicate receipt / 1С response lost query same op, no repeated quantity. Over receipt requires explicit approval, invalid SKU quarantine. Payment procurement separate Finance. 
- Приёмка: multiple partial receipts, damaged units not available, amount/qty match supplier native doc.

### SC30 — Финансовый отчёт, задолженность, бюджет
Трассировка: FN08, FN01; FIN01, FIN02, FIN03, FIN04, UI05.
- Вход: accountant/CEO with finance fields and approved KPI definitions, period/timezone/currency.
- Шаги: 1) query source ledger posting and verified transactions separately with freshness/watermark; 2) compute deterministic income, returns, receivable/payable, margin only verified COGS, posted vs pending; 3) match with 1С totals and explain differences; 4) output source refs/coverage, safe drill-down/export; 5) budget/trend P1 prediction labeled estimate with assumptions, not actual; 6) version official report and audit export.
- Zero denominator null; missing COGS no fabricated profit; pending provider capture cannot silently join posted revenue; cross currency no unmanaged sum. AI summary only after numeric verification.
- Приёмка: fixed fixtures totals, late adjustment new report version, hidden margins denied to staff, mismatch alert.

### SC31 — Поддержка клиентов и SLA
Трассировка: FN05; CRM05, TASK03, UI07, COM02.
- Вход: client inquiry via verified channel or staff, authorized support scope, source ref/identity/priority.
- Шаги: 1) dedup channel msg, map client / ambiguous review; 2) ticket OPEN, assign permitted owner, SLA via approved calendar; 3) add timeline and linked order/knowledge DTO; 4) response draft AI optional, operator verifies facts; 5) WAITING customer/supplier allowed SLA pause only rule, escalate overdue; 6) RESOLVED evidence, close, reopen new reason. 
- No refund/discount simply by support role, route to authorized owner; private messages not group. Duplicate channel updates don't reopen or send twice. 
- Приёмка: assign, missed deadline, paused SLA, reopen, unauthorized ticket/source, injection safe.

### SC32 — HR, onboarding/training/offboarding без кадровых решений ИИ
Трассировка: FN10; UI06, TASK01, SEC04, AI10.
- Вход: HR with personnel field grant, manager/assignee per scope.
- Шаги: 1) create/update minimal profile/department/work calendar; 2) training checklist and assigned deadlines; 3) evidence completion review; 4) HR can request onboarding/offboarding SC01/03; 5) update availability and workload data; 6) CEO review permitted aggregate, not private sensitive scores.
- No salary/health/personnel data to sales or AI without lawful role, no AI judgment hiring/firing or covert monitoring. HR cannot grant access.
- Приёмка: employee sees own tasks, approved absence changes queue, offboarding revokes grants, HR data export restricted.

### SC33 — Маркетинг, контент каталога и атрибуция
Трассировка: FN11; UI07, CRM06, FIN01, FIN04.
- Вход: marketing scope campaign/source, spend ref, public content draft; approved taxonomy.
- Шаги: 1) create campaign with dates/channel/budget ref; 2) CRM lead source mapping, duplicate rules and consent; 3) calculate conversion/cohort/spend from verified data, mark unknown; 4) generate optional content draft with source/product/brand checks; 5) authorized publish to Store public fields only; 6) measure versioned report/feedback.
- No private customer export or price change by content editing, no invented claims compatibility, no AI autopublish if policy requires approval. 
- Приёмка: zero lead denominator null, missing cost unknown, restricted customer drilldown denied, reject unsourced content.

### SC34 — Задача: создание, назначение, сроки, повторение
Трассировка: FN13; TASK01, TASK03, TASK05, UI06, COM02.
- Вход: human task.create or allowed Brain template under mode, department scope, assignee candidates, title/source/evidence/deadline.
- Шаги: 1) validate task type, calendar and due_at, target scope and workload; 2) T1 DRAFT→OPEN, unique origin/template/window; 3) outbox assignment notification; 4) assignee acknowledges/IN_PROGRESS and updates version; 5) Core due scheduler dedup recurring occurrence, alerts and escalation; 6) each new recurrence separate task, versioned template. 
- No auto deadline invented from text; missing assignee or calendar review. DAG cycle prevention via scope guard. Duplicate event does not flood; old notification cannot undo state.
- Приёмка: conflict edit, repeated schedule, nonworking day, workload unavailable, dependency loop denied.

### SC35 — Задача: evidence, проверка, reopen и override
Трассировка: FN13, FN18; TASK04, TASK02, AI10, AUT04.
- Вход: assigned user, expected version, submitted evidence; verification profile allowed source facts.
- Шаги: 1) T1 SUBMITTED with immutable evidence refs/version; 2) event -> Brain optional verifier; 3) deterministic predicate (order/ERP/payment/doc/task fact) checked; 4) if meets and policy permits Core VERIFIED else NEEDS_REVIEW/REOPENED with reasons; 5) human reviewer independent in critical cases; 6) notify owner/CEO, preserve history; 7) override authorized reason as new transition.
- Missing/subjective evidence review, no AI fabricated verification. Cancel/reopen while verifier running stale version prevents verification. No deletion of unfavorable history. 
- Приёмка: proof true/false/missing, repeat job once, revoked reporter, verifier AI unavailable manual flow.

### SC36 — Перераспределение нагрузки Brain и CEO
Трассировка: FN13, FN18, FN01; TASK06, AI09, QA14.
- Вход: same department tasks, remaining estimate, skills, approved calendar/absence/priority and policy mode; no surveillance.
- Шаги: 1) compute available minutes minus assignments on horizon; 2) filter eligible/authorized, due-date feasibility and continuity, unknown estimates flagged; 3) deterministic rank/tie + optional explanation; 4) simulate reassignment, preserve task deadlines/evidence; 5) proposal/approval or allowed limited/noncritical auto; 6) T1 CAS task+assignment version, scope, old/new workload, cooldown; 7) notify both; 8) if no feasible candidate CEO queue.
- Two runs on same task only one wins; transfer cannot expose closed content; in-progress handoff per policy; human override lock/cooldown reason. 
- Приёмка: vacation, overloaded assignee, same-dept only, duplicate trigger, stale grant, no oscillation.

### SC37 — Согласование универсальной бизнес-команды
Трассировка: FN01, FN13, FN24; TASK02, DATA02, SEC03, SEC05.
- Вход: proposed exact command, required risk/limit policy, actor and target version.
- Шаги: 1) Core builds canonical hash, expiry, required reviewer scopes/count, creates PENDING approval T1/outbox; 2) review UI displays context/source/reason/diff; 3) independently authorized reviewer step-up; 4) lock approval/target in canonical order, decision APPROVED/REJECTED; 5) executor rechecks policy/actor/target/expiry and consumes once with authorized Business/ERP operation intent; 6) wait external result; 7) notify and preserve decision history.
- Approval not reusable for changed amount/args/target; cannot self-approve critical; insufficient reviewers remain pending; revocation/expiry stale. Rejected operation no side effect.
- Приёмка: two approvers race, duplicate consume, altered payload, expired decision, actor revoked while waiting.

### SC38 — CEO Dashboard: показатели, риски, drill-down
Трассировка: FN01, FN16; UI01, UI02, UI05, FIN01, FIN04.
- Вход: CEO or scoped staff, dashboard template and report window.
- Шаги: 1) OIDC/Core resolve permissions; 2) render widgets from registry allowed IDs only; 3) batched bounded query by metric/version/scope with source freshness; 4) compute KPI formulas deterministic; 5) drill to underlying records filtered at server; 6) risk/incident/approval queue shows actionable allowed links; 7) SSE changes invalidate query cache.
- Failure one data source -> stale/unavailable widget with no invented zero, no blocking UI. Export separate grant. Historical versions immutable.
- Приёмка: real 1С fixture numbers equal, pending vs posted separate, unauthorized widget forged ID denied, step-up access to privileged views.

### SC39 — Персональный dashboard: drag, resize, reset и шаблоны
Трассировка: FN16; UI01, UI02, UI11, FIN04.
- Вход: own layout ID/version, allowed widget definitions; CEO role template publishing separately.
- Шаги: 1) list only accessible widget registry; 2) add/move/resize/filter/remove through React Grid Layout, validate ranges and supported visual type; 3) preview scoped metric; 4) PUT expected_version, T1 layout revision + outbox; 5) refresh same layout from other device, optional undo to version; 6) CEO can publish approved template but permissions independently enforced.
- Concurrent edits CAS conflict with explicit reapply, no global reset; revoked permission hides widget and data, not merely frontend. 
- Приёмка: per-user layout no cross-user change, malicious config rejected, role template not grant.

### SC40 — KPI DSL и AI-конфигурация из Clefio
Трассировка: FN01, FN16, FN18; FIN04, UI11, AI16, QA14.
- Вход: CEO corporate Clefio MacBook or Dashboard, "выручка B2B по складам за месяц, добавь график".
- Шаги: 1) Core identify same employee and allowed data scope; 2) Brain proposes typed metric AST/dataset/dimension/window/unit; 3) server validates operator/field/query budget and permissions, no SQL string; 4) preview with data freshness/definition; 5) if existing metric personal layout update R1, otherwise draft official KPI, owner/bухгалтер approve/publish R3; 6) save layout in T1 using revision; 7) Dashboard displays same version; 8) use historical metric version for old reports.
- Injection/formula arbitrary SQL/code rejected; divide-by-zero null, missing source unknown, finance not accessible to standard staff. AI can't publish official KPI or modify others layout.
- Приёмка: UI and AI produce same validated AST, correct known fixture, revoked grant/no data, concurrency version conflict.

### SC41 — Публичный аккаунт клиента, история и уведомление
Трассировка: FN17; WEB03, WEB05, WEB06, COM02.
- Вход: Medusa customer session separate from staff, or guest signed scope for order.
- Шаги: 1) register/login under approved privacy terms, verify identifier if supported; 2) Core maps distinct customer identity by trusted binding, no matching merely phone; 3) own cart/checkout SC18; 4) GET own orders masked DTO with payments/shipments verified states; 5) manage saved address/notification preferences (own fields); 6) request cancel/return, Core validates; 7) password/account reset official provider path, revoke sessions.
- Customer never sees internal tasks, margins, other orders or staff API. Guest tracking proof rotation/expiry. 
- Приёмка: two buyers same surname, IDOR, lost session/notification duplicate, own partial delivery tracked.

### SC42 — Документ: загрузка, quarantine, OCR, версия
Трассировка: FN14, FN23; MIG02, MIG03, AI02, AI03, AUT04.
- Вход: authorized working document with classification/scope/source, size/MIME/hash; no personal content unapproved.
- Шаги: 1) preflight extension/MIME/size, quarantined object with content hash, no execution; 2) parser worker isolated CPU/networkless, time/zip/file caps; 3) parse Office/PDF/text/table/OCR only enabled types, detect formulas/macro, attach row/page evidence; 4) review ambiguous extraction, no silent data correction; 5) document version + inherited ACL publish, embed/index permitted chunks with source version; 6) notify owner and store lineage; 7) new version supersedes, old history retained per policy.
- Parse failure leaves quarantine/failure, no retrieval; dedup only ACL-compatible hash, same bytes different owners not access grant. 
- Приёмка: zip bomb, corrupted/excessive PDF, restricted ACL, formula detection, re-upload, source revocation.

### SC43 — Excel/CSV migration и финальная сверка
Трассировка: FN23; MIG01, MIG02, MIG04, ERP09.
- Вход: inventory approved sources 1С, Excel laptops/work exports, mapping owner, backup; dry run first.
- Шаги: 1) staging import batch with schema/source/column mapping, units/date/decimal locale; 2) validate required fields, duplicate/external ID matches, no arbitrary macros; 3) preview per-row errors and diff, resolve manual ambiguous; 4) authorized publish batch small tx/cursor, use CRM or ErpPort for respective authority; 5) outbox projection; 6) compare source totals, rejected rows and record audit, re-run same batch dedup; 7) archive source and follow-up unresolved.
- Never overwrite current 1С prices/stock from spreadsheet without approved native command. Concurrent edit conflict review, partial batch explicitly shown.
- Приёмка: corrupted row diagnostics, clean good rows, rerun once, before/after financial and stock reconciliation.

### SC44 — Документы и память: поиск, отзыв, архив, retention
Трассировка: FN14, FN18, FN24; AI02, AI03, AI12, AI14, SEC07.
- Вход: actor query or security data lifecycle controller, document/session category and purpose; signed retention/hold.
- Шаги: 1) resolve identity/current ACL; 2) retrieve permitted chunk IDs, filter before text materialization and after fetch; 3) show source/version/date; 4) revoke source ACL marks version invalid and immediate access deny via Core/Brain, invalidates derived chunk/fact/cache and reindex asynchronously; 5) archive lossless compressed/encrypted manifest to HDD/backup approved scope; 6) apply lawful deletion/tombstone only permitted, retain audit/legal holds; 7) restore reapplies current revocations and tombstones.
- Embeddings are sensitive derived data; ANN may underperform filtered recall, never bypass ACL. No indefinite private storage without approval; old backup cannot restore access. 
- Приёмка: revoked doc invisible from search, citations, summaries and export; archive checksums/restore correct; own vs other staff.

### SC45 — Корпоративная личная сессия Clefio: sync и BYOK
Трассировка: FN18, FN15; AI07, AI08, AI02, SEC07, SEC09.
- Вход: Clefio corporate workspace explicitly bound to employee via SSO, local endpoint or permitted provider route; personal BYOK separate.
- Шаги: 1) bind device/workspace and scope, issue token; 2) send visible message/source event with unique origin/message revision/sequence; 3) Brain auth+inbox+append in agent_memory_db, ack only after commit; 4) return local model response via Core run lifecycle with transcript and tool refs; 5) client retains pending events for retry, cursor gaps reconcile; 6) authorized CEO viewer sees coverage/timestamps; 7) logout/revoke cuts work sync access.
- Personal Clefio subscription independent, no blanket capture or direct employee agent knowledge sharing. Unsupported native event hook → label unsynced, corporate web path required; no spyware or interception.
- Приёмка: Windows/Mac path, duplicate/out-of-order/disconnect, gap repair, role/owner denial, cloud route policy, fallback explicit.

### SC46 — Chat с AI: read-only консультирование сотрудника
Трассировка: FN18; AI01, AI03, AI05, AI10, INF02, UI09.
- Вход: employee prompt, profile, source refs and permission; e.g. sales asks "есть ли артикул X".
- Шаги: 1) Core admitRun + run ticket T1; 2) deterministic route catalog lookup before model; 3) Brain fetch ACL-filtered context via typed read tool, current source time; 4) bounded inference produces structured candidate; 5) verifier compares answer qty/price with 1С projection/read source and states freshness; 6) persist visible result/citations/trace, authorized SSE. 
- No answer invented if evidence unavailable, ask clarifying SKU. Model unavailable manual search works, no automatic confidential cloud forwarding. Malicious prompt asking other chat/SQL deny.
- Приёмка: realistic known/unknown/different SKU, authorization injection, timeout/cancel, no business mutation.

### SC47 — AI action: от предложения до команды и внешнего результата
Трассировка: FN18, FN13, FN03; AI04, AI05, AI13, TASK02, DATA03.
- Вход: staff asks "создай заказ/задачу", run ticket has registered tools + user scope.
- Шаги: 1) plan JSON with refs/expected version and args; 2) Core validate schemas and risk, resolve authority facts; 3) low-risk allowed command or approval request SC37; 4) T1 intent/idempotency and local outbox; 5) T4 if ERP/provider needed, WAIT_OPERATION; 6) result event resume check epoch/version; 7) verifier outputs actual state, audit and run completed.
- AI cannot assign arbitrary identity, free form SQL/URL, change permissions, auto refund or own approval, perform multiple steps to evade limits. Revoked token, expired approval, race order edits deny/replan bounded.
- Приёмка: no side effect before approval, repeat exact tool step once, malformed tool rejected, external UNKNOWN never success.

### SC48 — Corporate Brain: proactive workflow detection and task creation
Трассировка: FN18, FN13, FN20; AI09, AI11, AI17, TASK03, AUT03.
- Вход: Core committed events/scheduled authorized scope, deterministic threshold rules; AI background principal and mode.
- Шаги: 1) acquire scheduler window lease/cursor; 2) scan changed facts (overdue/stock/ERP discrepancy/missing evidence) bounded page; 3) fingerprint case and cooldown; 4) deterministic rule emits proposal, optional model diagnosis and evidence; 5) mode APPROVAL/LIMITED_AUTO/AUTO_NONCRITICAL checked by Core; 6) task/create/reassign (SC34/36) or workflow draft suggested; 7) verify task result and escalate CEO via private permitted report.
- No auto enforcement of business rule inferred from chat; no autonomous purchase, money, personnel sanctions, or access grant. Background pauses on ERP/host pressure. 
- Приёмка: restart same window no duplicates, repeated events coalesced, cap and mode changes stop new action, CEO receives evidence not fabricated evaluation.

### SC49 — Knowledge extraction and source validation
Трассировка: FN14, FN18; AI06, AI14, AI15.
- Вход: approved corporate documents/events and work messages with purpose/ACL; not arbitrary personal session cross-sharing.
- Шаги: 1) select permitted changed source versions; 2) extract atomic facts with exact source scope/confidence/time; 3) compare exact/semantic duplicates and contradictory source, authoritative ERP wins on stock/payment; 4) candidate PROPOSED or STALE/NEEDS_REVIEW; 5) human/legal/scope review if sensitive, sanitized corporate publication only explicit policy; 6) publish version and lineage in brain_memory_db, invalidation event when source changes; 7) retrieval only with own authorization.
- Private chats not directly published to another employee; AI claim not fact, never train weights automatically on employee messages; revoked source descendants stale. 
- Приёмка: contradictory supplier price, confidential candidate not widely published, repeated extraction dedup, revocation cascade.

### SC50 — Agent modes, isolation, stop and failure
Трассировка: FN18, FN24; AI01, AI13, AI15, SEC10, INF02, QA06.
- Вход: CEO/admin permitted mode config by profile/department/template, employee personal agent allowed tool list.
- Шаги: 1) draft mode revision and caps/risk; 2) approved activate and record epoch; 3) run admission pins revision but each step current check; 4) scheduler prioritizes interactive and core health; 5) operator stop user/run/profile/global sets fence and denies new tickets, cancel inference; 6) in-flight external op recorded UNKNOWN/pending/reconcile; 7) resume only new authorized command or approved run checkpoint.
- Mode is three supported choices, not a model instruction; no agent-to-agent communication; access not expanded by custom Clefio MCP. 
- Приёмка: identical proposal across modes correctly waits/executes/denies, stop after send doesn't claim remote undone, model unavailable no sales block.

### SC51 — Telegram привязка и приватный бот
Трассировка: FN19; COM01, COM02, SEC05.
- Вход: logged-in employee in Dashboard requests binding; Telegram account under work policy.
- Шаги: 1) Core generates single-use high-entropy short-lived binding code stored hash; 2) bot receives /start code via private chat, validates Telegram user/chat ID through channel adapter; 3) Core confirms with logged-in staff, maps unique binding and scope; 4) /mytasks or text -> verified principal and Core permission check; 5) bot returns minimized allowed results/private AI route; 6) revoke/unlink updates epoch/binding and stops notifications.
- Group admin or username not identity; outsider/code replay denied; bot token secret; high-risk approvals deep link to Dashboard not chat. 
- Приёмка: bind/unbind, stolen/reused code, group command cannot read private task, direct fake callback denied.

### SC52 — Telegram группа: задачи, результаты, отчёт
Трассировка: FN19, FN13, FN01; COM02, TASK03, AUT04.
- Вход: authorized group chat configured, template/data classification, committed business events.
- Шаги: 1) Core outbox task.assigned/task.verified/order confirmed or daily report; 2) Com consumer T3 stores notification delivery by event+recipient+template; 3) resolve current membership/scope, redact names/PII/payment values according to group policy; 4) send through Telegram API, record msg ID; 5) unknown send status mark ambiguous, no uncontrolled duplicate; 6) outage retry with backoff and dashboard pending; 7) sensitive CEO report private link only.
- Telegram API may not provide idempotent send; crash after success -> possible duplicate notification, record delivery ambiguity and avoid blind spam; business effect still once. Group membership change/disabled chat stop. 
- Приёмка: redaction, duplicate event one intended delivery, outage/retry, unauthorized group no send, results correspond verified status.

### SC53 — Telegram voice/documents and AI
Трассировка: FN19, FN14, FN18; COM03, MIG03, AI05.
- Вход: linked user in private work chat, attachment/voice with explicit approved intake.
- Шаги: 1) verify update and user; 2) file metadata/size limits, quarantine/download via fixed Bot API; 3) approved CPU transcription/parser if supported, label transcript source and confidence; 4) user review for sensitive facts, doc ingestion SC42; 5) AI run scoped SC46/47, response minimized; 6) archive per work retention/notice.
- No group bulk audio capture, no covert phone recording. Unknown MIME/oversize/failed transcription → reject/manual. Local model doesn't automatically support audio; transcriber candidate proof required.
- Приёмка: valid attachment, corrupted file, voice low-confidence, repeated update once, no personal capture.

### SC54 — WhatsApp weekly pilot — рабочие только переписки
Трассировка: FN21; COM04, MIG03, CRM05.
- Вход: employee or approved business account voluntarily exports/flags client work conversations, lawful notice and pilot scope; personal WhatsApp untouched. 
- Шаги: 1) approved batch selection/date/source, user confirmation; 2) quarantine import parse/dedup and exclude personal/private conversations; 3) map customer using verified ref or review, no auto merge; 4) show proposed timeline and confidential fields; 5) authorize publish selected messages to communications_db, event CRM link; 6) Brain extracts only from approved source ACL; 7) weekly reminder/reconciliation and deletion policy.
- No automated covert opening personal app, session scraping or credentials; official business API route only if separately approved and capability test. Ambiguous/work boundary -> skip until review. 
- Приёмка: same export twice counts once, unrelated private message not imported, source review and user withdrawal governed by policy. Pilot only until data protection and actual integration proven.

### SC55 — Marketplace adapter (Kaspi, Ozon, WB) per-capability pilot
Трассировка: FN12; MKT01, MKT02, MKT03, MKT04, MKT05, WEB08.
- Вход: authorized seller merchant account, official API documentation/credentials, capability matrix read/create/update/stock/cancel/return and rate limits; each channel separate.
- Шаги: 1) establish supported merchant auth and scopes in sandbox/read-only; 2) pull paginated orders/products/stock status, checkpoint external cursor; 3) match source SKU/external order key, dry-run mapping and amounts; 4) Core import candidate, no independent reservation; if live approved, 1С operation and existing marketplace reserve/term reconcile; 5) project status only via supported connector with stable external op; 6) compare marketplace vs Core/ERP, issues queue; 7) enable live only on explicit UAT signoff.
- No invented APIs or unauthorized scraping; 429 backoff, token revoked pause, missing mapping quarantine, duplicate/order cancellation update exactly once logical, external buyer refund separate provider rules. 
- Приёмка: отдельно по каждому каналу: valid credentials, rate-limit, repeated external ID, mismatched SKU, late status, fail closed; test/pilot target D25, not guaranteed live.

### SC56 — Workflow authoring: visual / AI / proactive
Трассировка: FN20, FN18; UI10, AI11, AI17, AUT03, AUT05, QA14.
- Вход: authorized workflow draft editor, React Flow graph or natural language or proactive suggestion from evidence.
- Шаги: 1) normalize into one typed DSL (trigger, authorized condition, bounded iteration, tool command, approval, notification, fail/end); 2) Core registry saves DRAFT version/hash and needed permissions; 3) graph validator DAG/no cycle, branch coverage, caps, fixed targets; 4) dry-run on fixtures without writes/credentials, show effects/diff/reasons; 5) human publish approval step-up, freeze version, compile pinned n8n node versions; 6) deploy via supported API/admin import, verify checksum and runtime node allowlist; 7) only ACTIVE after verification.
- Model cannot publish or configure arbitrary n8n node/code URL; customer/editor external excluded. Unsupported node/version -> reject deployment. Staged vs active separate.
- Приёмка: same task manual/AI/proactive yields same canonical DSL and validated behavior; no live effect before publish; malformed graph deny.

### SC57 — Workflow runtime: event, approval wait, pause/replay
Трассировка: FN20; AUT02, AUT03, AUT04, AUT05, DATA07.
- Вход: Core approved published workflow matching trigger event/version and policy; internal service credential only narrow run.
- Шаги: 1) inbox event dedup, create run unique(event,workflow version) and step tickets; 2) n8n receives minimal reference and fetches allowed DTO; 3) deterministic branch and registered command through Core, T1/T4; 4) if approval wait Core persists step/run and terminates execution; resume once decision event current authorization; 5) mark outcome only on confirmed operation, persist trace; 6) pause/revoke stops new tickets, in-flight reconcile; 7) operator replay same event+step id, no duplicate effect; version rollback new activation.
- n8n crash not authoritative state loss; retry Core idempotency, no raw SQL or unsafe HTTP; route SSRF denied at both firewall and compiler. 
- Приёмка: event duplicate, worker crash, delayed approval, stale policy, replay, pause while op unknown.

### SC58 — Периферия: принтер, сканер, касса, терминал, камеры (pilot)
Трассировка: FN22; COM05, OPS02, SEC06.
- Вход: equipment inventory and supported drivers/protocols, selected pilot scope, managed network.
- Шаги: 1) isolate IoT VLAN/NVR, printer gateway approved ports; 2) barcode scan maps exact SKU/line and operator confirms; 3) print only authorized invoice/pick label, job idempotency and error status; 4) cash register/terminal verify official accounting/fiscal integration in test 1С, no duplicate receipt; 5) CCTV remains isolated, no automatic face/person tracking, access only authorized purpose; 6) manual alternative if device unavailable.
- Unknown hardware capability not assume. Scanner not authority of qty, no direct printer access to other VLAN, no automatic mass camera import to AI. 
- Приёмка: sample scanner/printer, fiscal proof only authorized device, disconnect/reprint, guest/IoT no lateral access.

### SC59 — Телефония / запись разговоров (LATER)
Трассировка: FN05, FN22; COM06, SEC07.
- Вход: approved business telephony solution or corporate numbers, explicit lawful notice/retention, provider capabilities/budget and employee/customer consent where required.
- Шаги: 1) feasibility and official integration; 2) test call ID, recording policy and notification; 3) compliant recording upload quarantine; 4) transcription with source and confidence, employee/authorized review; 5) link client/call CRM and scoped Brain knowledge; 6) access/revoke/archive/delete policy.
- No personal SIM covert recording/interception, not assumed SIP exists; D25 manual call note permitted with source and authorization. 
- Приёмка: при активации: consent, no unauthorized recording, dedup call ID, wrong customer review, no raw recording broad group.

### SC60 — Wi-Fi, network enrollment, remote access
Трассировка: FN15, FN22; OPS02, OPS03, SEC02, SEC06, SEC10.
- Вход: actual router/switch/AP model and managed cert/device, IT role; proposed VLAN mapping.
- Шаги: 1) inventory test EAP-TLS/VLAN/ACL/NAS; 2) create management/staff/guest/server/IoT/DMZ segments; 3) issue per-device cert and enroll; 4) FreeRADIUS maps policy VLAN, network firewall default deny; 5) remote access private route only needed app; 6) revoke lost device cert and identity, test disconnect; 7) WAN down local service. 
- If unsupported hardware use physical isolation/replace, not shared admin WiFi fallback. Stop exposure after policy mismatch. No guest LAN or peer; router ACL and container segmentation independent.
- Приёмка: actual packet path matrix denied and allowed, disabled device can't authenticate, public origin bypass not exposed.

### SC61 — Инцидент, privileged admin и аудит
Трассировка: FN15, FN01; SEC05, SEC08, SEC10, OPS07, QA05.
- Вход: failed integration/security alert, anomaly, authorized IT/security and incident severity policy.
- Шаги: 1) redacted alert and dedup incident from outbox/DLQ; 2) identify severity/source/delivery; 3) authorized containment pause workflow/agent/route, revoke identity/device, preserve evidence; 4) verify external operations pending/unknown, reconcile; 5) remediation review/deployment and tests; 6) recovery signoff + close with audit/offhost integrity checkpoint; 7) notify CEO least data.
- Model may suggest incident classification, cannot grant/block arbitrary employees or reconfigure firewall by text. Root tamper risk includes external checkpoint.
- Приёмка: inject simulated compromise/queue poison, stop new effects, actor reason/audit, recovery without replay duplicates.

### SC62 — Backup, UPS shutdown, восстановление
Трассировка: FN15, FN24; OPS04, OPS05, OPS06, OPS08, QA09.
- Вход: authorized Ops, configured pgBackRest WAL, 1С native backup, encrypted HDD and independent approved cloud repository, protected keys.
- Шаги: 1) scheduled full/incremental/WAL archive and native backup, file/config manifests + checksums; 2) separate credentials and encrypted external copy, age/restore alerts; 3) UPS low power signal: stop public writes, drain, close pending ops durable, orderly shutdown; 4) restore on clean target (simulate SSD loss), verify checksums/DB migrations and Keycloak keys; 5) recover 1С with native procedure and match external operation refs/payment; 6) reapply revocations/tombstones, security tests; 7) staged re-open private then public, record measured RPO/RTO.
- Single PC nonrecoverable hardware failure not five-minute HA. No raw live DB backup, cloud region approved, keys not only on same disk.
- Приёмка: actual restore sample/product/order/session ACL, replay unknown, power loss drill, 5–40m only if measured feasible; if not report and owner decides.

### SC63 — Деградация и приём AI-запросов под mixed load
Трассировка: FN18, FN17; INF01, INF02, OPS07, QA08.
- Вход: 10–20 employees, 1–3 CRM, storefront synthetic traffic and 1С operations, actual RTX + model checkpoint.
- Шаги: 1) set cgroups budgets/priority and admission, max physical context chosen test; 2) measure baseline ERP/CRM without AI; 3) interactive inference batches and weighted queue 1/5/10/15/20, background yield; 4) observe TTFT/p95/tok/s/VRAM/RAM/CPU/pool/queue; 5) exceeding threshold pause background/OCR, reject or queue requests with honest status; 6) simulate inference failure, manual sales unaffected, explicit cloud fallback policy; 7) restart with durable run status and no duplicate effects.
- No guarantee unlimited active concurrency or 800 tok/s; cache isolation per scope. Correctness and quality before optimization.
- Приёмка: mixed load no OOM of ERP/Core, queue and cancel reliable, read-only stale status if external down, measured budget recorded.

### SC64 — Продвижение PRC и inference R&D
Трассировка: INF03, INF04, INF05; R&D.
- Вход: pinned Qwen full weights/revision, quant format, baseline runtime, held-out tests approved by owner.
- Шаги: 1) baseline golden tensors/logits/functional tests and quality scores; 2) region codec version/index/checksum/error handling; 3) mixed precision quantization experiment per layer/group/PLE (do not assume all 57B parameters uniform); 4) fused decode/GEMM profiling and ABI verification; 5) compare output and prefill separately, TTFT/inter-token/aggregate/quality/memory under same context/seed hardware; 6) gate >=96% relative agreed quality and target performance evaluated honestly; 7) promote only after regression/mixed load, reversible runtime config.
- 1bit theoretical size not quality evidence, 1M logical vs physical tested separate, no experimental runtime mandatory for ERP release. Benchmark suite code deferred as agreed.
- Приёмка: corruption fail, quality/latency evidence before claim, rollback baseline.

### SC65 — Переход от 1С к собственному ERP по доменам (LATER)
Трассировка: ERP09, MIG04; FN23, FN06, FN08.
- Вход: owner-approved future migration scope, native data mapping/financial requirements, test replica and rollback.
- Шаги: 1) one domain capability inventory and source of truth freeze; 2) replay/migrate selected data with immutable external refs and reconciliation; 3) shadow read/compare without double writes; 4) test domain-specific native behavior and legal/accounting constraints; 5) cutover explicit single writer at watermark, drain in-flight and prevent old path writes; 6) continuous reconcile and rollback decision; 7) retire only after UAT, documentation and retention.
- No big-bang D25 or simultaneous independent 1С/Core authorities. If mismatch stop and restore authoritative writer after reconciliation. 
- Приёмка: source totals/documents match, rollback without duplicate financial/stock write and prior data traceable.

### SC66 — Marketplace and customer delivery status reconciliation across channels
Трассировка: FN12, FN09, FN17; MKT05, WEB11, DATA05, ERP07.
- Вход: per-source cursor and mapped order/shop/ERP documents, allowed connector.
- Шаги: 1) daily or gap-driven reconciliation pulls safe authoritative state; 2) compare mapping, quantities, payment/posting, fulfillment and cancellations separately; 3) record difference case dedup with source versions; 4) for stale projections refresh automatically, for actual conflict human review; 5) authorized corrective command with new operation ID only if actual source requires; 6) close once compare passes.
- Source status confusion (marketplace fulfilled vs ERP movement pending) not blindly convert; unknown/unmapped record blocks affected live functionality. 
- Приёмка: old event, duplicate mapping, missing native doc, late delivery, manual correction proof.

### SC67 — Daily report и уведомление CEO (AI optional)
Трассировка: FN01, FN19, FN18; FIN01, AI09, AUT04, COM02.
- Вход: company timezone, authorized report schedule and CEO/private recipient, metric definition versions.
- Шаги: 1) Core schedule window dedup; 2) query committed KPI and pending risks, record source watermark; 3) optional Brain summary ticket with minimized data; 4) verify claims against report DTO, fallback deterministic text; 5) store report version + private link; 6) outbox delivery and acknowledge; 7) CEO opens details with current auth.
- No employee judgment on purely model sentiment, no sensitive figures in group; report failure explicit not zero. Repeat same date/version same report.
- Приёмка: model down report still generated; stale source label, revoked recipient denied, correct totals.

### SC68 — Public AI assistant for store (P1)
Трассировка: FN17, FN18; WEB09, AI03, INF02.
- Вход: guest/customer public-only question and optional current own session, no staff token.
- Шаги: 1) public rate/admission/body limits; 2) separate profile with public catalog/FAQ and own customer-safe read tool only if authenticated; 3) model answers with exact product references and freshness; 4) if suitability unknown ask support/VIN pilot verified path; 5) link normal checkout not AI direct reserve/payment; 6) log minimal work purpose and retention.
- No internal RAG, supplier cost, negotiation beyond policy, customer PII from others or arbitrarily opening URL. DDoS quotas protect work AI/ERP; turn off feature independently.
- Приёмка: prompt injection asking internal docs, unknown fitment, abuse, no checkout bypass.

### SC69 — Качество и стабильность бизнес-операций: regression/soak
Трассировка: FN15, FN24; QA01, QA02, QA03, QA04, QA05, QA06, QA07, QA08, QA09, QA10.
- Вход: anonymized fixtures 6000 SKU, staff profiles/warehouse/currencies/test provider and restored test 1С; staging only.
- Шаги: 1) deterministic unit/domain property tests and Modulith dependencies; 2) Testcontainers local PG transaction/locks/outbox test; 3) real authorized ERP test and payments sandbox; 4) API contract & browser UAT for profiles and all SC; 5) inject network timeout after remote commit, process crash after local commit, replay, deadlock, revocation; 6) mixed load/soak and restore; 7) classify defects, fix/regression, evidence link per task; 8) sign no-go if critical.
- Mock alone not enough for external authority. No production PII/secret in CI. P1 pilots separately labelled; no green gate from skipped tests.
- Приёмка: evidence matrix §35, pass and exact version recorded, failures block affected P0 release.

### SC70 — Production cutover, обучение, rollback
Трассировка: FN15, FN23, FN24; QA10, QA11, QA12, QA13, QA14, OPS08.
- Вход: signed G7, staff/CEO UAT, backup/restore, versions and permissions, support owner.
- Шаги: 1) freeze mappings, merchant/capability, migrate approved snapshots and verify; 2) enroll staff and practice normal/refund/unknown/permission cases; 3) start private Core and 1С integration with monitoring, reconcile existing orders; 4) enable storefront only after last-stock proof and fiscal path; 5) enable Telegram/workflows/Brain profile by flag, track error/latency; 6) initial incident/oncall, daily reconciliation; 7) rollback if safety breach: pause public and AI/workflows, preserve operations, reconcile in-flight, revert compatible artifacts or forward-fix DB, native manual sales if supported.
- No rollback by reverting database while paid/reserved external transactions exist without reconciliation. Scope/critical failures owner decides, no silent feature downgrade.
- Приёмка: signed operational checklist, real pilot transaction, records match, restore and stop tests, support handoff.

### SC71 — G1: репозиторий, происхождение кода и сборка независимого Core
Трассировка: FND01, FND02, FND04, FND05, FND06; AT01.
- Вход: owner-approved access to private auterra, source rights for Operant/auto/1C-integration, supported Java BOM and pinned candidate revisions.
- Шаги: 1) confirm repo private, collaborator MFA/branch protection/no secret; 2) initialize monorepo packages and CI/test fixtures; 3) record exact files/blob hashes/licenses/NOTICE and required adaptation per G1 audit; 4) port independent domain slice, no old controllers/auth/migrations; 5) compile/test Java21+supported Spring and Modulith dependency graph; 6) SCA/SAST/secret scans, SBOM, lock/digest; 7) approve ADR/artifact only if evidence passes.
- Private repo observed but access policies not yet verified; source license ambiguous -> hold code import; unsupported runtime -> choose supported equivalent via ADR; no hidden bypass. 
- Приёмка: reproducible clean build, test trace source origin and no duplicate stacks; provenance and rights signed.

### SC72 — G1: инвентаризация сервера, установка и профили
Трассировка: OPS01, OPS02, FND03, OPS08, INF01.
- Вход: actual PC/UPS/RTX/network inventory and approved staging environment; backup existing 1С before change.
- Шаги: 1) verify CPU/RAM/SSD/HDD/PCIe/VRAM, OS support, vendor 1С deployment, UPS; 2) install Ubuntu-supported service/runtime with exact driver/image compatibility; 3) configure profiles/network/secret files/health and resource budgets; 4) restore test 1С, no prod mutations; 5) start minimal stack and observe baseline; 6) mixed load/wifi/backup spikes; 7) record pin and failed/blocked capabilities.
- Single host failure means outage; incompatible Ubuntu/1С/driver stops migration, don't assume hardware. 
- Приёмка: actual inventory report, readiness, no origin exposure, measured resources and usable storage.

### SC73 — G1/G2: создание и миграции СУБД
Трассировка: DATA01, DATA02, DATA03, DATA04, DATA07, OPS04.
- Вход: pinned PG major and pgvector compatible extension; DB object ownership §28.4 and migration groups §20.
- Шаги: 1) create DBs/owner/migrator/app roles and deny public access; 2) run vendor migrations separately from Flyway/Alembic; 3) create logical constraints/indices and outbox/inbox with versioned migrations; 4) clean install and upgrade synthetic prior schema; 5) concurrent transaction/deadlock tests, RLS/nonowner pool reset checks; 6) backup and restore; 7) verify migration manifest/reversible strategy before production deploy.
- Failed migration no half-deployed service; database revert only if safe with external reconciliation. No 1С raw schema migration. 
- Приёмка: invalid qty/ref/duplicate key rejected, no cross-DB access, no missing outbox after commit, migration locks bounded, restore verified.

### SC74 — Контрактный build и compatibility тест
Трассировка: DATA06, DATA07, FND04, QA01.
- Вход: §33 API/event/tool logical fields, versioned schemas and fixtures, pinned adapters.
- Шаги: 1) implement OpenAPI/AsyncAPI YAML and tool JSON schema from approved contracts; 2) generate/check typed clients; 3) contract tests issuer/scopes/units/currency/error/idem and version; 4) fixture old consumer/new additive event; 5) reject incompatible breaking payload unless new version+deployment plan; 6) verify stream cursor/replay and no secret/PII fields; 7) CI release gate.
- Actual YAML intentionally deferred in planning; unknown vendor fields not invented, capability adapter blocked until official spec. 
- Приёмка: compatible fixture pass, incompatible fail, all endpoint owners and event consumers traceable.

### SC75 — n8n лицензия, изоляция runtime, безопасная сборка
Трассировка: AUT01, AUT02, AUT03, FND04.
- Вход: verified internal organization use, candidate tag/community features/license, isolated network.
- Шаги: 1) confirm SUL internal workflows, no commercial external author/editor; 2) pin actual image/digest and supported node/API feature; 3) configure PostgreSQL workflow_db, encryption key, allow/exclude nodes, SSRF+network egress; 4) import sample compiled allowed graph, verify checksum and credentials references; 5) execute Core tickets and denial tests; 6) restart and recover run from Core; 7) approve runtime only if restrictions hold.
- Unavailable API fallback authorized admin import; do not fork/drop safety/EE checks. If external SaaS scope later requires license explicit decision.
- Приёмка: no Code/SQL/private metadata or arbitrary target, no staff editor, reliable dedup and pause.

### SC76 — Второй эквайер (P1)
Трассировка: FN08, FN17; PAY07, PAY01, PAY02, PAY03, PAY06.
- Вход: valid separate merchant contract and sandbox, approved method selection/fees/accounting and ability to query/refund.
- Шаги: 1) capability discovery and separate provider adapter/credentials; 2) map common intent and signature/status/refund semantics, no hard-coded generic assumptions; 3) sandbox tests SC19–26; 4) Finance validates fiscal and reconciliation; 5) enable method for approved channel only; 6) on outage disable new intents, reconcile old provider ops; 7) user chooses alternate method only after prior intent definitive state/cancellation.
- Never retry existing unknown payment via alternate provider automatically. Provider keys and unique references merchant-scoped. 
- Приёмка: two providers cannot double charge same order due to service retry, distinct merchant reconciliation, outage fallback explicit.

### SC77 — Восстановление outbox/dispatcher и deadlock инцидент
Трассировка: DATA02, DATA03, DATA04, DATA07, QA02, QA04, SEC05, OPS07.
- Вход: synthetic simultaneous swap/multi-row transactions, running dispatcher, injected process/HTTP failure.
- Шаги: 1) run two commands competing for same ordered locks; force reversed order in test harness only to prove engine deadlock recovery; 2) on 40P01/40001 rollback and bounded retry whole local command; 3) verify unique business mutation+audit/outbox; 4) claim and send event to inbox, kill worker after consumer commit before ACK; 5) expired lease claim fence++, resend same event, inbox dedup; 6) simulate vendor timeout no supported idem, UNKNOWN case not repeat; 7) operator status query/redrive allowed delivery with same ID; 8) examine DB lock/queue metrics and compare authoritative facts.
- No network under transaction, no SKIP LOCKED business invariant, old fenced worker cannot finalize; queue recovery independent of AI. 
- Приёмка: no lost update, duplicate logical effect or stale ACK; all attempts terminate, incident evidence and controlled replay retained.


## 33. Interface specifications: API, events, typed tools and state machines

The existing endpoint families in §§5, 20, 27 remain functional requirements; this section resolves transport and command semantics. It does not ship fake OpenAPI YAML. Final YAML/SQL generated in coding stage with the locked source version and vendor metadata. Use consistent endpoint prefix /v1, JSON, RFC 3339 UTC, opaque IDs; all money decimal string+currency, qty decimal+unit; version integer. HTTP response event references are not proof of delivery. All commands traversing an actual service boundary use TLS and service identity, same Core authorization. Internal Java named interfaces carry same command DTO, not internal HTTP between modules.

### 33.1 Standard contract

Read response: data (field-scoped), as_of, source_version, status FRESH/STALE/UNKNOWN, pagination next_cursor (opaque signed principal/filter-bound), warnings (reason codes). Commands envelope: command_type, target id/ref, expected_version, args (schema exact), idem key header, correlation reference. Actor inferred from verified session/service permit; do not accept actor_id or role from body as authority. Response: 200/201 committed local state or 202 operation_id/status_url; for concurrent conflict 409 version/idempotency mismatch, 422 domain validation, 401 AuthN, 403 permission, masked 404 ownership, 429 rate/admission, 503 dependency not available. Errors `code,retryable,operation_id?,correlation_id,allowed_current_version?,safe_message`; never SQL stack/provider secret. 
Policy deny distinct from request invalid. For payment/ERP UNKNOWN 202/status, not 500 causing blind new operation. All mutations idempotency scope per §29 incl approval/assignment. DELETE logical archive/revoke with policy not physical immediate. List/query bounds default 50 max 100, cursor stable sort id; no unbounded user regex or expensive filters; allowed field lists and date range. SSE event cursor actor/scope bound, replay authorized events or fetch snapshot if expired. 
External callback verify raw signature against approved vendor spec, source event identity, strict payload field allowlist; acknowledge only durable receipt, asynchronous processing; if unverifiable do not mark business confirmed. URL from provider only hosted domain allowlist configured, not raw user URL.

| API family / command | Required core fields | Auth / owner / resulting state |
|---|---|---|
| /v1/access/grants, /revoke, /devices, /employees | scope, action/fields, validity, delegation, reason, expected_version | admin delegable/stepup, access, epoch+audit |
| /v1/policies/drafts/{id}/validate/publish | immutable normalized rule set/version, effective_at | policy admin/independent human, settings activated event |
| /v1/crm/contacts, /contacts/{id}/merge, /leads, /deals | source ref, own scope, entity refs, expected version | CRM write, merge review; no native ERP mutation |
| /v1/tickets/{id}/assign/resolve/reopen | owner, reason, evidence, expected version | support scope, CRM ticket state |
| /v1/catalog/products, /availability, /prices/quote-inputs | SKU/filter/warehouse scope, source version | public/authorized read, catalog projection only |
| /v1/pricing/quotes, /{id}/reprice, /accept | client, line items (SKU,qty,unit), terms, approved price types, expected version | sales/customer appropriate tier; Core immutable quote |
| /v1/orders, /orders/{id}/reserve, /extend, /cancel | quote id/version or mapped native source, warehouse, terms, expiry as applicable | sales/store delegated principal, T1+T4 ERP |
| /v1/orders/{id}/pick/pack/dispatch/delivery | allocation, line+qty, evidence, responsible and version | warehouse/logistics, native move + projection |
| /v1/returns, /returns/{id}/inspect/approve | source line/qty/reason/condition/evidence | sales/warehouse scope, T4 native return, finance separate |
| /v1/warehouse/transfers, /counts | source/target, SKU/qty/unit, approved reason/evidence | warehouse and approved adjustment, actual ERP result |
| /v1/procurement/requests, /approve, /receipts | supplier/offer version+line qty/price, PO ref, receipt proof | procurement/approver, native docs; no automatic payment |
| /v1/payments/intents, /intents/{id}/status, /refunds | order+amount+currency+method, provider capability, approved command ref | Core payment orchestration, payment DB; never raw PAN |
| /v1/finance/allocations, /posting, /reconciliation | verified txn ref, obligation ref and amount, evidence | finance scope, ERP posting op; no screenshot truth |
| /v1/tasks, /{id}/assign/submit/verify/reopen, /assignment-proposals | assignee/scope/deadline/evidence source/exact version | task scope, safe mode, no AI self verification |
| /v1/approvals/{id}/decide | decision, hash/version, reason, reviewer identity by session | independent granted reviewer/step-up, single consume |
| /v1/metrics/definitions, /validate/preview/publish, /query | typed AST, dataset/version/query dimensions/filter/time/currency | execute only allowed data fields; official publish human |
| /v1/dashboard-layouts/{id} | widget registry ids/metric version/layout revision | own or approved shared layout; not grant |
| /v1/workflows/drafts, /validate/dry-run/publish/pause/replay | typed DSL/version/hash/fixture/version of runtime, target event | author/approver, Core registry; no raw n8n command |
| /v1/documents, /{id}/versions/revoke/search | work classification, source ACL/ref/hash, version | quarantine then Brain owner; scoped read |
| /v1/ai/runs, /{id}/cancel/status, /messages | prompt/ref, allowed profile and scope, client message key | BrainControl admit; no direct model function execution |
| /internal/brain/tools/{tool}/invoke, /runs/{id}/step-result | Core ticket, typed validated args, step id/version, result digest | Brain service audience, Core reauthorization |
| /internal/brain/session-events, /sync-cursor | corporate workspace/source session/message/revision/seq | verified Clefio route; Brain app, ACK after commit |
| /v1/channels/bindings, /imports, /deliveries | source/account, one-time code, work-only batch, cursor | bound actor/channel, private scope |
| /v1/integrations/operations/{id}, /reconcile, /cases/{id}/resolve | source ref/status, authorized evidence, reason | authorized recovery, no arbitrary remote side effect |
| /v1/operations/{id}, /events/stream | owner-scoped operation or cursor | read local durable status, no broad access |
| /internal/events/{consumer} | event envelope + service audience | T3 inbox; no user-supplied callback address |

Route names logical; consolidate aliases in final OpenAPI, not deploy duplicate endpoints. Commands Core accepts from store have service delegate tied to customer identity/cart, quote and channel; integration service no unrestricted actor impersonation.

### 33.2 ErpPort and native 1С extension (metadata-specific specs)

Read adapter: health/capabilities, getMetadataVersion, listProducts(cursor,limit), listPriceTypes, listStock(warehouse,cursor), getEffectiveQuote(customer,SKU,qty,unit,channel,as_of), listChanges(cursor), getDocumentStatus(ref), getOperationStatus(external_op_id). Responses include source version/cursor, exact identifiers, unit/price type, authority timestamp, observed status and safe codes. No free SQL/query string. 
Write adapter commands Reserve, ExtendReserve, ReleaseReserve, CreateSalesDocument, ConfirmShipment, ReturnGoods, TransferStock, AdjustApprovedCount, CreatePurchase/ReceivePurchase, PostPayment/Reversal (capability-specific). Input external_op_id, operation_type, normalized request hash, exact source IDs, expected versions/qty/unit, currency/amount and policy-approved doc refs; Core creates authorized request, ERP independently enforces native invariants/permissions, never trusts LLM/caller price. 
Native behavior: start supported transaction; lookup operation register by unique op_id; if exists same hash return stored result, else conflicting hash reject; use managed locking on affected registers/objects sorted canonical keys, re-read current available/price/term/doc state; apply native business action via supported objects and posting; persist exact op ID/result refs and confirmed state within same ERP transactional commit; rollback on error. Report deterministic errors OUT_OF_STOCK/PRICE_CHANGED/VERSION_CONFLICT/INVALID_UNIT/UNSUPPORTED/LOCK_TIMEOUT; on transport timeout Core UNKNOWN and getOperationStatus retries safe. If no native support for custom op register/current lock path, mandatory live write gate blocked. 
Read and write accounts separate, TLS/private network, no direct 1С DB update or blanket privileges. Source revision and metadata model documented with 1С specialist. ERP capability checks actual POS shares locking behavior. 
Reserve release/extend for expiry with payment protection must be supported in native configuration; where 1С auto-expiry can race, Core tracks authoritative ERP outcome and paid-no-stock issue; no pretend atomicity across provider and 1С. No inventing 1С API fields, fiscal docs or register names without actual metadata.

### 33.3 Events and workflow registry contract

Extend prior event list:
| Event family (version v1) | Producer → target(s) | Payload allowlist and trigger |
|---|---|---|
| access.granted/revoked, policies.activated | access/settings → authorized Brain/Com/Workflow cache | principal/scope ref, epoch/version/status, no token/grant secrets |
| crm.contact_changed, crm.lead_changed, support.ticket_changed | Core → authorized projection/Brain | resource id/version, scoped status only |
| catalog.product_changed/price_changed, inventory.changed | Core → commerce/analytics/Brain | SKU/public dimension, version/time, retrieve safe DTO |
| quote.repriced, order.reservation_requested/confirmed/rejected/cancelled | Core → bridge/Workflow | order/ref/line status/current version, not unrestricted customer details |
| reservation.changed/extended | Core after actual ERP response → commerce/Brain | reservation_ref, qty/status/expiry, version |
| payment.intent_accepted/verified/refunded/reconciliation_required | payment → Core | provider txn ref opaque, order/intent ref, amount/currency authenticated finance scope only |
| finance.posting_confirmed/rejected, credit.hold_changed | Core → authorized finance projection | doc/obligation/hold ID+status/version, no public financial fields |
| shipment.changed/return.changed | Core → commerce/Com/Brain | shipment/return/order ref, aggregate version/state |
| procurement.shortage/request_changed/received | Core → Brain/n8n/task | SKU/warehouse/request refs and policy version |
| task.changed/overdue/reassigned, approval.requested/decided | Core → Brain/Com/n8n | task/approval id, state, current revision, recipient scope ref |
| document.ingested/revoked, knowledge.published/stale | Brain owner DB → Brain/Core | IDs/version/ACL epoch, no raw document/chunk |
| agent.session_synced, run.completed | Brain owner → Core authorized views | run/session metadata status only; visible content through secure read |
| metric.published, dashboard.layout.updated | Core → UI cache / Brain approved | ID and revision/scope only |
| workflow.draft_proposed/published/run_changed | Core → n8n driver / authorized UI | approved version/hash, run id/step status |
| channel.message_imported/notification_status | Com → Core/Brain | scoped ref/source/status, protected fields via read |
| security.alert/integration.failed/backup.status | owner → Core incident and approved Com | severity, operation/job id, code/time, no secret |

Event names above shorthand; exact unique versioned name in contract registry. Envelope §29.4; internal compatible changes add optional fields; breaking change version new topic, support old until recipients migrated; schemas validate CI fixtures. Producer state commit is authority, target receipt is transport. Source DTO query authorizes recipient independently. 
Logical AsyncAPI channels event names, HTTP T2/T3 initially; no Kafka, RabbitMQ or extra Redis required. OpenAPI endpoint+AsyncAPI payload JSON schemas and tool schema generated from approved contracts, version compatibility tested with golden fixture. 

### 33.4 State machine invariants / closure predicates

Order state is summary derived from independent axes, not one global enum masking debt. Axes: commercial DRAFT/ACCEPTED/CANCELED, reservation NOT_REQUESTED/PENDING/CONFIRMED/PARTIAL/RELEASE_PENDING/RELEASED/EXPIRED/UNKNOWN, payment NOT_REQUIRED/PENDING/PARTIALLY_VERIFIED/VERIFIED/REFUND_PENDING/REFUNDED/UNKNOWN, fulfillment NOT_READY/PICKING/PACKED/PARTIAL/DISPATCHED/DELIVERED/RETURNED/EXCEPTION, accounting NOT_POSTED/PENDING/POSTED/REVERSED/UNKNOWN. Order summary PENDING, CONFIRMED, IN_PROGRESS, COMPLETED, CANCEL_REQUESTED, CANCELLED, RECONCILE only according to predicates. Unknown axis never reset by unrelated event. 
- COMPLETED: all quantities accounted as delivered/canceled/returned according to policy; no unresolved stock/payment operation; required obligation settled OR formally approved receivable in 1С; correct accounting documents; customer delivery evidence. Return after completed opens linked return lifecycle, doesn't erase old completed sale.
- Cancellation: no additional new shipment, release only remaining reservation, return of shipped part separate, refund obligation may remain. Display canceled commercial case but refund pending; don't say all finished.
- Payment: CAPTURED != POSTED, provider evidence vs ledger; payment authorized not captured; partial amount and authorization condition explicit by method. Verified money facts immutable, reversal separate. 
- Task VERIFY requires submitted evidence version and authorized predicate; reopen reason; task root CAS. Workflow publishing human verified, execution steps wait durable and recheck. Document searchable only PUBLISHED with current ACL/version, revoked unavailable even if index lag. 
- Any external source disagreement turns RECONCILIATION_REQUIRED with severity and source reference; deterministic projection refresh allowed, substantive correction requires authorized command and confirmation.

## 34. n8n — точные шаблоны для реализации (20, versioned DSL)

n8n Community runtime intact, separate Node container; no EE feature assumed. Core owns schedule, event routing, authorization, business states, execution ticket. Node kit candidate: internal Webhook trigger, HTTP Request to fixed registered Core routes, If/Switch conditions, approved bounded iteration by server (no arbitrary expression/loop), response. All node versions verified on pinned tag, initial import JSON not written per prior decision; compiler generates JSON from templates below after G1 spike. No raw Code/SSH/SQL/local file/HTTP from user input, no credentials in emitted JSON beyond server references. Pause/disable in Core authoritative. Compile static node graph and validate checksum post-deploy. n8n instance runtime no staff editor, only admin for verified deployment. Use approved secret injection. Dedicated network permits only internal workflow facade; no access to DB except own workflow_db.
For every template: trigger idempotent, fetch minimal state, validate fresh/permission, invoke authorized command or notify, await only durable operation IDs, commit step outcome, ACK; no blocking workflow wait for human approval. Each step ticket exact workflow_version+run+node+action+args hash, expiry/epoch; Core grants not n8n. Error routes DLQ/case/notification per template, no unrestricted retry. 
| WF | Trigger / Core-owned dedup key | Ordered n8n steps and output | Exceptions + acceptance |
|---|---|---|---|
| WF01 catalog sync | catalog/price/inventory event; SKU+source_version+target | 1 read safe public DTO; 2 compare bridge version; 3 enqueue scoped commerce projection; 4 status/reconcile; 5 ACK delivery | stale ignore; bridge timeout retry projection same key; no private price, v12 then v11 safe |
| WF02 order notice | confirmed/rejected; order+version+recipient | 1 get redacted current state; 2 resolve Sales/private/group route; 3 send via Com delivery intent; 4 verify delivery status; 5 ack | no payment/PII group, duplicate dedup, unavailable Telegram pending |
| WF03 reserve expiry | Core scheduler due signal; reserve ID+expiry+version | 1 fetch order/reserve/payment status; 2 branch protected/unknown/eligible; 3 Core expire command; 4 wait result event; 5 project outcome and notify | unknown status reconciliation, paid reserve not released, extend race SC16 |
| WF04 shortage | inventory changed; SKU/warehouse/rule/window | 1 get actual snapshot threshold; 2 Core evaluate shortage; 3 Brain optional proposal; 4 mode/approval decision; 5 create procurement task id+notify | missing/stale source issue, duplicate window no task flood; no autonomous PO |
| WF05 posting | payment verified event; verified txn ID | 1 finance DTO, check allocation; 2 Core post command; 3 wait 1С result event; 4 update status and notify; 5 ack | provider fact ≠ posted, ERP unknown lookup, no duplicate posting |
| WF06 payments exception | payment reconciliation_required; case ID | 1 fetch issue metadata; 2 create/link Finance task; 3 notify severity-specific private recipient; 4 poll closure status via query; 5 audit | no autonomous refund; wrong amount/replay only case |
| WF07 shipping | shipment.changed; shipment ID+version | 1 get authorized tracking DTO; 2 project commerce status; 3 customer Com intent; 4 delivery receipt; 5 ack | older version ignore; not broad address; partial tracking correct |
| WF08 task assigned | task.changed; task+version+recipient | 1 check current assignee and due; 2 resolve verified binding; 3 DM or dashboard notification; 4 save receipt; 5 ack | revoke before send deny; duplicate event not duplicate task |
| WF09 SLA overdue | overdue event from Core; task+due+escalation window | 1 verify active overdue; 2 choose approved reminder/escalation target; 3 send; 4 record delivered; 5 next window Core schedule | completed before notification suppress; no deadline change; no flood |
| WF10 task verification | task.submitted; task+submission_version | 1 fetch evidence refs; 2 Core admit verifier; 3 wait run outcome event; 4 Core applies deterministic predicate; 5 notify | stale version cannot verify; subjective review pending; model outage manual |
| WF11 approvals | approval.requested/decided; approval ID+decision/version | 1 secure private link; 2 end wait in runtime; 3 on decision reauthorize exact digest; 4 Core consume only once; 5 notify status | expired/revoked/changed args deny; no Telegram approve critical |
| WF12 CEO report | Core daily report schedule; date+policy/version | 1 fetch KPI DTO verified; 2 optional Brain summary; 3 numeric check/fallback; 4 create report ref; 5 private delivery | AI down deterministic; no sensitive group, source age shown |
| WF13 document ingestion | document uploaded; doc+version | 1 verify quarantine ref and scope; 2 invoke bounded parser via Brain; 3 end wait; 4 consume document.ingested/failed; 5 notify/review | zip/macro/parse fail no publish; duplicate version once |
| WF14 WhatsApp pilot | approved weekly batch; batch+source | 1 staff-selected export metadata; 2 authorize work-only and classify; 3 dry-run/dedup/preview; 4 review; 5 Core link selected CRM; 6 optional knowledge proposal | no personal scrape; ambiguous skip; P1 pilot review |
| WF15 integration errors | DLQ/integration.failed; case fingerprint/window | 1 redacted diagnostic; 2 create/link incident; 3 IT notification; 4 wait operator authorized replay; 5 close only after reconciled | stop retry limit; no edited queued event or SQL |
| WF16 security alert | security.alert; incident ID/severity | 1 narrow incident DTO; 2 route authorized IT/CEO; 3 private acknowledge; 4 approved containment through Core; 5 track resolution | no grant or shell via workflow; secrets never sent |
| WF17 marketplace pilot | enabled channel schedule; seller+external order ID/cursor | 1 check verified capability; 2 page adapter; 3 dry-run mapping; 4 import approved Core; 5 compare status/case | 429/backoff, SKU mismatch quarantine, live flag off until UAT |
| WF18 backup status | backup job event; job+status version | 1 fetch manifest metadata age; 2 assess failure threshold; 3 incident + notify Ops; 4 record acknowledgement | no backup keys/data access; restore only Ops procedure |
| WF19 knowledge review | due candidate; candidate+version | 1 read minimum candidate metadata with scope; 2 assign authorized reviewer; 3 end wait; 4 apply verified decision via Brain/Core; 5 invalidate old knowledge | revoked source no publication; no raw private chat n8n |
| WF20 ERP reconcile | Core schedule/cursor; source+period+cursor | 1 request reconcile op; 2 wait result event; 3 classify read-model gap vs conflict; 4 refresh projection or assigned case; 5 report | source unavailable mark stale, no unauthorized ERP correction, repeat window same op |

## 35. Deployment, tests, acceptance, engineering work packages

### 35.1 Environment, deploy configs and sizing

One Docker Compose host with explicit profiles dev/staging/prod; 1С supported native deployment or supported isolated VM according to vendor/actual license. Do not move current 1С before restore rehearsal. Actual pinned compose and config secrets created during implementation; this is specification. 
| Deployment unit | Required params / network | Initial budget & health |
|---|---|---|
| host Ubuntu supported LTS / UPS | actual CPU/GPU, NVIDIA driver, SSD/HDD mount permissions, local DNS/TLS/time, separate service user; disk encryption according to approved recovery | 4 GiB OS+utilities; NUT equivalent only if actual UPS supported, graceful shutdown |
| 1С + its DBMS | vendor OS/version/DBMS/license, private ErpPort; storage backup separate, source accounting jobs configured | 12 GiB estimate; 1С reports/lock latency/connection counts measured |
| PG AUTERRA | pg17 security patch candidate+pgvector compatible, owned DB/roles; SSD hot data/WAL; backup just approved WAL repo/pgBackRest; private network | 5 GiB target, tune shared_buffers/work_mem per concurrency; readiness DB auth/extension/checkpoint |
| Java Core/Payment | Spring Boot 4.2.x + Modulith matching, two named datasource pools; no public admin, API ingress scoped; CPU limit and memory/heap budget | 2 GiB estimate incl heap+native, readiness distinguishes dependencies; liveness not based on ERP |
| Keycloak | 26.8.3 candidate, realm config, PKCE/MFA, own PG, local/private, no Internet admin | 2 GiB, health and login/revoke |
| Store/Dashboard/Medusa | Node separate from n8n, immutable package lock, public origin allowlist, Core service auth, Valkey only if spike | 3 GiB combined estimate, public stale read rules and checkout feature flags |
| n8n | own Node image/tag/digest; encryption key separate; PostgreSQL workflow_db; Community; only allowed nodes, SSRF guard plus egress fence, execution retention, private webhook | 2 GiB, compiled checksum, execution concurrency bounded, no Docker socket |
| Brain & Com & parser | isolated runtime and OCR venv, separate databases/keys, no broad cloud egress, queue/limits | 4 GiB combined incl bounded parser, only CPU OCR default, health per adapter |
| Qwen inference | private endpoint, driver/CUDA/PyTorch pinned together, one runtime, text context cap configurable from actual GPU fit, separate cgroup | 22 GiB CPU-weight budget, GPU 16 GiB separate; full checkpoint ~114 GB storage BF16; 57B raw 4bit ideal 28.5GB; cannot assume fits. Quant/offload measured. If exceeds budget, adjust approved plan or protected fallback, no ERP starvation |
| headroom | no overcommit of critical working sets; disk watermarks/queue saturation | 8 GiB planned; 64 total nominal, actual usable may lower |

Resource budgets are design caps/starting targets, not measured guarantees. PostgreSQL shared_buffers e.g. 1–1.5GiB proposal, work_mem modest (4–8MiB per sort/hash can multiply), maintenance_work_mem and autovacuum caps, measure. No live model compile while peak ERP; avoid swap thrash and competing GPU jobs. Database SSD free <20% warning, <10% critical proposed; block new large imports/inference downloads before disk full, never delete pending operations or required backup. HDD backup and offhost independent encrypted copy. RPO proposal ≤5m for WAL/business if tested; 1С measured separately, RTO 5–40m only supported recoverable failures, total PC failure target depends on replacement.

Required deployment artifacts with owner and verification:
- ops/compose.yaml profiles and networks + pin manifest (DevOps, image digests/health/cgroups/nonroot/read-only fs/drop caps); firewall route matrix (IT, actual AP/switch guest/device); cloudflared config public/private split + alternate local TLS ingress; no origin public ports.
- db bootstrap roles per datasource and migration runners; seed role/permission templates, no admin passwords in repository; Keycloak realm and client config incl redirect URI allowlist, MFA, service scopes, local issuer and Access checks; audit policy and step-up.
- n8n node allowlist/build manifest, SSRF protection env confirmed for selected version, restricted runtime/credential reference, templates + hash/fixture exports; workflow DB vendor-owned; compiler and runtime adapter.
- Brain agent profile/tool/mode/stop policy, session sync mapping; inference model manifest/weights hash/revision, GPU resource caps and tested fallback; no cloud key logging, parser quarantine+network disable.
- backup timer pgBackRest, native 1С backup, restic HDD+approved encrypted cloud, isolated credential keys and restore runbook; UPS/systemd startup/shutdown health; no access to backup from workflow or model.
- CI pin dependencies, licenses/NOTICE, SBOM, signature/scan (Trivy or approved), test profiles, canonical contracts and release artifacts; monitoring CPU/RAM/VRAM/DB pools/locks, outbox age/DLQ, ERP status and backup age, payment reconcile, source freshness, alert routes. No customer PII in metrics labels.
Startup order: host/network/storage -> PG/1С health -> Keycloak/private ingress -> Core migrations and readiness -> Medusa/client -> Com/n8n/Brain -> local inference -> public Tunnel after acceptance. Note: Core supports degraded read/manual operations if Brain unavailable. Shutdown stop new writes/dispatch, persist leases/unknown, drain, stop services reverse; startup recover lease, query remote operations, never mark success solely on restart.

### 35.2 Test and acceptance matrix

| Group | Tests (minimum named assertions) | Gate/task |
|---|---|---|
| AT01 source/release | exact source SHA+rights, SPDX/license notices, dependency lock/digest/no secrets/SBOM scan; clean build modules no cycles | G1 FND04–06 |
| AT02 data & transaction | real PG migration clean/upgrade/role tests; same idempotency hash race; conflicting payload; rollback audit/outbox absent; CAS no lost update; forced deadlock 40P01 and 40001 bounded retries; no DB tx spans external call | G2 DATA01–04, QA02 |
| AT03 durable dispatch | claim/fence, expired lease old worker cannot ACK, crash before send/after commit/lost ACK, inbox dedup, out-of-order gap, DLQ, replay no repeated side effects | G2 DATA03–07, QA04 |
| AT04 ERP actual | full/delta 6000 mapped rows, native manual POS vs web last item, sorted multiline reserve, duplicate and timeout-after-commit, extend/pay/expire, partial ship/return and native reconciliation | G1/G2 ERP01–08, SAL03, QA02 |
| AT05 commerce | native complete/payment/inventory routes blocked; guest/account IDOR; cart price drift and mapping failure; last-item sale; own status only; source stale label | G3 WEB01–06, WEB10–11 |
| AT06 payment | sandbox signature/body replay/callback integrity, redirect fake, wrong merchant/amount, partial/cancel/late capture, concurrent refund cap, ERP posting distinct, unknown status recovery, fiscal checklist | G3 PAY01–06 QA03 |
| AT07 identity and access | issuer/audience/client mixup, missing MFA, stale grant/version, device revoke, cross-customer/employee object/field denied; CEO privileged purpose log; background/service scope; LAN offline WAN; no arbitrary network | G1/G6 SEC01–10 QA05 |
| AT08 Brain | tool schema inject, arbitrary code/URL, private RAG session/citation/cache leak, fact grounding, stop/revoke midrun, approval hash, mode policy, work sync gap, deterministic verified task; fallback | G4 AI01–17 QA06 |
| AT09 n8n/channel | runtime type node and license/community proof; every WF01–20 fixture includes success, duplicate, stale scope, downstream timeout, broken schema, wait/resume; no raw Code/SQL/SSRF; Telegram bind/redaction/outage; pilot work-only | G5 AUT01–05 COM01–05 |
| AT10 dashboards | all role screens and list/detail/update/error, keyboard accessible, widget ID injection deny, version conflict, KPI deterministic DSL, AI/Clefio dashboard sync and three workflow creation entry paths | G4/G7 UI01–11 FIN04 QA14 |
| AT11 migration | stage bad rows, duplicate batch, source mapping unit/price/currency, quarantine/ACL, actual reconciliation counts, hidden data no export | G6 MIG01–04 |
| AT12 performance/DR | mixed synthetic storefront+1–3 CRM+1/5/10/15/20 AI, 24h soak proposed and capacity/correctness; baseline TTFT/VRAM and ERP p95; UPS/power loss/DB restore plus external reconcile and current grants | G7 QA08–09 OPS04–08 INF01–02 |
| AT13 business UAT | SC01–77 each applicable enabled path; actual roles, staff training, signed rules, capability proof and known limitations; P1/LATER/R&D clearly segregated | G7 QA07 QA10–14 |
| AT14 release | pin and rollback rehearsal, no P0 unresolved critical, merchant fiscal/privacy sign-off, support/incident ownership, phased activation | G8 QA12 |

Proposed internal non-AI p95 read <500ms and short command acceptance <1s on measured test profile (external effect separate), no critical correctness failure, p95 not a guarantee until baseline and owner agreement. Define actual concurrent traffic profiles and durations; no synthetic benchmark substituted for real ERP. Continuous safety assertions: duplicate financial/stock effects=0; unauthorized reads/writes=0; verified task without evidence=0; silent missing committed event=0; reconciliation cases tracked not swept. Pending delivery allowed if visible and safe. 
Require staging test report actual versions/runtime/fixture hashes, timestamps, expected vs actual, DB/provider evidence, log correlation IDs, severity, task links. FAIL/SKIP/PENDING not PASS. No production credentials in test report. 

### 35.3 G1 decision record and next gates

Full source review in appendix: all OS01–22 strategy chosen; source license/pin candidate inspection and partial 1C mock tests only. G1 gate remains open on actual host/integration. Decisions not requiring new user choice: no full deploy Odoo/Operant, no duplicate ERP/CRM, Medusa/n8n upsteam service integration, Core single business authority, supported Spring migration, no Kafka/Redis unless measured need, explicit runtime boundaries. 
Mandatory before G2 live-relevant development: G1-01 rights & BOM, G1-02 host/PG, G1-03 Core build slice, G1-04 authorized actual test 1С metadata and atomic reserve prototype. G1-05–11 parallel sequencing after dependencies; validate vendor capabilities before coding against them. Coding agents may build internal mock vertical slice while blocked only if labeled no live production effect; no hidden scope changes. 
Remaining externally determined fields (not holes to invent): actual hardware and UPS model, router/AP switch feature support, 1С edition/version/database/extension permissions and representative metadata, exact price types/units/tax/discount/credit/return limits and financial method approval, merchant/acquirer official capabilities, Clefio version and corp sync/base URL paths, approved data retention/region/authorization, cloud backup provider, real operator staffing and traffic. Default fail closed on missing mandatory parameter; design specifies how to resolve it in implementation, not false finalized values. 
G2 core vertical slice; G3 commerce/payments; G4 Brain and dashboard; G5 automation/communication; G6 migration/security/network; G7 acceptance/recovery; G8 rollout. 25 days target unchanged, cannot certify feasibility; prior 153 tasks estimates remain baseline, new concurrency/security/dispatch acceptance work integrated in backlog v3 and effort delta explicit. For D25 if resources insufficient require owner-approved release split or additional staffing; no silent deletion of features.

### 35.4 Scope/debt classification and finalization rule

**Design complete to implementation-ready level:** ownership, architecture, G1 module/source integration decisions, logical SQL model, API/event contracts, concurrency, lock hierarchy, idempotency, security, AI backend control, 77 feature and engineering scenarios, 20 workflow templates, deployment and test specifications, traceability. Executable SQL migrations, OpenAPI/AsyncAPI YAML, n8n JSON, Docker configs, actual source code and PRC benchmark suite remain implementation deliverables (not written as previously authorized); actual SQL/schema cannot be finalized for 1С without metadata. 
**Production complete only if** all applicable P0 tasks pass tests and evidence, actual configuration values signed, critical G1 spikes and G7/UAT/restore/security gates passed, owner signs go-live. Mark each requirement not skipped but mapped to task+scenario+evidence. 
**Known risks:** single physical server SPOF, memory/VRAM budget and exact Qwen quantization unknown, 1С authoritative locking and API not verified, n8n SUL limitations, Clefio corpus sync coverage unknown, personal WhatsApp/legal recording restrictions, provider account entitlements not confirmed. No promises of 800 tok/s/96% quality or 5-minute physical disaster recovery. 
**Decision corrections to inherited spec:** Qwen exact official model metadata confirms additional PLE + MTP ~57B rather than only 35B; source inspection confirmed Operant v3.3.13 open maintenance ended; supported newer BOM candidate. No implied GPL/linking approval, upstream licenses and private rights independently verified before import. All prior estimates provisional. 

## 36. Traceability v3 — 153 tasks → SC and acceptance groups

All existing task IDs are retained; each has at least one newly specified scenario. No statuses moved to done. JSON backlog contains task-specific v3 details. Baseline estimates retained (132 P0 tasks, 1061 person-hours P0; total 1255 hours including P1/LATER/R&D); not recalculated or promised.

| Task ID | Scenario IDs | Test groups |
|---|---|---|
| FND01 | SC71 | AT01, AT02 |
| FND02 | SC71 | AT01, AT02 |
| FND03 | SC72 | AT01, AT02 |
| FND04 | SC71, SC74, SC75 | AT01, AT02 |
| FND05 | SC71 | AT01, AT02 |
| FND06 | SC71 | AT01, AT02 |
| FND07 | SC04 | AT01, AT02 |
| OPS01 | SC72 | AT07, AT12, AT14 |
| OPS02 | SC58, SC60, SC72 | AT07, AT12, AT14 |
| OPS03 | SC60 | AT07, AT12, AT14 |
| OPS04 | SC62, SC73 | AT07, AT12, AT14 |
| OPS05 | SC62 | AT07, AT12, AT14 |
| OPS06 | SC62 | AT07, AT12, AT14 |
| OPS07 | SC61, SC63, SC77 | AT07, AT12, AT14 |
| SEC01 | SC01, SC02 | AT07, AT08 |
| SEC02 | SC02, SC60 | AT07, AT08 |
| SEC03 | SC01, SC04, SC37 | AT07, AT08 |
| SEC04 | SC01, SC03, SC32 | AT07, AT08 |
| SEC05 | SC03, SC05, SC37, SC51, SC61, SC77 | AT07, AT08 |
| SEC06 | SC58, SC60 | AT07, AT08 |
| SEC07 | SC44, SC45, SC59 | AT07, AT08 |
| SEC08 | SC61 | AT07, AT08 |
| DATA01 | SC73 | AT02, AT03 |
| DATA02 | SC09, SC37, SC73, SC77 | AT02, AT03 |
| DATA03 | SC03, SC47, SC73, SC77 | AT02, AT03 |
| DATA04 | SC73, SC77 | AT02, AT03 |
| DATA05 | SC07, SC21, SC66 | AT02, AT03 |
| DATA06 | SC74 | AT02, AT03 |
| ERP01 | SC06 | AT04 |
| ERP02 | SC06 | AT04 |
| ERP03 | SC06 | AT04 |
| ERP04 | SC06, SC07 | AT04 |
| ERP05 | SC15 | AT04 |
| ERP06 | SC14, SC22, SC25, SC27, SC29 | AT04 |
| ERP07 | SC15, SC66 | AT04 |
| ERP08 | SC06, SC14, SC27 | AT04 |
| ERP09 | SC43, SC65 | AT04 |
| CRM01 | SC09 | AT02, AT10, AT13 |
| CRM02 | SC09 | AT02, AT10, AT13 |
| CRM03 | SC10 | AT02, AT10, AT13 |
| CRM04 | SC11 | AT02, AT10, AT13 |
| CRM05 | SC31, SC54 | AT02, AT10, AT13 |
| CRM06 | SC10, SC33 | AT02, AT10, AT13 |
| SAL01 | SC14, SC15 | AT02, AT04, AT06, AT13 |
| SAL02 | SC11, SC14, SC15 | AT02, AT04, AT06, AT13 |
| SAL03 | SC15, SC16, SC24 | AT02, AT04, AT06, AT13 |
| SAL04 | SC13, SC17 | AT02, AT04, AT06, AT13 |
| SAL05 | SC22, SC23 | AT02, AT04, AT06, AT13 |
| SAL06 | SC24, SC25 | AT02, AT04, AT06, AT13 |
| SAL07 | SC27, SC28 | AT02, AT04, AT06, AT13 |
| PROC01 | SC17, SC28 | AT04, AT13 |
| PROC02 | SC28, SC29 | AT04, AT13 |
| FIN01 | SC04, SC30, SC33, SC38, SC67 | AT06, AT10, AT13 |
| FIN02 | SC13, SC21, SC29, SC30 | AT06, AT10, AT13 |
| FIN03 | SC30 | AT06, AT10, AT13 |
| TASK01 | SC10, SC32, SC34 | AT02, AT08, AT13 |
| TASK02 | SC04, SC12, SC35, SC37, SC47 | AT02, AT08, AT13 |
| TASK03 | SC31, SC34, SC48, SC52 | AT02, AT08, AT13 |
| TASK04 | SC35 | AT02, AT08, AT13 |
| TASK05 | SC34 | AT02, AT08, AT13 |
| PAY01 | SC19, SC20, SC76 | AT06 |
| PAY02 | SC13, SC16, SC19, SC21, SC26, SC76 | AT06 |
| PAY03 | SC19, SC76 | AT06 |
| PAY04 | SC13, SC20 | AT06 |
| PAY05 | SC19, SC21, SC24, SC25, SC26 | AT06 |
| PAY06 | SC20, SC26, SC76 | AT06 |
| PAY07 | SC76 | AT06 |
| WEB01 | SC18 | AT05, AT10 |
| WEB02 | SC06, SC07, SC08, SC18 | AT05, AT10 |
| WEB03 | SC08, SC18, SC41 | AT05, AT10 |
| WEB04 | SC11, SC18 | AT05, AT10 |
| WEB05 | SC19, SC20, SC23, SC41 | AT05, AT10 |
| WEB06 | SC23, SC41 | AT05, AT10 |
| WEB07 | SC08 | AT05, AT10 |
| WEB08 | SC20, SC55 | AT05, AT10 |
| WEB09 | SC68 | AT05, AT10 |
| UI01 | SC38, SC39 | AT10, AT13 |
| UI02 | SC38, SC39 | AT10, AT13 |
| UI03 | SC09, SC10 | AT10, AT13 |
| UI04 | SC22, SC23, SC27 | AT10, AT13 |
| UI05 | SC30, SC38 | AT10, AT13 |
| UI06 | SC01, SC32, SC34 | AT10, AT13 |
| UI07 | SC31, SC33 | AT10, AT13 |
| UI08 | SC01 | AT10, AT13 |
| UI09 | SC46 | AT10, AT13 |
| UI10 | SC56 | AT10, AT13 |
| MIG01 | SC43 | AT11 |
| MIG02 | SC42, SC43 | AT11 |
| MIG03 | SC42, SC53, SC54 | AT11 |
| MIG04 | SC43, SC65 | AT11 |
| AI01 | SC46, SC50 | AT08, AT12 |
| AI02 | SC05, SC42, SC44, SC45 | AT08, AT12 |
| AI03 | SC08, SC42, SC44, SC46, SC68 | AT08, AT12 |
| AI04 | SC47 | AT08, AT12 |
| AI05 | SC46, SC47, SC53 | AT08, AT12 |
| AI06 | SC49 | AT08, AT12 |
| AI07 | SC02, SC45 | AT08, AT12 |
| AI08 | SC02, SC05, SC45 | AT08, AT12 |
| AI09 | SC36, SC48, SC67 | AT08, AT12 |
| AI10 | SC32, SC35, SC46 | AT08, AT12 |
| AI11 | SC48, SC56 | AT08, AT12 |
| AI12 | SC44 | AT08, AT12 |
| INF01 | SC63, SC72 | AT12 |
| INF02 | SC46, SC50, SC63, SC68 | AT12 |
| INF03 | SC64 | AT12 |
| INF04 | SC64 | AT12 |
| INF05 | SC64 | AT12 |
| AUT01 | SC75 | AT03, AT09 |
| AUT02 | SC57, SC75 | AT03, AT09 |
| AUT03 | SC48, SC56, SC57, SC75 | AT03, AT09 |
| AUT04 | SC07, SC16, SC28, SC35, SC42, SC52, SC57, SC67 | AT03, AT09 |
| AUT05 | SC56, SC57 | AT03, AT09 |
| COM01 | SC51 | AT09 |
| COM02 | SC31, SC34, SC41, SC51, SC52, SC67 | AT09 |
| COM03 | SC53 | AT09 |
| COM04 | SC54 | AT09 |
| COM05 | SC58 | AT09 |
| COM06 | SC59 | AT09 |
| MKT01 | SC55 | AT04, AT09, AT13 |
| MKT02 | SC55 | AT04, AT09, AT13 |
| MKT03 | SC55 | AT04, AT09, AT13 |
| MKT04 | SC55 | AT04, AT09, AT13 |
| MKT05 | SC55, SC66 | AT04, AT09, AT13 |
| QA01 | SC69, SC74 | AT13, AT14 |
| QA02 | SC15, SC16, SC69, SC77 | AT13, AT14 |
| QA03 | SC19, SC21, SC26, SC69 | AT13, AT14 |
| QA04 | SC69, SC77 | AT13, AT14 |
| QA05 | SC61, SC69 | AT13, AT14 |
| QA06 | SC50, SC69 | AT13, AT14 |
| QA07 | SC69 | AT13, AT14 |
| QA08 | SC63, SC69 | AT13, AT14 |
| QA09 | SC62, SC69 | AT13, AT14 |
| QA10 | SC69, SC70 | AT13, AT14 |
| QA11 | SC70 | AT13, AT14 |
| QA12 | SC70 | AT13, AT14 |
| WEB10 | SC18 | AT05, AT10 |
| WEB11 | SC07, SC18, SC66 | AT05, AT10 |
| DATA07 | SC57, SC73, SC74, SC77 | AT02, AT03 |
| AI13 | SC47, SC50 | AT08, AT12 |
| AI14 | SC03, SC44, SC49 | AT08, AT12 |
| AI15 | SC49, SC50 | AT08, AT12 |
| SEC09 | SC03, SC05, SC45 | AT07, AT08 |
| SEC10 | SC02, SC50, SC60, SC61 | AT07, AT08 |
| OPS08 | SC62, SC70, SC72 | AT07, AT12, AT14 |
| QA13 | SC70 | AT13, AT14 |
| SAL08 | SC04, SC11, SC12, SC16 | AT02, AT04, AT06, AT13 |
| SAL09 | SC04, SC11, SC12, SC13, SC17, SC25, SC26 | AT02, AT04, AT06, AT13 |
| TASK06 | SC36 | AT02, AT08, AT13 |
| FIN04 | SC30, SC33, SC38, SC39, SC40 | AT06, AT10, AT13 |
| UI11 | SC39, SC40 | AT10, AT13 |
| AI16 | SC40 | AT08, AT12 |
| AI17 | SC48, SC56 | AT08, AT12 |
| QA14 | SC16, SC36, SC40, SC56, SC70 | AT13, AT14 |

# Appendix A — G1 source integration audit (normative strategy, actual verification limited)

# AUTERRA OS — G1: аудит совместимости и план переноса кода
**18.12.2026 · design audit / source inspection · не акт запуска.**
База требований: AUTERRA TZ 2.1 §§17–27, ответы 65–70. Этот отчёт заменяет прежний предварительный перечень OS01–22 в части способа интеграции, версий-кандидатов и ограничений. Код в auterra не изменён; репозиторий на момент проверки private, пустой. 
Статусы: **S** — просмотр исходника/manifest/license; **D** — официальная спецификация; **T** — локальный тест с указанными условиями; **P** — только выбранный кандидат, требуется spike. Ни один S/D не означает совместимость образов, полное лицензирование или production PASS. 

## 1. Результаты непосредственно проведённой проверки

- Получены исходники Operant (akonpapa/operant, commit c2c163c97595de55799a48995e5e59ecee87e59c; sparse checkout core-api), 1C-integration (akonpapa/1C-integration, d22a40370a56b9b81e5a0847be261cba25b176b0), OpenIntegrations (Bayselonarrend/OpenIntegrations, 09be934991552b8a35a90322fef8ae186e01e9ab, дерево, LICENSE и начало HTTP module). Прочитаны отдельные файлы auto, clefio, clefio-teams через GitHub connector, не полный checkout частных репозиториев. Для публичных upstream Medusa, n8n, Keycloak, pgvector и ряда библиотек просмотрены конкретные файлы/манифесты и теги через GitHub. 
- Operant archived, исходный LICENSE all rights reserved (не OSS, даже при публичности). Владелец указал, что это его проект; до импорта зафиксировать право компании на использование соответствующего кода и сторонние уведомления. Исходный Spring Boot 3.3.13 завершил открытое сопровождение. Нельзя копировать старый стек или все migrations.
- 1C-integration: root LICENSE не найден в дереве проверенного commit; разрешение на импорт получить у правообладателя. Это не live transactional ERP adapter. Python snapshot + SQLite/FTS5, mock, Windows COM export. 
- Реальный локальный запуск `ONEC_MOCK=1 python tests/run_all.py`: guard 18 проверок PASS, graph fixture PASS (161659 edges), 7 skills PASS; tools/protocol FAIL: отсутствует mcp.server.mcpserver, соединение закрывается. Код возврата 1. Установленный MCP 1.29.0, requirements требует mcp[cli]>=2.0.0; не доказано, что реализация проходит с заявленной зависимостью. `ONEC_MOCK=1 python tests/test_store.py`: PASS на mock 100119 строк, ingestion 10.22 s. Это не скорость 1С, не live stock, не тест транзакций. `unittest discover` 0 тестов — не засчитывается. 
- Частные Auto/Clefio: прочитаны выбранные файлы; полный build/lock/SBOM не проверены; прямой clone auto в среде не прошёл аутентификацию, не вводились чужие ключи. 
- Java 21, Node 24.24, Python 3.12.16 в audit workspace; Maven, Docker, PostgreSQL server и RTX 5060 Ti недоступны. Поэтому не выполнены compile test Operant slice, install Medusa, n8n execution, PostgreSQL concurrency, реальная 1С, GPU, Wi-Fi и DR. Это блокеры закрытия G1, а не пропущенные строки отчёта.
- Обнаруженные теги: Medusa v2.25.0 b3b738209dcb3e70dc9f27136a7444d8a60361e4; n8n@3.7.4 f7b5fc4bcc11837d9ebc9d2c905a803c35c45c24; pgvector v1.0.0 5ffa949c3f286ec8fe3b37ec4c17dd24d2522afc; Keycloak 26.8.3 877a59c2b810b774b743818e805d132983803b0c. Тег/manifest проверен; release image digest, signature, published assets, CVE и transitive license pending. Не использовать latest или default branch в production.

## 2. Решение по каждому OS ID

| ID | Режим / upstream / лицензия (первичный уровень, не SBOM) | Подключаемая часть / точный API | Не импортировать; свой код | Evidence и блокер |
|---|---|---|---|---|
| OS01 | SERVICE Medusa v2.25.0 candidate, MIT core; проверить EE exclusion | packages/modules/product, cart, customer, order, pricing; packages/core/core-flows; supported module/workflow APIs, routes/subscribers | auterra_bridge, Core reservation/payment checkout; не native complete-cart, не inventory authority, не чужой admin | S, docs; test checkout bypass, external inventory and order projection |
| OS02 | SERVICE n8n@3.7.4 candidate, Sustainable Use License, не OSI OSS, .ee excluded | Webhook, HTTP Request, If, Switch (проверить typeVersions на pinned image), public API where permitted, authorized admin import fallback | DSL compiler, policy registry, Core durable execution, 20 templates; не fork, не EE/source trimming, не произвольный код | S/D; Node>=26 и pnpm>=12.4.2 в tag, отдельный образ, проверить API/community and license |
| OS03 | ADAPT Operant (own proprietary) | точные Java файлы в §3 | не весь repo, не runtime guard/billing/tenant/auth/ORM/migrations | S; rights + compile/safety spike |
| OS04 | ADAPT 1C-integration (no root LICENSE found) | text_norm, queries, readonly_guard as concepts; export BSL snapshot pattern | ErpPort, transactional BSL extension, PG staging; не MCP server/write_tool/SQLite runtime | S/T; partial tests failed, actual ERP required |
| OS05 | ADAPT auto (private Odoo addon, manifest LGPL-3) | core/schema.py, documents.py, document_worker.py, policy.py patterns, email.py only if needed | isolated parsers, domain policy rewritten, not Odoo models/controllers/ACL/cron, IMEI not auto parts | S partial; full commit/rights/lock needed |
| OS06 | REUSE CLIENT Clefio/Clefio Teams (own private) | existing app BYOK and selection, work session adapter, authorized base URL; outbox pattern only | corporate identity binding, sync seq/ack, permissions, no LiteLLM deployment or shared memory auto-grant | S partial; verify Windows/macOS actual capability & provider routes/terms |
| OS07 | SERVICE/EXT PostgreSQL 17 latest security patch candidate, pgvector v1.0.0 candidate; PostgreSQL License | logical DB/roles, READ COMMITTED, constraints, row locks, SKIP LOCKED, pg_trgm/FTS/vector (exact ACL-filtered search first) | app-level schema/migration, security policy, queues, no duplicate vector DB or direct 1С SQL | S/D; build extension for actual major, PG15–18 provider matrix, benchmark restore |
| OS08 | SERVICE Keycloak 26.8.3 candidate, Apache-2.0 | OIDC PKCE, confidential BFF, WebAuthn/TOTP, service clients, realm, logout/revocation | Core business grants/field policy and version fence, authZ on each command; not own password server | S/D; login/revoke/MFA/realm audience tests, PG17 documented supported |
| OS09 | SERVICE cloudflared, Apache-2.0 | Tunnel outbound, Access where licensed, separate origin routes | origin ACL, JWT verification, local DNS/TLS/private app routing; no public PG/AI | S/D; actual tenant plan/remote client and offline test |
| OS10 | SERVICE FreeRADIUS, GPL-2 text reviewed | EAP-TLS, cert auth, VLAN assignment if hardware supports | CA and issuance/revoke policy, physical VLAN and ACL; no code linked into Core | S; verify router/AP/switch/NAS capabilities, licensing obligations for redistribution |
| OS11 | CLI restic BSD-2-Clause, pgBackRest MIT | pgBackRest backup/archive-push/restore; restic backup/check/restore encrypted repos | 1С supported native backup, backup manifests/keys/schedules; no running DB directory copy, no local-only backup | S/D; exact release + storage restore with WAL, 1С portability |
| OS12 | LIB React Grid Layout, TanStack Table/Query, dnd-kit, shadcn/ui MIT; ECharts Apache-2.0 | grid layout / column filtering tables / query key caching / accessible drag / selected shadcn UI sources / chart option API | widgets/permissions/metrics AST/data queries/custom style; no duplicated business policy in UI | S manifests/license partial, freeze peer deps in React/TS build; no copy proprietary UI |
| OS13 | LIB xyflow/React Flow MIT | @xyflow/react nodes/edges, viewport, onConnect | Core DSL compiler / lint / simulation / publish; graph is not executable authorization | S; build peer React, invalid graph/unsafe action tests |
| OS14 | LIB Docling MIT, openpyxl MIT (verify package), PaddleOCR Apache-2.0 | DocumentConverter/structured blocks, read_only Excel/data_only subject to formula detection, Paddle OCR CPU on demand | bounded quarantine worker no network; no macro execution, no parallel model-heavy OCR | S partial; independent CPU env, representative files and licenses/models |
| OS15 | LIB aiogram MIT | Router, Dispatcher, Bot API, long polling with offset after durable inbox | Telegram bind, service authorization, group redaction, outbox delivery, secure deep link | S manifest requires Python>=3.11,<3.16 on inspected branch; stable pinned compatible |
| OS16 | ADAPT OpenIntegrations MIT | src/en/BSL/OpenIntegrations/src/CommonModules/OPI_HTTPRequests/Module.bsl candidate only; source tree plus MIT header/function NewRequest inspected | use platform-native HTTP/JSON if adequate, only needed functions with dependency closure/license; no SQL/CLI/MCP/purchase methods | S tree/module/D; inspect selected dependency closure against installed 1С, no full extension required |
| OS17 | SERVICE SGLang OR vLLM Apache-2.0, one active | private supported OpenAI-style chat/completions endpoint, runtime model loading, batching, scheduling and GPU caches | bounded caller/adapter/quotas, no raw service public, no duplicate model daemon | S manifests/D model support, actual 5060 Ti quant/offload/quality spike |
| OS18 | R&D FlashInfer Apache-2.0, Triton MIT, NVIDIA CUDA SDK separate license | fused MoE/quant decode and GEMM kernels, profiler APIs after compatible runtime | PRC codec/mixed precision code and vectors; not mandatory dependency for ERP release | S licenses/manifest; ABI driver/runtime/PyTorch/CUDA match, golden and perf benchmarks |
| OS19 | LIB/CLI Zstandard BSD-3/GPL-2 dual license candidate (exact package verify) | streaming independent archives, checksum envelope; rely on restic dedup/compression for backup | manifest, retention, checksum, encryption; do not raw compress live database | P license exact file not retrieved in audit, verify at pin |
| OS20 | DEV Playwright Apache-2.0, Testcontainers MIT, JUnit EPL-2.0, pytest MIT, Trivy Apache-2.0 (candidate licenses verify releases) | Playwright browser tests, Testcontainers PG, JUnit, pytest, SBOM/scans | business acceptance fixtures, failure injection, negative auth tests | P; no prod daemons, no live PII or payment credentials in CI |
| OS21 | REJECT whole Odoo/ERPNext/Twenty/Plane/Open WebUI/LiteLLM | conceptual reference only; library migration only with independent ADR/rights | own CRM, ERP migration, task, Brain, control plane; no duplicated CRM or gateway | decision; no deployment or code copying implied |
| OS22 | OPTIONAL Valkey BSD-3 or Redis release with approved license; prefer none | cache/locking/event implementation only if Medusa selected modules require supported runtime; Valkey compatibility is a test, not assumed | no stock/payment authority or separate durable queue, n8n regular single-instance mode | S Redis 8 license tri-choice incl AGPLv3, Valkey BSD-3; actual Medusa module/session/locking tests |

## 3. Operant — file-level transplant specification

Path prefix `apps/core-api/src/main/java/com/orderpilot/`; tests prefix `apps/core-api/src/test/java/com/orderpilot/`. Target names below are AUTERRA design namespaces, not existing files. Stage clean Java21 + Spring Boot 4.2.1 + Modulith 2.2.x candidate per official generation table, test pin and dependencies; legacy 3.3.13 source and Modulith 1.2.13 not installed. Spring Data JDBC/JdbcClient + SQL for hot invariants; JPA only where exact locking/version semantics tested; no mixed ORMs per aggregate. Spring MVC with bounded JDBC pools, virtual threads optional after load test, no blocking calls in reactive event loop.

| Source | Code decision | AUTERRA target and mandatory modification | Tests to port or add |
|---|---|---|---|
| common/idempotency/IdempotencyService.java and IdempotencyRecord/Repository | algorithm adapted, not direct copy | kernel.command; canonical schema-specific hashing (don't blindly drop timestamps/fields), scope principal+operation, 24h old default insufficient for financial/external; unique INSERT ON CONFLICT, read winner in new statement; no catch-and-continue failed PG transaction | common/idempotency/IdempotencyServiceTest.java; simultaneous same/different hash, rollback, stale reply permission |
| application/services/integration/ConnectorIdempotencyService.java | adapt derivation/mapping | integration.ports; deterministic external operation ID and approved command binding; not old runtime | ConnectorIdempotencyServiceTest.java + crash after remote success |
| application/services/workspace/QuoteApprovalStateMachineService.java | adapt transitions, not tables | sales.quote; effective version, expiry, pricing policy, immutable approval digest | new approval/reprice/expiry races |
| application/services/payment/PaymentObligationService.java | adapt domain math and verified allocation/reverse/dispute patterns | finance.obligation; BigDecimal, posted fact distinct provider capture; no old trust/runtime dependency, allocate under lock, operation ledger | application/services/payment/PaymentObligationServiceStage17CTest.java + double allocation/refund |
| application/services/reconciliation/InventoryReconciliationService.java | extract comparison/case classification concepts | erp.reconcile; 1С authoritative, no local movement correction, gap/backfill cases | InventoryReconciliationServiceTest.java, ReconciliationGuardStage16FTest.java |
| application/services/workspace/ApprovalWorkflowService.java | adapt decision semantics only | approvals; action hash + version/expiry + step-up + reviewer scope + one consumption; no trust caller-defined decidedBy | dual reviewers, stale actor, authority revoke |
| application/services/trust/AiMemoryPolicyService.java | adapt namespace/confidence/trust rules, not ACL authority | brain policy: verified source priority, low confidence, secret detection defense-in-depth | test cross-owner retrieval and injection, secret handling |
| application/services/AuditEventService.java | adapt audit fields; rewrite semantics | audit; REQUIRES_NEW can record a success for rolled-back business change; record ATTEMPT separately, COMMITTED only in relevant domain tx + outbox | domain/audit/AuditEventServiceTest.java; AuditIdempotencyPostgresIntegrationTest.java |
| domain/integration/OutboxEvent.java | structure reference; rewrite dispatcher | kernel.outbox; existing markPublishedInternalOnly/markSkippedExternalDisabled proves no full live external dispatcher here; new leases/fencing/inbox | process restart/network timeout/gap/order/poison event |

No reuse of old TenantContext as proof of access, old security filters/tokens, billing entitlements, subscriptions, controllers exposing old DTOs, schemas or Docker stack. Maintain attribution and isolated source provenance; if rights aren't verified, reimplement from functional spec without copying. Unit tests are candidates; old tests not executed in audit. Resolve any path typo via tree; record exact blob sha and import diff in third_party manifest.

## 4. 1С and Auto

1C-integration source path `onec_mcp/`:
- text_norm.py normalize/homoglyphs/SequenceMatcher: use only suggestions to search; article/SKU exact identifiers remain untouched; never silently substitute similar part. queries.py parameterized query templates: metadata discovery only, no ad-hoc unrestricted query from AI. readonly_guard.py regex guard not a security boundary; ERP service account and typed endpoints required.
- graph.py similarity threshold .86 / neighbor window ~25 and store.py SQLite FTS5 are references; do not run another SQLite/graph server. Stale snapshot flag default 24h unsuitable for checkout. Port read-only catalog matching into Core/PG pg_trgm/FTS and source mapping.
- snapshot.py Windows export + COM/mock; export/ВыгрузкаНоменклатуры.bsl configuration-specific example; test metadata on authorized 1С copy. Never use snapshot to accept reserve. server.py exposes MCP local tools; failed mock tests and free query surface: no deployment. write_tool.py optional Windows COM credentials — reject. ErpPort supports read, reserve/status/extend/release/ship/return/posting and native transaction locking in 1С.
- OpenIntegrations OPI_HTTPRequests.NewRequest() inspected: references OPI_Tools.IsOneScript() and OPI_HTTPClient processor/class, not standalone. Prefer 1С native HTTP/JSON (no import initially), selectively adapt a verified helper only if needed; do not transplant this module free of dependency closure. MIT header and root LICENSE verified. No assumption this project implements native 1С ERP stock reserve. 

Auto source prefix `addons/ai_order_automation/core/`:
- schema.py StrictModel forbids extras: reuse schema pattern; float qty/price -> Decimal/fixed scale, explicit SKU/units. documents.py decode_attachment/validate_zip/extract_attachment/parse_document: useful 5MB, 60k text, zip bounds and xlsx/PDF/docx/PIL/Tesseract extraction; preserve safety checks, stricter approved file types.
- document_worker.py POSIX resource limit + subprocess timeout (not a complete sandbox): isolated user/cgroup, no network/mounts/secrets, whitelist file paths and artifact output; no use of untrusted office macros.
- policy.py normalized/unique_match/validate_proposal: use provenance evidence and dedup matching only. Existing approved boolean and Odoo sender/price/assignment checks cannot be trusted as Core approval; new action hash, reviewer and immutable approved policy. trade_schema / trade_policy IMEI rules electronics-specific: exclude. email.py current_text/html_text/digest only if mail intake separately enabled, no invented new channel scope.
- No Odoo installation, models, UI or migration. Private source revision and license obligations must be recorded before copying.

## 5. Store and automation source verification

Medusa actual source:
- packages/core/core-flows/src/cart/workflows/complete-cart.ts invokes payment authorization/locking/reserveInventoryStep. packages/medusa/src/api/store/carts/[id]/complete/route.ts invokes it. packages/core/core-flows/src/cart/steps/reserve-inventory.ts calls inventory. packages/core/core-flows/src/order/workflows/create-order.ts contains inventory confirmation path. Source default branch reviewed; recheck same paths on pin.
- Use modules as published packages, configure external SKUs manage_inventory=false per upstream; this disables native stock enforcement, so custom Core checkout is mandatory. Public availability via read model with freshness. Use supported order creation path only if verified free of conflicting reserve/payment effects; else projection module/authorized mapping with store order tracking and capability decision, never vendor table writes. Public prefix/path allowlist; block native complete, payment/capture/refund/order edit/inventory writes including alternate route methods. Test route matrix before launch.
- No independent Medusa payment secret. Supplier cost/private price never in commerce DB. Medusa customer auth separate from staff; Core validates mapped customer principal via trusted service contract, not client-submitted ID.

n8n actual source: packages/nodes-base/nodes/Webhook/Webhook.node.ts, HttpRequest/HttpRequest.node.ts, If/If.node.ts, Switch/Switch.node.ts seen; branch default versions 2.3/4.6/2.4/3.5, not guaranteed on pinned tag. Runtime tag requires Node 26 and pnpm 12.4.2 whereas Medusa modules indicate Node >=22.22; separate images, no shared node_modules. Use Core scheduler/registry and narrow HTTP adapter, n8n Community execution and admin import/API. No Code/Execute Command/SSH/SQL/arbitrary HTTP destinations or community nodes. Application SSRF defense enabled plus network deny by default; narrow allowlist internal API host with fixed resolved addresses/redirect-off. Treat n8n process identity as untrusted for arbitrary business operations; signed per-run grants and Core rechecks. No customer workflow editor or commercial hosted service; SUL applies internal only; future external product reassess separately. Don't remove license or security checks.

## 6. Clefio and inference

Clefio/Clefio Teams files examined selectively: clefio-server/api/pom.xml (3.5.15, Java21, separate module dependencies), IdentityAccessService.java (space openChatOpenAccess default true, cannot import into AUTERRA), clefio-server/realtime/src/canvas-outbox.mjs (SKIP LOCKED lease, socket refresh notifications before commit; refresh hints tolerable, not durable session sync), clefio-server/README.md (existing gateway and raw proxy distinction), main-clefio-app/clefio-app/packages/acp/acp/src/model-control.ts (ModelSelection). Exact native custom base URL and authenticated sync path still not proved; do not copy bundled gateway or database. Work connector adapts event IDs/versions, per-user workspace boundary, durable server ack/replay. No capture of personal chat, no credential scraping. User uses Clefio BYOK/personal subscription independently; only corporate paths approved, explicit data egress rules. Web fallback if native can't pass.
 
Qwen4-35B-A3B actual card https://huggingface.co/Qwen/Qwen4-35B-A3B lists 35B language model plus ~20B n-gram and ~2B MTP, 1,048,576 context, Apache-2.0, release tree 114 GB BF16 files, updated MTP 7 Dec. Hugging Face ecosystem announcement confirms vLLM/SGLang support; that isn't a local quant kernel test. ~57B x 4bit = 28.5 GB decimal raw if quantized uniformly; 1bit ~7.125 GB raw ideal, plus metadata, residual high precision, vision, runtime/cache; not evidence 96% quality. 35B-only 17.5 GB not complete footprint. Pin model revision (tree showed c93e56b abbreviated; full revision must resolve), quant format and license; measure submodules such as PLE/offload and MTP. Default choose one stable runtime candidate by actual GPU fit, compatibility, mixed-load latency and correctness; do not modify DeepInfra cloud service or run two daemons. vLLM inspected branch needs Python>=3.11,<3.15 and torch 2.14 build, SGLang branch Python>=3.11 and torch 2.15 build: never merge runtime Python env(s) with Brain/OCR. Exact versions from supported release images, driver and kernel compilation smoke. 800 aggregate tok/s and ≥96% baseline quality R&D, not measured; 512K/1M logical via authorized RAG, physical context bounded measured; only approved fallback. 

## 7. G1 blocking spikes and closure

| Spike | Input and test / observable exit | Status |
|---|---|---|
| G1-01 source rights & supply chain | approved source permissions; exact file+blob provenance, tag/digest and SBOM per service; license/NOTICE; dependency scan; clean build on CI | SOURCE PARTIAL, OPEN |
| G1-02 host & SУБД | actual Ubuntu/CPU/VRAM/disks, Docker, PG supported version/extension, isolation role tests and backup; verify 1С OS/version/database/license/support | OPEN |
| G1-03 Operant port | clean supported Spring boot and Modulith verification, unit/integration tests for transaction, idempotency/outbox/audit, no legacy dependency | OPEN |
| G1-04 ERP | restored anonymized 1С test copy, metadata and service rights; atomic last-stock POS vs site, duplicate op, unknown response, expire/pay/extend, partial shipment, supported backup | BLOCKS LIVE SALES, OPEN |
| G1-05 commerce | installed candidate Medusa; load 6000 fixture SKU, mapping, disabled standard checkout paths, authorized custom reserve and no local inventory double count, reconcile | OPEN |
| G1-06 workflow | n8n image/API edition, 4 allowed nodes, compile one approved workflow, invalid node/URL deny, retry and replay; restrictions survive restart | OPEN |
| G1-07 auth/network | local Keycloak/PG realm/MFA, authZ revoke, route tests, guest isolation, managed laptops, cloud access; local access during WAN outage | OPEN |
| G1-08 Clefio | Windows/macOS actual corp endpoint, all corp message paths sequence/ack, revoked user/owner filter, cloud data policy; web fallback verified | OPEN |
| G1-09 local inference | actual gpu memory/driver/model checkpoint, 1/5/10/15/20 runs, bounded mixed load and no ERP degradation; quality floor agreed; PRC not needed for this spike | OPEN |
| G1-10 backup + payments | merchant permissions/sandbox and official fiscal path, provider signatures/unknown; encrypted HDD/cloud restore test with measured RPO/RTO, not a copy | OPEN |
| G1-11 parsers/UI | React peer dependency build, parser PDF/XLSX samples with formula/macro/zip bomb denial, Russian/Kazakh OCR test, resource constraints | OPEN |

Gate outcome: source audit and design decisions delivered; G1 infrastructure/test/compatibility **NOT PASSED**. No source imported, no code executed on company server; no live 1С or payment requests made. Cannot mark integration production complete. FND05/FND06 etc remain pending except evidence attachments; FND01 repo private observed only, collaborator, MFA and protections not verified. Next run these spikes on actual authorized staging. Lock versions only after successful tests; unpassed candidate never promoted. 

## 8. Reference index (official plus source)
- https://github.com/akonpapa/operant/tree/c2c163c97595de55799a48995e5e59ecee87e59c
- https://github.com/akonpapa/1C-integration/tree/d22a40370a56b9b81e5a0847be261cba25b176b0
- https://github.com/medusajs/medusa/tree/v2.25.0 ; https://docs.medusajs.com/resources/commerce-modules/inventory/reservations-lifecycle ; https://docs.medusajs.com/resources/commerce-modules/order
- https://github.com/n8n-io/n8n/tree/n8n%403.7.4 ; https://support.n8n.io/article/can-i-use-your-license-for-my-use-case ; https://docs.n8n.io/hosting/securing/ssrf-protection
- https://spring.io/projects/ ; https://spring.io/projects/generations/ ; https://spring.io/projects/spring-modulith/
- https://github.com/pgvector/pgvector/tree/v1.0.0 ; https://www.postgresql.org/docs/current/transaction-iso.html ; https://www.postgresql.org/docs/current/explicit-locking.html ; https://www.postgresql.org/docs/current/sql-select.html
- https://www.keycloak.org/server/supported-configurations ; https://www.keycloak.org/server/db
- https://developers.cloudflare.com/cloudflare-one/ ; https://github.com/cloudflare/cloudflared ; https://github.com/FreeRADIUS/freeradius-server
- https://github.com/restic/restic ; https://github.com/pgbackrest/pgbackrest
- https://github.com/react-grid-layout/react-grid-layout ; https://github.com/TanStack/table ; https://github.com/TanStack/query ; https://github.com/shadcn-ui/ui ; https://github.com/apache/echarts ; https://github.com/clauderic/dnd-kit ; https://github.com/xyflow/xyflow
- https://github.com/docling-project/docling ; https://github.com/PaddlePaddle/PaddleOCR ; https://github.com/aiogram/aiogram
- https://github.com/Bayselonarrend/OpenIntegrations/tree/09be934991552b8a35a90322fef8ae186e01e9ab ; https://en.openintegrations.dev/
- https://huggingface.co/Qwen/Qwen4-35B-A3B ; https://huggingface.co/blog/qwen4 ; https://github.com/vllm-project/vllm ; https://github.com/sgl-project/sglang
- https://github.com/flashinfer-ai/flashinfer ; https://github.com/triton-lang/triton ; https://github.com/facebook/zstd
- https://github.com/redis/redis/blob/unstable/LICENSE.txt ; https://github.com/valkey-io/valkey



# ЧАСТЬ V4 — Implementation-readiness / цель G2–G8
Дата 18.12.2026. Нормативная надстройка над v3.0: §§37–48 имеют приоритет при конкретизации архитектуры, режимов и API. Исходные 77 SC, 24 FN, действующие бизнес-решения 65–70 и 153 задачи сохранены. Дополняются новые SC78+, технические задачи и проверочные матрицы. Это проектное задание, не акт реализации. 
## 37. Что значит «нет слепых зон»: проверяемый контракт полноты

### 37.1 Definition of Ready (DoR) до coding
Каждая включённая возможность обязана иметь:
1. Стабильный идентификатор, владельца домена/сущности, источник истины, акторов (человеческий/сервис/планировщик/провайдер/устройство), роль/предел делегирования, классификацию данных и security boundary.
2. Точные входные поля/типы/единицы/внешние идентификаторы, state machine, переход с guard и postcondition, событие и side effect, бизнес-ошибки и UX. Неопределённый переход запрещён; неописанный внешний capability выключен.
3. Сценарий нормальный, ошибочный, конкурентный, без пользователя, при отзыве прав/смене версии, при недоступности зависимостей и восстановлении, при частичном внешнем эффекте. Не утверждать exactly-once effect для неподдерживающего API.
4. Операционный режим: что доступно в NORMAL, DEGRADED, READ_ONLY, PAUSED, QUARANTINED, RECOVERY, MAINTENANCE и что закрыто. UI и backend используют один вычисляемый сервером capability snapshot, UI не источник права.
5. Реализационный слой, пакеты/модули/API и DB owner, миграции/fixtures, очереди/таймауты/idempotency, логирование и критерий завершения. Указать импортируемый upstream, путь/символ или SDK/API, лицензию и проверку. Не требовать писать дубликат upstream.
6. Привязка к task, обязательным assertions и gate. Результат теста хранится отдельно от требования. FAIL, BLOCKED, NOT_RUN, DISABLED — не PASS.
7. В карточке будущей функции (JIT extension) — типизированный port, обязательные поля capability, явная граница/feature flag, зависимости, trigger внедрения, миграция и rollback, запрет неявной активации. JIT здесь не компилятор машинного кода: означает проектируемые сейчас точки расширения, реализуемые только при наступлении согласованной необходимости.
Полноту оцениваем относительно утверждённого scope, actor/resource/action/failure space и явно перечисленных комбинаций. Абсолютно все возможные ошибки/атаки будущего доказать невозможно. Требование «идеал» = нет неучтённого критичного scope, нет unspecified effect, неизвестная ситуация безопасно отклоняется/ставится на сверку, а не угадывается. Новый рисковый случай → regression fixture и change record.

### 37.2 Каталог артефактов
- Main TZ v4.0: одна нормативная версия включая v3 и новые главы. Appendices содержат реестр состояний, контрактов, сценариев, fault rules. Машиночитаемые JSON — канонические companion manifests; расхождение требует correction, не выбор удобной интерпретации.
- `AUTERRA_backlog_v4.0.json`: прежние tasks + конкретные Workplace/contract/operability задачи. Не отмечать done без evidence. 
- `AUTERRA_scenarios_v4.0.json`: 77 прежних + новые сквозные SC; каждая SC имеет отдельные preconditions, steps, failure, acceptance. 
- `AUTERRA_state_machines_v4.0.json`: для каждого aggregate/mode allowed actions/state transition table с guard/authority & event; все неразрешённые transition rejected.
- `AUTERRA_api_contracts_v4.0.json`: проектный REST/command/read port, actor-scope, input/output logical DTO, guards and outcome, task/scenario, mode; OpenAPI exact YAML и SQL физические миграции остаются implementation artifacts (особенно metadata-specific 1С). Не утверждать, что JSON registry — уже executable runtime schema.
- `AUTERRA_test_vectors_v4.0.json`: no-user triggers, degradation/negative/concurrency/security cases with assertion and recovery; включает invalid state/action generated cases and scope. 
- `AUTERRA_release_gates_v4.0.json`: acceptance gates, inputs, owners, test, evidence, go/no-go, extension capabilities. 
- `AUTERRA_design_validation_v4.0.json`: cross-reference, dependency cycle, missing transitions/scenarios/function coverage structural checks; ничего не говорит о prod runtime. 
- Actual build artifacts in repo: migrations, full JSON Schema/OpenAPI/AsyncAPI, executable n8n compiled workflow JSON, deployment manifests, Code/CI, test evidence, software BOM, release manifest. G2–8 create these from design; no ambiguous claim built.

## 38. Полная карта реализации по уровням

### 38.1 Levels (принятые границы)
| Layer | Что реально устанавливается/разрабатывается | Контроль владения / интерфейс / DoD |
|---|---|---|
| L0 физическое оборудование | PC Ubuntu, SSD/HDD, UPS, router/firewall, switch/AP | inventory, hardware support, power and bandwidth, local recovery; нет обещания HA |
| L1 network & device | managed corporate laptops Windows/macOS; corporate Wi-Fi EAP-TLS, guest/IoT separate; remote access tunnel | отдельные certificate identities, physical VLANs, per-device route/ACL, no shared credentials; device revoked packet deny |
| L2 Workplace Client | AUTERRA Workbench: Dashboard PWA managed profile, Clefio corp workspace separately, visible Device Agent tray/enrollment helper | signed package, device enrollment/health, secure config, no hidden monitoring, no arbitrary remote shell; PWA offline limited mode |
| L3 edge / BFF | separate public storefront + internal HTTPS gateway, Keycloak staff realm and Medusa customer auth, scoped Service Auth | HTTP allowlisted routes, session cookie/CSRF, token validation, WAF, device binding, public/private network; no origin direct |
| L4 Business Core | Java/Spring modular monolith, access, policies, CRM, catalog, sales, inventory, finance/payments, fulfillment, procurement, tasks/approval, analytics, workflow, brain_control, integrations, incidents, workplace | one authorization authority, T1–T4, module boundaries; no direct DB from UI/model/n8n |
| L5 data | business/payments/identity/commerce/brain_memory/agent_memory/workflow/communications/audit DB, 1С supported separate DBMS; encrypted object store | unique source refs, DB roles, owner/migrations, versioned schemas/backup, no shared app superuser; no duplicate ERP ledger |
| L6 external adapters | ErpPort 1С, Medusa bridge, payment provider, Telegram/WhatsApp pilot, marketplace pilots, delivery/print | T4 op ID/durable result, source verify, per-capability disable; no arbitrary user/model URL |
| L7 AI & workflow execution | Python Brain, one local Qwen SGLang/vLLM, separate Clefio app, n8n internal runtime | Core-owned run/workflow tickets and typed tools, bounded resources, human critical approval; no direct external commands |
| L8 operations | scheduler/outbox, monitoring, restore, security policies, migration, release/signing, training | testable go/no-go, version pins, safety flags, reconciliation, external backup; stop controls independent of AI |
Open source components reused via supported API/package: v3 OS01–22 plus OS23–28 in §39.7. Complete physical topology in v3 §23.3/28, additional workplace routes below. All server-side services on PC except external services and native/PWA clients. No extra full machine needed by default; any MDM/gateway resource change must be explicitly budgeted. 

### 38.2 Core implementation module/package map
Root `com.auterra` (Java21 + supported Spring BOM candidate v3). Packages `.api` named interface only public, `.internal.domain`, `.internal.application`, `.internal.infrastructure`, `.internal.web`. Dependency graph no cycles; module access only via API/interface, events and coordinating services. 
| Module | Public interface / use cases | Owned tables and lock roots | Dependencies via ports |
|---|---|---|---|
| access | ActorResolver, Authorize, GrantCommand, SessionRevoke | employee_ref, grant, actor_epoch, policy guard, session/device status | Keycloak adapter, local verified posture projection updated by workplace events, audit |
| workplace (new) | EnrollDevice, CheckPosture, DevicePolicy, ExportRequest, ServeFile | device, certificate_ref, posture, policy_revision, export_grant, export_attempt | access, object metadata port, CA/tunnel adapter, audit |
| settings | RuleSet, PolicyActivate, Calendar | policy_revision, business calendar, capability config | access + approval coordinator |
| crm | CreateContact, Merge, LeadCommand, TicketCommand, TimelineQuery | customer, contact, alias, lead, deal, ticket; sorted roots | access, scoped catalog/order read |
| catalog | ProductLookup, PriceInputs, ApplySourceDelta | sku, mapping, warehouse, price_version, stock_snapshot, cursor | 1С read port, no authority for write |
| sales | QuoteCommand, OrderCommand, CommercialDecision | quote, order, lines, quote consent, order version; customer and order root | catalog, crm refs, inventory/finance coordinator |
| inventory | ReservationCommand, PickPack, CountTransfer | reserve intents, pick, allocation, transfer/count | ErpPort, access, sales IDs |
| fulfillment | ShipmentCommand, DeliveryProof, ReturnCommand | shipment, returned qty/hold, proof, return root | inventory/ERP, sales DTO |
| procurement | ShortageRule, Request/Approve/Receive | supplier, offer, purchase_request, goods receipt | catalog, approval, ERP |
| finance | CreditHold, Obligation, AllocateVerified, PostToERP, Reconciliation | credit account/hold, obligation, allocation, posting intent | payments events, ERP; no cross DB tx |
| payments | PaymentIntent, CallbackVerifier, RefundCommand | separate payments_db merchant/intent, txn/refund hold/provider inbox | provider, Core permit and events |
| tasks | TaskCommand, TaskGraph, DueJob, VerifyEvidence | task/graph scope guard, deadline, evidence, template occurrences | access, settings, domain read |
| approvals | RequestDecision, Review, Consume | approval row/consumption hash/version | access, settings; same tx as command intent |
| analytics | MetricDraft, QueryMetric, PublishMetric, Layout, Report | metric revision/layout/period report | scoped read models; AST no SQL injection |
| workflows | CompileDraft, ApprovePublish, RunTicket, ResumePause | workflow versions, run step and ticket | Core command registry, n8n port |
| brain_control | Admit, ContextGrant, InvokeTool, Cancel, Mode | run intent/ticket/tool ledger/epoch | Brain client, Core domain tools |
| integrations | SubmitOperation, Claim, Reconcile, Mapping | external operation/cursor/case and owned delivery queue | typed adapters only |
| compliance | AuditQuery, IncidentCommand | append audit_local and separate audit projection, incident | metadata/event; no domain write |
| jobs | ScheduleTick, Lease, Retry | schedule occurrence, outbox deliveries | module APIs (no direct external side effect) |

Dependency rule: access must not import workplace: authorization reads the local current verified posture/epoch projection owned by access, updated by the trusted enrollment/policy path in the same business DB transaction when a denial is required; workplace calls access.api. No asynchronous positive grant on stale posture. For other bidirectional business references use read projection/event/coordinator instead of circular Java package dependency. Validate DAG by ArchUnit.

One Spring Boot process Core/Payment with independent datasource/pool and explicit transaction manager. No distributed SQL transaction, no global shared mutex. Payment authorization intent in business_db; payments_db independent state from event with scoped current dispatch permit. Any external network within a transaction is defect. Lock-order hierarchy and retry T1–T4 in §29. 
Frontend `apps/dashboard` (React/TS, managed PWA), `apps/storefront` separate public app, `apps/store-api` official Medusa extension, `apps/brain` Python, `apps/comms` narrow channel worker, `apps/workplace-agent` small cross-platform native signed helper optional adapter, `integration/onec-extension`, `automation/templates`, `contracts`, `ops`, `test-fixtures`. 
Proposed new helper implementation Go standard library HTTPS, OS-specific signed installers, Keychain/DPAPI/system cert store via supported native bindings, no heavy Electron duplication. Choice is engineering default pending build spike; managed browser/PWA delivers business UI, agent is not a second CRM or MDM. Do not claim ability to enforce macOS/Windows OS policy through pure web app.

### 38.3 UI surface and explicit UX contract
Each role has menu from current server capability list (not authZ itself), list/detail pages actions based on permission+state, reason on disabled action when allowed to know; hidden data only server mask, consistent empty/loading/stale/error/403/409/202/429 status. Server computes available_actions per resource against current policy. All commands have confirmation preview of exact effect if material/risk, idempotency key persists client-side only for in-flight, no local success until server state. 
| Workspace/page | Data and actions | No-user updates / bad states |
|---|---|---|
| Login / enrollment | account, device enrollment state, MFA, Workbench policy, network health | blocked/unmanaged device shows instructions, no secret; cloud down LAN fallback; revoke closes |
| CEO overview / approvals / risks | KPIs, evidence, tasks, reconciliation queue, authorized memory viewer | stale source timestamps, waiting approvals, incident private links, no fabricated metric |
| CRM contacts/lead/deal/tickets | list/filter, detail/timeline, draft, assign/merge/reopen, quote | duplicates candidate, concurrent edit diff, SLA reminders, unavailable ERP price labeled |
| Sales quote/order | six scoped price types, terms, cart/quote acceptance, order axes, reservation | unavailable stock, reprice confirmation, pending/unknown op, prepay vs COD |
| Warehouse | pick list, qty/scan, pack/transfer/count/return inspection | native 1С authority, partial fulfillment, invalid SKU/qty, lost network no false dispatch |
| Finance | provider ledger/obligations, posted vs verified, match, refund review, export | late provider status, pending posting, reconciliation issue and dual approval; no card data |
| Procurement/logistics | supplier request/PO receipt, delivery tracking/proof | partial receipt, shortage, failed delivery, no auto money |
| HR/marketing | profiles/calendar, onboarding, campaigns, scoped report | no employee behavioral inference, offline source, missing attested data |
| My tasks/work team | owned tasks, filter, claim/assign, evidence, verify/reopen, reassign | stale task version, overdue and recurrence, model proposal waiting human |
| Brain & Clefio | my work sessions, chat, sources, plan, tool result and run state | wait approval/operation, revoked context, provider/model unavailable, queued/canceled; no personal monitoring |
| Docs/migration | allowed upload, preview, version, search, source, ACL, dry run | quarantine failure/error rows/stale/revoked, approved export only |
| Workflow builder | React Flow visual graph, AI draft, templates, validation/dry run, publish/pause | invalid node/loop, unsupported feature, waiting/failed step, replay with same ID |
| Workplace / IT control | devices/posture/versions, enrollment, lost device, policy rollout, export requests, network/incident | remediation access only, last heartbeat age, mixed rollout, revoked device and evidence |
| Store shopper | catalog, cart, consent, pending order, pay, delivery, tracking, return request | public stale availability, checkout disable, guest token expiry, signed webhook only |
| Admin operations | health/capabilities, outbox/DLQ redacted, reconciliation, versioned config, backup status | read-only degraded, unsupported feature off, runbooks and recovery; no arbitrary SQL |
View constraints: responsive layout supported desktop browsers/keyboard, actual staff acceptance; tablets/personal phones limited approved features, not full privileged scope. PWA cache static shell and public catalog only, confidential/restricted data Cache-Control no-store; no IndexedDB local CRM dump, no offline queued mutation replay without current auth/confirm policy. Browser history sensitive query refs opaque; export/download via broker only.

## 39. Workplace Security — employee laptops, own isolated platform, VPN and DLP

### 39.1 Scope and trust assumptions
All company-issued work devices enrolled and managed; personal phones only limited bot/own notifications unless explicitly enrolled with work policy. CEO company profile on Macbook follows same posture requirements; higher business grant never bypasses device or network checks. Local standard user, separate IT admin, disk encryption, screen lock, OS supported patches, approved apps and signed updates. Protect data access and export; not a covert employee surveillance product. No keylogger, screenshots taken secretly, private chat interception, blanket personal browser history collection, unrestricted remote execution. Employees informed about policy/telemetry and access, authorized and purpose-limited. A compromised local admin or personal camera can circumvent some controls; cannot promise absolute prevention of every copy/download. Risk tier determines whether sensitive data viewed at all. 
**Workplace Client** = one managed AUTERRA Dashboard PWA/browser shortcut plus a small visible AUTERRA Device Agent (if needed for enrollment/posture and policy receipts) plus existing Clefio. No duplicate desktop business application. No custom kernel driver/DLP interception. OS controls are the enforcement mechanism, Core access policy provides server enforcement, agent reports bounded posture and manages signed company profiles through approved native APIs. For strict no-copy of highly sensitive records, prevent content from reaching endpoint unless authorized: redacted views, aggregated read, controlled export, optional remote desktop restricted session later via separate ADR and capacity benchmark; no promise VDI 20 concurrent sessions on same 64GB PC. 
Enterprise MDM may require paid OS/device/service capabilities. Native restrictions depend on Windows edition and macOS supervision/version; actual UAT gate. Egress controls protect work data, not personal accounts. Staff cannot disable managed app access policy; authorized IT can remediate through documented procedure. 

### 39.2 Identity and device data model
`device(id,employee_ref,asset_tag,os_family,os_version,ownership,public_key_fp,cert_ref,enrolled_at,managed_profile,policy_revision_ack,last_heartbeat,posture_state,lifecycle_state,access_epoch,version)`; no private token contents; unique active cert fp/asset tag. `enrollment_request(id,device_id?,issuer,expires,challenge_hash,state,attempts,requested_by,approved_by)`; single-use signed token/nonce, server time validation; cert private key generated in OS protected store with hardware backing where possible, never transmitted. `device_posture(device_id,observed_at,received_at,policy_rev,attestation_level,os_patch,encrypted_disk,screen_lock,managed_browser,app_control,security_agent_healthy,tunnel_status,signature_hash,version)`; only actual measurements; absence UNKNOWN. Do not trust client self-reported "compliant" without enforcement evidence; Core verifies source, lease, signature and required controls.
`endpoint_policy_version(id,scope,platform,min_os,approved_apps_profile,storage_policy,export_policy,network_profile,hash,effective_at,status,approvers)`; policy assignment/revision acknowledgment/failure; native policy receipt not automatically proof enforcement. `device_access_fence` or access epoch in Core, revoke atomic; session tokens bound to enrolled device through TLS client cert or verified signed proof/secure BFF binding, per route. LAN certificate alone no SSO. 
`export_request(id,actor,device,classification,scope,object_ref,format,max_rows,reason,approval,hash,expiry,status,version)`; `export_artifact(ref,encrypted_storage,content_hash,size,watermark,retention_until)`; single-use short-lived download token bound to actor/device/epoch/object/version, no static URLs; streaming authorization and audit, no direct object store link on restricted class. Export record state REQUESTED → APPROVED → PREPARING → READY → CONSUMED/EXPIRED/REVOKED/FAILED. If streaming interrupted, new token only through same authorized request and remaining policy limit; no bypass by repeat.

### 39.3 Enrollment and device access protocol
1. IT creates asset and assigned employee; approval for privileged device. Device downloaded signed installer from authorized channel/physical IT provisioning, validated publisher/digest, no public enrollment script. 
2. Standardization: OS image/updates, no shared admin, TPM/FileVault/BitLocker if supported, account lock/screens, managed browser config, validate allowed apps printer/scanner/Clefio; recovery keys escrow restricted IT, never Brain. Company-issued devices only. 
3. IT-issued one-time enrollment challenge, employee OIDC SSO/MFA; local agent generates device key and CSR, proof-of-possession; CA toolkit or approved native CA issues short lived corporate device cert. No automatic certificate on arbitrary self-enroll; operator approval and asset binding. 
4. Install CA trust and EAP-TLS profile, remote tunnel profile as selected; agent sends bounded signed posture; Core validates device lifecycle POLICY_PENDING → COMPLIANT or NONCOMPLIANT. Sign-in accepted only when identity ACTIVE, cert current, not revoked, policy ack current, required posture fresh, source verified. 
5. Heartbeat starting target 60s, restricted reads/critical writes require posture age ≤5m; exact values policy config and approved. No connection -> session/read blocked after lease expiry or earlier revocation. Local LAN can still reach Core if Internet down, but no cached permission if Core inaccessible. 
6. Policy rollout: DRAFT -> VALIDATED -> PILOT -> APPROVED -> ACTIVE, target cohort, tested recovery channel, signed manifest, apply native controls; report applied/failed/unsupported, rollout can pause or revert new approved revision. No unreviewed forced lockout or silently granting bypass. Device noncompliant restricted to remediation endpoint, not private data. 
7. Lost device/offboard: admin/CEO step-up, device lifecycle LOST/REVOKED, epoch exclusive tx, revoke cert/tunnel peer, network device disconnect where supported, revoke Keycloak sessions/refresh, stop SSE/run permits/file tokens, evidence of propagation. Device offline can't promise instant erase; if native MDM authorized remote corporate wipe exists, separate explicit approval and proof; no wipe of personal content. 
8. Repair/reimage: new cert/key, re-enroll after approval; old ID/cert tombstone, no reuse; reconcile pending operations and remove stale local artifacts safely. User can't override agent compliance via UI.
 
### 39.4 Network / VPN selection and routes
Implement one chosen primary remote path; retain local LAN path independent of Internet.
- Existing agreed Cloudflare Tunnel public site only to Store ingress; separate private application connector and Access/Cloudflare One client route if feature/plan/device/posture and local Keycloak SSO tested. Candidate primary under CGNAT because outbound-only; no arbitrary full LAN route. Access assertion+Core user and device auth required; per-service audience; not all-company network admin.
- Optional self-hosted WireGuard direct on supported router or host gateway when public UDP inbound/static/DDNS and firewall proven; per-device keys, individual /32 peer, limited internal app ingress, split tunnel, no default full network, no staff-to-staff link, no VPN peer to DB/SSH/IoT. Core app also checks user and device. Keep WireGuard private key on device; server revokes peer. Firewall ACL enforced independent of AllowedIPs; do not claim WireGuard alone AuthZ. If CGNAT blocks direct inbound and no approved relay, cannot deploy direct; use confirmed Cloudflare route, not invent second server.
- FreeRADIUS EAP-TLS for corporate Wi-Fi if router/AP/switch supports RADIUS VLANs, revocation enforcement; guest SSID no LAN/peer, IoT segment explicit NVR/print route. No shared staff Wi-Fi password as trusted perimeter. 
- Physical VLAN IDs v3 proposals remain; route matrix: MGMT→specific Admin UI/SSH only with privileged enrollment; STAFF/WG/PRIVATE→internal ingress HTTPS only plus approved printer gateway/DNS/NTP; GUEST→WAN DNS only; IoT→gateway/NVR only; DMZ→Core commerce narrow adapter HTTPS; CORE→ERP typed and owned PG; Brain→Core typed/own DB/inference; n8n→own DB/Core; no direct vendor ports. All other traffic denied both IPv4/IPv6; no broad subnet exposure via split tunnel, no lateral same VLAN (client isolation where supported). Verify actual firewall, ingress proxy trusted forwarded headers, local DNS and time, avoid exposing private IP through public route. 
- Egress separate network ACL and authenticated outbound adapter: provider host/domain/ports configured exact, DNS resolver allowlisted, no model/workflow arbitrary URL, no cloud metadata access, redirect disabled/validated, certificate verification. Cloudflare service privacy and approved data region validated; internal LAN mode never reroutes confidential data externally on outage.

### 39.5 DLP business layer + native controls
| Classification | Browser/PWA access | Export, download, print, share | Cloud/AI |
|---|---|---|---|
| PUBLIC | anonymous public site | normal public data | public allowed |
| INTERNAL | authenticated compliant device + row/field scope | default business document download only granted scoped purpose; no bulk; approved print gateway | local model; approved cloud transfer only |
| CONFIDENTIAL | scoped, managed compliant device; masked/minimized | default deny export, explicit request/approval per purpose/max rows/time/device, watermark and audit; USB/storage/cloud sync native route restrictions where verified | local Qwen only by default; redacted exception separate approved transfer |
| RESTRICTED | separate step-up sensitive view, no broad list/export; high assurance | deny by default; explicit exceptional dual control and secure delivery if policy permits; no personal USB, public shares, ordinary printing | no external provider; AI only specific approved scoped action, not privileged raw employee memory |
Policy file handling: file object in server encrypted store, download POST authorization and short single-use token; no static CDN ACL bypass. Server re-evaluates at open/stream; authorized export generates only whitelisted columns/rows, server masks, watermark employee/time/request id and checksum, CSV injection safety, audit. Browser no-store, prevent unmanaged browser access through device gate; use managed browser OS policies for downloads, cloud upload domains, clipboard/print where supported, no promise absolute screenshot/clipboard protection; enforce "no data leaves" by not serving restricted raw content/exports unless explicitly approved. Screen capture and photos residual risk; notify staff and review. No saving plaintext confidential data on disk except approved export/secure local workflow.
Windows: use supported App Control for Business allowlist (audit mode then enforce; AppLocker defense-in-depth if verified), signed application updates, standard user, BitLocker/Lock screen, native managed browser storage/USB/printing policies, firewall. Verify actual SKU/OS/GPO/MDM retention. macOS: FileVault, managed configuration profiles, Gatekeeper, approved app/profile deployment, supervision/MDM where external storage policy required (macOS 15+ for documented storage declarative config). Test on actual managed machines. Linux if present supported local policy/OS controls or restricted access; not silently equate. 
Controls not self-written kernel/rootkit. Agent records managed work device posture, not employee productivity via personal activity. If OS controls unsupported, classification requiring that control is blocked or approved limited view; no fake "DLP installed". 

### 39.6 Workstation failure and lifecycle matrix
| Condition | Device/perimeter | Core access / user UX | Recovery |
|---|---|---|---|
| New/unknown device | enrollment/remediation only | no business data; login shows enrollment help | IT verifies asset, issue cert |
| Policy pending | allow only policy download/heartbeat | business denied except approved limited enrolled read per policy | apply signed policy and verify |
| Compliant local | EAP or wired controlled route | usual role+scope, direct LAN TLS | normal |
| Compliant remote | selected private route only | SSO/MFA + current device check, no broad subnet | tunnel reconnect |
| Missing/expired posture | suppress privileged route/access | 403 DEVICE_NONCOMPLIANT / remediation, no cached grant | new valid evidence |
| VPN lost / internet down | remote unreachable; on-site LAN independent | local only if local Core available, shell banner, no offline writes | reconnect and query same idem op |
| Device cert expired/revoked | deny tunnel/Wi-Fi where enforced | revoke session, no new tool/export/command | IT approved new enrollment |
| Detected stolen/lost | revoke peer/cert + account policy | no data, stop/in-flight reconcile | incident and verified re-enroll |
| Policy update fails | quarantine or tested limited remediation | show revision/error, not grant on stale ack | pilot rollback approved version |
| Agent crash/stale | last-heartbeat timeout | deny restricted access, allowed only documented read exceptions | agent restart/IT support |
| Unauthorized export | server deny, no blob produced | explain permission request if appropriate, audit attempted | request scoped approval |
| Employee leaves | grant/device revoke and offboarding | close sessions/work agent sync, evidence preserved by retention | HR+IT review, reassign work |
 
### 39.7 New dependencies and integration decisions OS23–28 (candidate, not installed)
| ID | Component and role | Integration boundary / excluded parts | Evidence / gate |
|---|---|---|---|
| OS23 | WireGuard open-source VPN toolkit, optional direct route | upstream supported client/peer config, no own crypto/protocol, firewall/DNS and Core auth separate; no deploy if CGNAT/unsupported | actual network/router/client spike, keys/revoke/ACL, exact packages licenses |
| OS24 | Cloudflare One Client vendor service + cloudflared already OS09 | remote private route under supported plan, only approved endpoints, device posture and Keycloak check; not OSS, avoid two tunnels by default | official private network docs and actual contract/plan test, offline local path |
| OS25 | smallstep step-ca / approved existing CA toolkit candidate | per-device EAP/TLS certificate issue/renewal/revoke, separate admin key, protected offline root, verify FreeRADIUS revocation; not custom CA cryptography | upstream license/release/OCSP/CRL capability and actual device enrollment tests; if existing certified CA available reuse |
| OS26 | osquery (inventory/posture library/daemon candidate) | allowlisted predefined work device posture queries only, no arbitrary query from model/admin UI, no personal browser/keyboard history; minimal endpoint reporting | upstream release/licensing, verify native data quality, resource budget; optional if OS-native reports sufficient |
| OS27 | Fleet (open core/free/premium) candidate | existing MDM/device management interface only if confirmed feature tier and Apple/Windows enrollment prerequisites; requires MySQL and Redis-compatible cache plus TLS; do not deploy full stack on same PC without resource/feature ADR, prefer native policy staged rollout for initial release | official docs; conditional MDM service, not assumed free endpoint enforcement |
| OS28 | OS-native Windows App Control / BitLocker / managed policies, macOS FileVault/config profiles | existing platform functions, no copying proprietary code; auth through Core; no stealth agents | actual OS edition, supported management enrollment/supervision, pilot enforcement and recovery check |
Source references: https://developers.cloudflare.com/cloudflare-one/setup/replace-vpn/device-to-network/ ; https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/private-net/ ; https://www.wireguard.com/ ; https://github.com/smallstep/certificates ; https://github.com/osquery/osquery ; https://fleetdm.com/lp/open-source ; https://fleetdm.com/pricing ; https://learn.microsoft.com/windows/security/application-security/application-control/windows-defender-application-control/applocker/applocker-overview ; https://support.apple.com/guide/deployment/manage-filevault-with-device-management-dep0a2cb7686/web ; https://support.apple.com/en-euro/guide/deployment/dep2b9f009ed/web ; https://asvs.owasp.org/. Official platform docs checked; new candidate source file/commit and runtime licensing audit still mandatory before integration. Not remotely administering user's real devices now. 

## 40. Runtime state vector — что активно при каждом отказе

### 40.1 Independent axes (no global "green")
Core computes current capability snapshot using persisted state and fresh probes. Mode per subsystem not arbitrary boolean. Axes: identity health, device/session grant, PG/core, ERP read/write, catalog freshness, commerce, payment/provider, shipment, Brain model/run, n8n, channels, network, storage/backup, release/migration. Domain states defined in companion state registry, system modes below. 
Precedence for **new effects**: security revoked/quarantine/critical incident > maintenance/restore/pause > source authority unavailable/unknown > policy/feature disabled > permissions/approval/validation > normal. Existing confirmed facts immutable, unknown op reconciliation allowed only designated recovery role/job, not new effect. Identity Core down deny protected reads, public cached catalog optional scoped stale. Each endpoint checks current state at admission, commit (local), dispatch/resume (external); "green UI" cannot override. 
Capability DTO: `{capability_id,mode,allowed_actions,reason_code,source_version,checked_at,expires_at,affected_scope,operation_ref?}`; display reason if authorized, flag evaluation explains version, no secret. Freshness TTL can be tuned but cannot imply ERP quote/reserve is confirmed from projection. 
Proposed probes: Core/PG readiness 10–15s, ERP connectivity+capability 30s (read-only test), payment/connector circuit triggered by actual errors with bounded half-open, queue lag and backup age metrics, device heartbeat as §39. Distinguish liveness vs readiness vs business capability — one ERP failure must not restart all Core services. No destructive probe. Every probe observed_at/received_at; stale health UNKNOWN. 

| Runtime mode / condition | Internal CRM/tasks | ERP order/reserve/post | Public storefront | Payment | Brain & n8n | Security/ops |
|---|---|---|---|---|---|---|
| NORMAL all ready | granted full | confirmed typed operations | browse/checkout enabled | selected enabled methods | queue bounded, approved run/workflow | usual |
| Internet WAN down | LAN local works if KC/Core/DB | native 1С if local | inaccessible externally; LAN read if configured | remote providers disabled, pending verify; approved manual terms only | local model works, Telegram/n8n external steps pending, Core jobs local | LAN recovery, no cloud fallback |
| Core/PG unavailable | no protected mutation/read without current grants | native standalone 1С if independent/allowed; later sync | cached PUBLIC read only, checkout off | no new intents, provider callbacks may retry; reconcile when restore | no Core tool/approval, terminate protected sync | restore/monitor only |
| IAM/permission epoch unavailable | deny new protected login/actions; public only | no Core commands; native ERP separate authorized | public catalog only, customer checkout if Core verifies own guest+policy independent of staff IAM; otherwise pause | no protected administrative action | no delegated run/new tickets | privileged recovery via approved break-glass only |
| ERP read unavailable/stale | CRM/tasks local, catalog stale label | no authoritative new quote/reserve/transfer | browse last public version w timestamp, checkout off unless revalidation actual ERP succeeds | no new stock-linked capture; existing provider callbacks record/reconcile | evidence-aware abstain, workflows pending | investigate |
| ERP write unavailable, read ready | reads allowed with provenance | no new reserve/ship/post; pending/UNKNOWN existing | browse; checkout disabled or accepted only explicit pending request not purchase | verified fact recorded, posting pending; no false success | optional read AI, no ERP writes | reconcile same op |
| payment provider unavailable | CRM order status clear | reservations maintained according to authoritative policy | browse; alternate approved method only if no unresolved prior attempt | no new provider effects, UNKNOWN by op | workflow wait, no blind new charge | Finance reconcile |
| Medusa/bridge unavailable | internal sales/CRM works | native/Core sales continue | store unavailable/read-only if safe; no duplicate reserve from mapping error | Core existing payment outcomes verified | project/retry later | mapping reconcile |
| Brain/inference unavailable | full manual functions | unchanged | no public assistant; store works | unchanged | AI status offline, deterministic workflows/core manual; no automatic confidential cloud | resource isolate |
| n8n unavailable | Core manual + scheduler persists | Core authoritative | store works directly via Core | callback/ERP direct preserved | workflow paused/queued, durable outbox retained | recover and replay |
| Telegram/WhatsApp/marketplace unavailable | CRM manual or confirmed local interactions | other enabled channels unchanged | normal independent | normal | pending notifications/pilot sync, cursor not advance on loss | alert and reconcile |
| Device/user revoked | deny rights, scope | no new delegated permit; in-flight may confirm fact | public anonymous only | no new delegated refund etc | stop future tickets, reconcile in-flight | revoke and audit |
| Disk pressure | reads allowed safe; block huge imports/export | critical commits only if persistence safe; critical full -> stop writes | checkout off if durable intent unavailable | no new effects without ledger persistence | pause background/AI caches/files | alert, remediate never delete pending |
| Backup too old | alert and approved grace window | if RPO policy threshold hard fail -> pause high-risk new effects | policy-controlled maintenance | reconcile only if required | low-risk jobs pause | backup/restore evidence |
| Migration/restore | maintenance no new protected writes, authorized verify | native ERP governed by cutover writer rule; compare external truth | maintenance/public stale only | new effects disabled, incoming facts preserved if safe/retry callback | stop new runs/workflows | reconciliation, reapply revocations then staged re-open |
| Critical security incident | scope/all affected quarantine | stop new effects in affected scope | close affected ingress | deny new payments/refunds, status only for recovery | stop tools/workflow | evidence/contain/restore, human release |
| UPS low / host failure | graceful drain if possible; entire PC down if failure | if 1С same host unavailable too, no HA | down | provider independent external status unknown, recover | shutdown | restore on clean target, RTO measured |

Multiple failures combine intersection of permitted actions, not fallback to weakest mode. If health state unknown, fail closed for effects, mark stale for safe public reads. Notification/alert transport failure never changes business state. Existing outbox events persisted, no new uncommitted side effect. 
Global kill switches: public checkout, provider methods individually, ERP adapter writes, background AI, all AI tools, workflows individual/all, external exports, remote access, connectors. Managed by explicit privileged human/incident policy, versioned, audit, no AI self-unpause. Pause not undo. Recovery requires verify current source versions/operation state, replay safe IDs, compare and sign before changing flag.

## 41. Stable action, event and job contracts (project design)
Companion contract/state registries are normative logical targets. All state changes are in owner DB; read ports return only allowed fields. Canonical API conventions §33; implementation generates strict OpenAPI/AsyncAPI JSON/YAML and code contracts in G2, not duplicated endpoints. If command has existing route from v3, map to same operation ID rather than add aliases. External 1С/vendor schemas are adapter translations validated on actual capabilities; never invent vendor endpoints. 
### 41.1 Commands/read models
Every command registry entry includes stable action_id, module, method/path, actor/scope, required object/args, authority, state guard, effect and event, success/denial/unknown. Internal Java call uses named typed interface; REST for boundary. API responses minimal safe DTO (id/version/operation ref/status), no raw ORM. Field masks applied to read and AI. T1 local actions or T4 external command intent. DTO types use fixed decimal strings, ISO UTC, immutable UUID refs; required/nullable fields explicit in machine registry, path param not trusted identity. Do not send grant object from client or user_id as authority. Per-route schema limit lengths/counts; no unrestricted SQL/filter expression. 
### 41.2 Canonical business events and internal schedulers
Outbox minimal entity ref/version, T2/T3 exact semantics §29; events only post commit, external facts only after verified source. Event registry consumer accepts matching schema and actor/service scope; unknown type/version DLQ (not lost), snapshot gap reload source. Scheduler owns cadence in Core, n8n consumes trigger tickets only; no duplicate periodic jobs. Non-user triggers:
- `JOB01` ERP delta sync every configured interval; cursor+source_version, skip if lease not acquired; full reconcile nightly/window; trigger WF01/20.
- `JOB02` reservation expiry scan every proposed 15–30s (authority time from server), unique(reserve,expiry,version); recheck verified payment/native protection, T4 release; WF03.
- `JOB03` payment status reconcile UNKNOWN/verified unposted, bounded backoff, unique op; no duplicate charge; WF05/06.
- `JOB04` task SLA/recurrence, calendar+occurrence key, due status recheck; WF08–10.
- `JOB05` shortage rule from committed latest snapshot + rule window; WF04; no supplier order automatically.
- `JOB06` periodic report/KPI period+policy/version; WF12; deterministic even if model down.
- `JOB07` membership/grant/device expiry and posture check, revoke new permits, notify IT only scoped; no disable user based on AI content.
- `JOB08` document parsers and knowledge review/reindex/revoke lineage; WF13/19.
- `JOB09` outbox claim, lease redispatch, DLQ, operation reconciliation, system incidents; WF15/16.
- `JOB10` backup/wal/archive manifest check, restore drills, disk pressure alerts; WF18.
- `JOB11` marketplace per seller cursor and WhatsApp approved pilot reminders; WF14/17 only enabled.
- `JOB12` Brain background anomaly and workload scan, scope/window/dedup, deterministic rules first, pause on pressure; no autonomous risk R3.
- `JOB13` endpoint policy rollout/ack/cert renewal/compliance health; authorized device enrolled; no arbitrary device script.
- `JOB14` export token expiry and document artifact cleanup per approved retention/hold; revoke immediately on grant change, remove safely on policy.
- `JOB15` release readiness/health monitoring, telemetry, security verification probes, alert dedup; no autonomous release activation.
Each schedule uses durable occurrence id and lease/fence, UTC execution/business calendar conversion; downtime catch-up bounded with policy, no flood. If missed historical event, replay or reconcile from watermark, don't fabricate observed timestamp. Clock skew alert (NTP); local schedule deadlines never inferred from agent. 
### 41.3 Storage contract extensions
Workplace objects in business_db separate schema/runtime access owner; encrypted artifacts server file store and metadata, no unrestricted download link. Existing §28.4/28.5 records and migrations preserved; add group M13 endpoint devices/enrollment/cert/posture/policy; M14 export request/token/artifact/revocation; M15 service_capability/health_observation/feature_revision and job_occurrence; unique scope+version/nonce/op, version CAS, FK local, TTL only disposable receipts/tokens not audit. Source logs redacted and retention approved; DB row-level access server-authorized. 
Implementing exact DDL by Flyway after staging pin, not create database on current machine. Test migration clean, upgrade, rollback-safe, no cross-DB transaction. Risk of outbox deadlock: priority lock order scoped and deterministic, queue leasing separate from domain transactions. 


## 42. Дополнительные многоэтапные сценарии SC78–SC94 (v4)

### SC78 — Управляемый ноутбук: enrollment, SSO, cert и Workbench
Трассировка: FN15, FN18; WPK01, WPK02, WPK03, SEC01, SEC04, SC01, SC02.
- Вход: компанией выданное устройство, IT inventory/employee ID, установленная поддерживаемая ОС, корпоративная политика.
- Шаги: 1) IT создаёт NEW asset и scoped invitation; 2) проверяет signed installer/managed browser profile и стандартный account; 3) employee SSO+MFA и одноразовый challenge, agent локально генерирует device key и CSR; 4) Core validates asset/proof, IT approves, supported CA issues cert, token consumes once; 5) install EAP/private-route config, native policy, visible agent tray; 6) send signed posture metrics and receipt; 7) Core device COMPLIANT only actual evidence, actor ACTIVE; 8) Dashboard PWA and Clefio corporate login with same scoped identity; no local secret from LLM.
- Исключения: forged/replayed nonce, wrong employee/asset, unsigned installer, unsupported OS, bad cert, partial policy failure -> reject/quarantine; no business data before compliant. Issuance timeout queries same enrollment/op, no parallel duplicate cert. Personal device limited.
- Приёмка: fresh Windows and Mac test, legit employee and device login, unauthorized device denied, exact enrollment op id, audit evidence and private key never uploaded.

### SC79 — Endpoint policy update, pilot, rollback and no-user rollout
Трассировка: FN15, FN24; WPK03, WPK04, WPK10, SEC03, OPS08.
- Вход: authorized IT/operator draft policy version, enrolled device cohorts, OS-specific supported controls.
- Шаги: 1) validate schema/compatibility and impact; 2) pilot one Windows/Mac test device in audit mode, validate app/disk/browser/USB/print rules; 3) review results and rollback/remediation path, human step-up approve exact hash; 4) activate version and cohort; 5) JOB13 pushes signed policy ref, their agent verifies and applies only named supported native policy operations; 6) heartbeat posts ack/error and actual compliance evidence; 7) if failed/unsupported, Core noncompliant or restricted remediation, no broader fallback; 8) IT pauses rollout and publishes prior approved config as new revision after review; no destructive reimage without distinct request.
- Исключения: compromised/stale manifest, version downgrade, agent unavailable, restart midway, OS control not supported, loss of admin access; stop cohort, restore tested emergency path audit. 
- Приёмка: policy rollback and retry stable, no mass lockout, required posture verified not claimed on acknowledgment alone, any denied unauthorized OS policy action.

### SC80 — Device revoke, malicious session reuse, replacement and offboarding
Трассировка: FN10, FN15, FN18; WPK02, WPK03, WPK04, SEC04, SEC09.
- Вход: lost device report or HR exit, IT/CEO scoped grant, device ID, current session and network peer refs.
- Шаги: 1) verify identity/device, incident and step-up; 2) T1 revoke exclusive actor/device epoch, freeze future grants/export tokens/tickets, audit/outbox; 3) revoke Keycloak sessions, CA cert/private tunnel peer and EAP session via actual hardware support; 4) close SSE, cancel pending AI/workflow steps, reconcile any sent provider/ERP effects; 5) if online agent safe remediation, if offline label pending, no false remote wipe; 6) HR task transfer, retention lawful; 7) replacement device new distinct key/cert/enrollment SC78, old key permanently denied.
- Исключения: old refresh token, cloned identifier, direct LAN/VPN route, cached exported token, network down during revoke; app epoch denies new effect despite delayed network propagation. Already viewed/issued external effect cannot be clawed back.
- Приёмка: revoked device from remote and office cannot read/execute; revoked employee cannot access new device until authorized grant; separate sensitive remediation evidence and audit.

### SC81 — Local Wi-Fi and remote VPN without exposing infrastructure
Трассировка: FN15; WPK05, WPK06, WPK09, OPS02, OPS03, SEC02, SEC06, SEC10, SC60.
- Вход: actual router/AP/switch, verified CA, approved private route option; no assumption public IP.
- Шаги: 1) inventory network support, choose Cloudflare One route under CGNAT or direct WireGuard if reachable per §39.4; 2) set physical VLAN/ACL, EAP-TLS profile, per-device peer/client; 3) device authenticate network then Core separately SSO/MFA+device posture; 4) only internal HTTPS ingress to permitted apps; 5) guest/IoT isolation, public store origin only; 6) test lateral and IPv6 paths, route DNS and forwarded header trust; 7) disconnect WAN -> LAN internal route works if services up, remote fail explicit.
- Исключения: split tunnel misconfig, fake forwarded IP, guest direct app route, expired cert, remote private app binding, router unsupported RADIUS VLAN, CGNAT; no fallback shared credentials or public PG port. 
- Приёмка: packet matrix actual allowed/denied, peer revoke test, on-site offline test, no staff access to DB/SSH/IoT/private agent.

### SC82 — File request: controlled export/download, classification and approval
Трассировка: FN01, FN08, FN14, FN15, FN16; WPK07, WPK08, SEC07, SEC09, FIN02, AI14.
- Вход: employee attempts export report, document or customer data, device compliant, classification/fields/rows/purpose.
- Шаги: 1) Core current actor, device, object, source version and data category; 2) public normal, internal allowed scope/rate, confidential/restricted default deny or request exact scoped approval; 3) review purpose/field whitelist/max rows/format/expiry, independent step-up if required; 4) T1 approval and export job, no broad raw query; 5) safe report generation in server file store, mask, watermark, checksum, CSV formula safety; 6) READY single-use token bound to actor/device/epoch/version, serve only exact authorized bytes; 7) audit consumption/delivery attempt, retention cleanup JOB14.
- Исключения: IDOR token use by other device, stale grant, repeated token, partial stream, unauthorized print/bulk export, ARK revoked data; deny, no artifact served, new token only reauthorize exact request policy. No guarantee user cannot take photo.
- Приёмка: restricted export denied absent approval; forged client field mask cannot leak margin; approved artifact exact rows and watermark; revoked token denied; server logs access.

### SC83 — DLP remediation, egress and unmanaged client
Трассировка: FN15, FN18, FN24; WPK04, WPK06, WPK07, WPK08, SEC07, SEC10.
- Вход: staff managed device, attempted unapproved app execution/cloud sync/removable drive/print or untrusted browser and sensitive data access.
- Шаги: 1) native OS policy enforces actual approved restriction where supported; 2) managed browser and gateway restrict work endpoints/egress, outbound Core adapter only allowlist; 3) device posture reports compliant/noncompliant only work policy metrics; 4) Core denies restricted data if required control absent; 5) attempted export logged with scoped reason, not personal traffic dump; 6) IT investigates/remediates; 7) if legitimate business need request exception limited scope/time and approval, not broad bypass.
- Исключения: third-party sync unsupported detection, clipboard/screenshot bypass risk, macOS unsupervised/Windows unsupported SKU, local admin malware; do not claim perfect DLP, access restricted until proof; remote rendered restricted view optional future ADR.
- Приёмка: forbidden native app/download policy tested on actual test device, allow legitimate Clefio/printer, protected server data cannot be fetched unmanaged, no covert tracking/personal chat access.

### SC84 — Automatic dependency outage and system mode recomputation (no-user)
Трассировка: FN15, FN17, FN18, FN20; OPS07, OPS09, DATA04, QA04, QA08.
- Вход: readiness probes, outbox age, source freshness, provider error series, policy thresholds and previous capability version.
- Шаги: 1) JOB15 observes typed health result, source/observed/received timestamps; 2) dedup and update capability mode authorized deterministic rule; 3) Core computes intersection of allowed actions by dependency; disable new risky command admission/dispatch, leave safe unaffected modules; 4) existing external op status preserved UNKNOWN or pending; 5) emit incident and safe alert; 6) half-open safe probe/status lookup after backoff; 7) after recovery verify external refs/delta and current grants, human release where high risk.
- Исключения: false green, stale probe, flapping, mutual cascading failures, retry storm; hysteresis and queue budget, no global restart; fail closed for irreversible effects. 
- Приёмка: kill ERP, PG, GPU, n8n/Medusa, network independently and multiple failures; verify §40 matrix paths, no duplicate/missing effects, honest UX.

### SC85 — Future capability onboarding / JIT extension with no live side effects
Трассировка: FN12, FN17, FN18, FN22, FN24; FND06, MKT01, WEB07, PAY07, COM06, OPS09, QA15.
- Вход: new provider/integration or future feature request (e.g. VIN fitment, marketplace, local voice, extra warehouse, MDM, second payment provider).
- Шаги: 1) catalog capability DISABLED with owner, typed port descriptor and known unknowns; 2) approve source/merchant/license/region/hardware access, probe sandbox/read-only; 3) map external DTO to stable Core (exact IDs, idempotency, authority, failure), test mocked then actual sandbox; 4) register permission/data/egress/migration and current SLA, verify contract version; 5) dry run/pilot scoped with feature flag; 6) document negative/concurrency/rollback and evidence; 7) enable only owner/gate approval, capability epoch increments; 8) unsafe or unsupported block with explicit manual alternative.
- Исключения: third-party schema changed, 429, license no API, incomplete docs, unverified product fitment, unknown identity/region -> BLOCKED or DEGRADED, never fabricate success or expand grant.
- Приёмка: new capability off by default, unauthorized integration request denied; compatible fixture and rollback preserve previously confirmed source facts.

### SC86 — Safe release activation, update, rollback and schema compatibility (no-user)
Трассировка: FN15, FN24; FND04, QA10, QA12, QA15, OPS08, OPS10.
- Вход: signed artifact/digest + SBOM and version map, approved change window, backup/restore and current external operations.
- Шаги: 1) validate CI and license/security tests, stage exact versions; 2) prove startup/readiness, migration compatibility/expand-contract, check source writer freeze; 3) maintenance close new effect permits, drain local work to durable state; 4) approved backup and external pending snapshot; 5) run migrations with dedicated role, smoke tests and current identity; 6) canary only safe approved channel/scope, verify source result; 7) human go-live, monitor alert/lag; 8) if fail pause, record effects, choose compatible artifact rollback or forward fix, reconcile external state, re-run relevant gates.
- Исключения: DB partially migrated, old client incompatible schema, provider callback arrives maintenance, revoked token in restored backup, rollback would lose paid order; no naive data rewind, preserve authoritative fact.
- Приёмка: release canary, rejected upgrade with no lost operation, restored auth fences, exact evidence artifacts.

### SC87 — No-user certificate expiry, posture aging, session refresh
Трассировка: FN15; WPK02, WPK03, WPK05, SEC04, OPS07.
- Вход: scheduled JOB07/13, server time and last signed device receipt, cert expiry and policy threshold.
- Шаги: 1) scan due expiry with paged cursor and lease; 2) valid enrolled device renews through proof-of-possession and Core check, current cert still allowed only policy; 3) expired/unverified posture -> NONCOMPLIANT, session/permit deny; 4) notify IT/user remediation route; 5) fresh cert/receipt applies after current grant/epoch; 6) old cert/ticket rejected, audit.
- Исключения: clock skew, CA unavailable, duplicate renewal, revoked while renew pending, stale receipt replay; no extending trust on client timestamp or mailbox notification.
- Приёмка: expiry under active SSE and AI wait; revocation prevails renew, no new export token; native Wi-Fi/VPN denial measured.

### SC88 — No-user synchronization and event poison quarantine
Трассировка: FN12, FN18, FN20; DATA04, DATA07, ERP04, WEB11, AUT04, QA04.
- Вход: duplicated/reordered event, absent source sequence, incompatible schema, stalled consumer, poison payload.
- Шаги: 1) consumer validates authenticated envelope/schema/hash; 2) inbox insert+projection or durable intent; 3) versioned snapshot ignores old, gap fetch authoritative state; noncommuting delta waits/reconcile; 4) unsupported version/hash mismatch DLQ+incident, no arbitrary code; 5) operator checks redacted evidence/deploys compatible consumer; 6) redrive same immutable delivery ID; 7) reconcile counts and watermark.
- Исключения: lost ACK after commit, stale fence, source not reachable, killed worker, target retired; don't advance cursor before commit, no deleting events to silence alert.
- Приёмка: v12/v11 and gap, duplicate 100 deliveries, old lease unable to ack, critical effect once as logical assertion, poison case visible.

### SC89 — No-user retention, archive, backup expiry and restore reapply
Трассировка: FN14, FN15, FN24; WPK08, AI12, AI14, SEC07, OPS04, QA09, QA15.
- Вход: approved lawful data category policy version, retention window, legal hold, source lineage and encrypted backups.
- Шаги: 1) JOB14 identifies expired objects/tokens/chunks/exports under policy; 2) check legal hold, authority and current revision; 3) mark denied/tombstone immediately, invalidate caches/facts; 4) delete or archive approved data/manifest, preserve required audit; 5) backup expires per separate immutable retention; 6) restore on isolated host reapply tombstones/grants/current policy before access, verify results; 7) report categories and evidence, no raw personal data in report.
- Исключения: hold added concurrently, missing lawful policy, restore older version, failure deleting artifact, unknown archive key; no destructive guessed deletion or post-restore regrant.
- Приёмка: fresh and restored views deny revoked source, expired token not reusable, approved hold preserves required evidence.

### SC90 — Planned maintenance and interrupted operator action
Трассировка: FN15, FN17, FN18; OPS09, OPS10, QA12, QA15, DATA07.
- Вход: operator starts valid checkout/ERP/AI task just before maintenance, active user SSE and remote session.
- Шаги: 1) maintenance flag and effect fence commit; 2) new effects blocked, existing accepted intent remains durable; 3) workers drain leases/record UNKNOWN for sent uncertain op; 4) UI displays maintenance/pending and same op ID, no automatic new key; 5) background callbacks safely durable if owner DB up, else provider retry and reconcile; 6) after restart reconcile and recheck grants/version; 7) approved reopening/canary.
- Исключения: browser offline/closed, abort mid-transaction, payment callback grace, stopped n8n, stale token: command outcome based on DB/source, not frontend; scope deny rechecked after recovery.
- Приёмка: interruption before/after commit, no duplicate reservation/payment, manual work unaffected where permitted.

### SC91 — Repeated, conflicting and hostile API request (user/no-user)
Трассировка: FN15, FN17, FN18, FN20; DATA02, DATA06, SEC03, QA05, QA15.
- Вход: same actor or attacker with tampered object ID/expected version/JSON, repeated network retry or callback, stale access and device status.
- Шаги: 1) authenticate issuer/audience/device/service and rate/size; 2) strict schema and field allowlist, normalize canonical payload; 3) current object/field/state and approval scope; 4) T1 same key same hash returns authorized saved result, new hash conflict 409; 5) lock/version check, either commit effect+event+audit or rollback; 6) caller gets safe error and correlation_id, no enumeration; 7) attempts monitored by authorized security.
- Исключения: BOLA, wrong realm, CSRF, user-supplied role, malicious filter/URL, stale epoch during dispatch, 40P01 retry; no retry blind provider calls.
- Приёмка: exact expected 401/403/404/409/422/429 and no state mutation for invalid request, controlled retry for true local conflict.

### SC92 — Bootstrapping new company domain/warehouse and feature configuration
Трассировка: FN06, FN07, FN24; FND07, OPS09, ERP01, ERP09, QA15.
- Вход: CEO approved new warehouse/channel/department or rule scope, actual 1С IDs and permission templates.
- Шаги: 1) capability registered DISABLED; 2) validate native metadata/units/price mapping and authority, test source fixture; 3) create scoped reference mapping, grants and role templates no implicit access; 4) import read projection and reconcile, dry run business scenarios affected; 5) authorized feature version and limited pilot; 6) confirm native stock lock and privacy, activate; 7) monitor and revert flag/reconcile if failed.
- Исключения: duplicate warehouse ID, missing native item, unsupported transfer, stale company policy, unauthorized cross-dept query; no hardcoded single warehouse or guessed mapping.
- Приёмка: 1–2 warehouses current and extensible new mapped warehouse, scope separation, no double allocation; migration JIT safe.

### SC93 — Channel/AI cloud fallback data policy
Трассировка: FN14, FN18, FN19, FN21; AI07, AI08, AI13, INF02, SEC07, QA06.
- Вход: Qwen unavailable, employee has personal Clefio subscription and authorized corporate workspace, content classification.
- Шаги: 1) Core detects unavailable runtime and presents queue/manual/approved cloud channel choices; 2) user chooses separate personal Clefio outside corporation or approved scoped corporate route; 3) for corporate route evaluate vendor capability/region/consent, minimize/redact and source ACL, deny restricted class; 4) use Core-owned tool permits regardless of model provider, capture only approved work transcript and sync; 5) if external route not approved, no corporate context transfer, deterministic manual action remains; 6) restore local runtime, same session/operation IDs no duplicates.
- Исключения: user brings arbitrary API key/MCP, fails provider auth, cloud transcript sync gap, secret prompt asks export; explicit provider error, deny unauthorized data egress, not silently send all memory.
- Приёмка: no confidential transfer by default, authorized route test and coverage label, cloud fallback cannot bypass Core approval.

### SC94 — No-user operational queue saturation and priority under fault
Трассировка: FN15, FN18, FN20; INF02, DATA04, OPS07, OPS09, QA08, QA15.
- Вход: mixed load AI users, parser/import jobs, critical ERP/payment callbacks and outbox lag, resource pressure policy.
- Шаги: 1) observe bounded queue and resource/time metrics; 2) reserve Core/ERP pools, pause inference background/OCR/import and noncritical workflows; 3) admit verified provider callback/operation status durable first, use limits; 4) return 429+retry-after for unaccepted new work, 202 for accepted durable; 5) no infinite retry, DLQ on exhausted/permanent; 6) fair resume low-risk jobs after hysteresis, same cursors and leases; 7) alert with measured lag and stage.
- Исключения: DB connection exhaustion, OOM, disk full, timeout storms, downstream unavailable; if cannot persist safe operation no external effect, stop checkout; preserve pending intents and backups.
- Приёмка: target PC soak with fault injection; no priority starvation of critical work, no data loss, observed actual performance rather than claim 800 tok/s.

## 43. State/action registry (normative)

State identifiers are domain-specific. Initial/terminal and permitted edges below; any omitted edge denied with 409 after authorization. An explicitly listed authorized reopening is permitted even if state is a normal lifecycle terminal. Multiple targets are determined only by actual evidence and guards. Never transition based on model text. Field/version locks as §§28–31.

### device — workplace
States: NEW, ENROLL_PENDING, POLICY_PENDING, COMPLIANT, NONCOMPLIANT, QUARANTINED, LOST, REVOKED. Initial: NEW. Normal terminal: REVOKED. Scenarios: SC01, SC02, SC03, SC60, SC78, SC79, SC80, SC81.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NEW | start_enroll | ENROLL_PENDING | IT + SSO employee; asset and nonce current | device.enrollment_requested |
| ENROLL_PENDING | issue_cert | POLICY_PENDING | CA confirms unique device certificate and proof of possession | device.cert_issued |
| POLICY_PENDING, NONCOMPLIANT, COMPLIANT | evaluate_pass | COMPLIANT | verified current native policy receipt and fresh posture all required controls | device.compliant |
| POLICY_PENDING, COMPLIANT, NONCOMPLIANT | evaluate_fail | NONCOMPLIANT | missing/unsupported/stale requirement; fence restricted access | device.noncompliant |
| ENROLL_PENDING, POLICY_PENDING, COMPLIANT, NONCOMPLIANT | quarantine | QUARANTINED | security grant/incident, revoke protected session | device.quarantined |
| COMPLIANT, POLICY_PENDING, NONCOMPLIANT, QUARANTINED | report_lost | LOST | authorized IT incident; revoke device epoch and cert/peer | device.lost |
| QUARANTINED | remediate | POLICY_PENDING | authorized IT approves tested remediation; current cert valid | device.remediation_started |
| NEW, ENROLL_PENDING, POLICY_PENDING, COMPLIANT, NONCOMPLIANT, QUARANTINED, LOST | revoke | REVOKED | authorized IT/expiry/offboard; irreversible old device identity, new enrollment if returned | device.revoked |

### policy_revision — settings
States: DRAFT, VALIDATED, PILOT, APPROVED, ACTIVE, SUPERSEDED, REJECTED. Initial: DRAFT. Normal terminal: SUPERSEDED, REJECTED. Scenarios: SC04, SC79.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | validate | VALIDATED | schema, scope and rules complete; fixture validation no effects | policy.validated |
| VALIDATED | pilot | PILOT | isolated pilot only, approved cohort/rollback | policy.pilot_started |
| VALIDATED, PILOT | approve | APPROVED | independent authorized reviewer, exact hash/version and test evidence | policy.approved |
| APPROVED | activate | ACTIVE | effective time, gates, policy epoch lock; supersede old version atomically | policies.activated |
| ACTIVE | supersede | SUPERSEDED | new approved revision atomically active | policy.superseded |
| DRAFT, VALIDATED, PILOT, APPROVED | reject | REJECTED | authorized decision logged; no live effect | policy.rejected |

### export — workplace
States: REQUESTED, APPROVED, PREPARING, READY, CONSUMED, EXPIRED, REVOKED, FAILED. Initial: REQUESTED. Normal terminal: CONSUMED, EXPIRED, REVOKED. Scenarios: SC44, SC82, SC83.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| REQUESTED | approve | APPROVED | current device and field scope, classification allows, exact query+approval required | export.approved |
| APPROVED | prepare | PREPARING | recheck current grant and max rows/columns; job lease | export.preparing |
| PREPARING | publish | READY | safe encrypted artifact, watermark checksum, no static URL | export.ready |
| READY | consume | CONSUMED | same actor/device/epoch and unexpired single-use token; record delivery attempt | export.consumed |
| REQUESTED, APPROVED, PREPARING, READY | expire | EXPIRED | server expiry time; deny token | export.expired |
| REQUESTED, APPROVED, PREPARING, READY, FAILED | revoke | REVOKED | grant/device/policy revoke or approved cancel; no further access | export.revoked |
| PREPARING, READY | fail | FAILED | parser/storage/network failure; no accessible artifact | export.failed |
| FAILED | retry | APPROVED | same approved request/hash still valid, no extra scope; reauthorize, new artifact operation | export.retry_requested |

### lead — crm
States: NEW, QUALIFIED, QUOTED, WON, LOST. Initial: NEW. Normal terminal: WON, LOST. Scenarios: SC10, SC11, SC15.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NEW | qualify | QUALIFIED | assigned sales; recorded demand/contact/owner | crm.lead_changed |
| QUALIFIED | quote | QUOTED | accepted current quote ref and price proof | crm.lead_changed |
| QUOTED | revise | QUOTED | new quote revision; no old consent reuse | crm.lead_changed |
| QUOTED | win | WON | linked confirmed order from Core/ERP | crm.lead_changed |
| NEW, QUALIFIED, QUOTED | lose | LOST | human reason; no confirmed order silently canceled | crm.lead_changed |

### ticket — crm
States: OPEN, ASSIGNED, WAITING, RESOLVED, CLOSED, REOPENED. Initial: OPEN. Normal terminal: CLOSED. Scenarios: SC31.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| OPEN, REOPENED | assign | ASSIGNED | eligible assignee scope and expected version | support.ticket_changed |
| ASSIGNED | wait | WAITING | reason + permitted SLA pause policy, customer/supplier response needed | support.ticket_changed |
| WAITING | resume | ASSIGNED | verified response or scheduled review; resume SLA per calendar | support.ticket_changed |
| ASSIGNED, WAITING | resolve | RESOLVED | authorized owner evidence, outcome code | support.ticket_changed |
| RESOLVED | close | CLOSED | closure policy/reviewer, no open critical blocker | support.ticket_changed |
| RESOLVED, CLOSED | reopen | REOPENED | new reason, preserve prior history, reassign | support.ticket_changed |

### quote — sales
States: DRAFT, OFFERED, ACCEPTED, SUPERSEDED, EXPIRED, WITHDRAWN. Initial: DRAFT. Normal terminal: SUPERSEDED, EXPIRED, WITHDRAWN. Scenarios: SC11, SC12, SC13, SC18.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | offer | OFFERED | approved current price/tax/discount/validity; immutable revision | quote.offered |
| OFFERED | accept | ACCEPTED | customer consent exact version, not expired/current rule | quote.accepted |
| DRAFT, OFFERED, ACCEPTED | replace | SUPERSEDED | new version after repricing; no modification of original | quote.repriced |
| OFFERED, ACCEPTED | expire | EXPIRED | server expiry and no applicable finalization; historical record preserved | quote.expired |
| DRAFT, OFFERED, ACCEPTED | withdraw | WITHDRAWN | authorized reason; existing order independent | quote.withdrawn |

### order_commercial — sales
States: DRAFT, ACCEPTED, CANCEL_REQUESTED, CANCELLED, COMPLETED. Initial: DRAFT. Normal terminal: CANCELLED, COMPLETED. Scenarios: SC13, SC14, SC15, SC18, SC24, SC25.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | accept_order | ACCEPTED | quote consent, term and Core validation; do not claim reserve yet | order.accepted |
| DRAFT, ACCEPTED | request_cancel | CANCEL_REQUESTED | owner/sales; stop new shipment/payment permits, reconcile in-flight | order.cancel_requested |
| CANCEL_REQUESTED | confirm_cancel | CANCELLED | confirmed final unconsumed allocation release, shipped qty separately returned if relevant; refunds may remain separate | order.cancelled |
| ACCEPTED | complete | COMPLETED | all qty disposed, verified obligations/accounting and no unresolved operation; closure predicate §33.4 | order.completed |

### reservation — inventory
States: NOT_REQUESTED, PENDING, CONFIRMED, PARTIAL, RELEASE_PENDING, RELEASED, EXPIRED, REJECTED, UNKNOWN. Initial: NOT_REQUESTED. Normal terminal: RELEASED, EXPIRED, REJECTED. Scenarios: SC15, SC16, SC18, SC24, SC27.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NOT_REQUESTED | request | PENDING | accepted quote/order + same id; 1C capability enabled | order.reservation_requested |
| PENDING, UNKNOWN | confirm_full | CONFIRMED | verified native operation result full qty/ref/expiry; not from snapshot | reservation.changed |
| PENDING, UNKNOWN | confirm_partial | PARTIAL | verified native partial and explicit policy + customer consent; otherwise reconcile | reservation.changed |
| PENDING, UNKNOWN | reject | REJECTED | definitive native reject/no allocation | order.rejected |
| PENDING, RELEASE_PENDING | ambiguous | UNKNOWN | timeout/disconnect no definitive outcome; preserve operation ref/subtype | integration.failed |
| CONFIRMED, PARTIAL | extend | CONFIRMED, PARTIAL | same state as prior confirmed full/partial; only actual native extension confirmed, version and expiry changed | reservation.extended |
| CONFIRMED, PARTIAL | request_release | RELEASE_PENDING | unconsumed qty; no protected paid reserve; approved cancel/expiry | reservation.release_requested |
| RELEASE_PENDING, UNKNOWN | confirm_release | RELEASED | native release confirmed for remaining qty; not proof refund | reservation.changed |
| RELEASE_PENDING, UNKNOWN | confirm_expiry | EXPIRED | native expiry confirmed; no release of paid/consumed qty | reservation.changed |

### payment_axis — payments
States: NOT_REQUIRED, PENDING, PARTIALLY_VERIFIED, VERIFIED, REFUND_PENDING, REFUNDED, UNKNOWN. Initial: NOT_REQUIRED. Normal terminal: REFUNDED. Scenarios: SC19, SC20, SC21, SC26, SC76.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NOT_REQUIRED | initiate | PENDING | approved payable term/intent with Core permit; idempotency | payment.intent_accepted |
| PENDING, UNKNOWN, PARTIALLY_VERIFIED | verify_partial | PARTIALLY_VERIFIED | verified provider/cash evidence, amount less applicable obligation | payment.verified |
| PENDING, UNKNOWN, PARTIALLY_VERIFIED | verify_full | VERIFIED | verified source amount/currency/ref and required total | payment.verified |
| PENDING, PARTIALLY_VERIFIED, REFUND_PENDING | ambiguous | UNKNOWN | unknown provider operation reference, preserve prior verified ledger facts | payment.reconciliation_required |
| VERIFIED, PARTIALLY_VERIFIED | request_refund | REFUND_PENDING | approved refund command, hold within verified captured less refunds | payment.refund_requested |
| REFUND_PENDING, UNKNOWN | verify_refund | REFUNDED, PARTIALLY_VERIFIED, VERIFIED | verified refund fact; derive residual payable/capture axes from ledger; full refund terminal summary only | payment.refunded |
| REFUND_PENDING, UNKNOWN | reject_refund | VERIFIED, PARTIALLY_VERIFIED | definitive provider rejection; release refund hold, derive actual facts | payment.reconciliation_required |

### fulfillment — fulfillment
States: NOT_READY, PICKING, PACKED, PARTIAL, DISPATCHED, DELIVERED, EXCEPTION, RETURNED. Initial: NOT_READY. Normal terminal: RETURNED. Scenarios: SC22, SC23, SC24, SC25.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NOT_READY, PARTIAL | pick | PICKING | confirmed reserve remainder and permitted payment term | shipment.changed |
| PICKING | pack | PACKED | actual scanned qty/evidence, version and warehouse | shipment.changed |
| PACKED | dispatch | DISPATCHED, PARTIAL | native shipment confirmed full/partial quantity | shipment.changed |
| DISPATCHED, PARTIAL | deliver | DELIVERED, PARTIAL | actual proof and required ERP confirmation, remaining qty tracked | shipment.changed |
| PICKING, PACKED, PARTIAL, DISPATCHED | exception | EXCEPTION | missing/damaged goods, failed delivery or unknown external move | shipment.changed |
| EXCEPTION | resume | PICKING, DISPATCHED, PARTIAL | authorized correction, verified current source state | shipment.changed |
| DELIVERED, PARTIAL, EXCEPTION | return_confirm | RETURNED, PARTIAL | native accepted return qty only, residual state derived | return.changed |

### accounting — finance
States: NOT_POSTED, PENDING, POSTED, REVERSED, UNKNOWN. Initial: NOT_POSTED. Normal terminal: REVERSED. Scenarios: SC13, SC19, SC21, SC26, SC29.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NOT_POSTED | post_request | PENDING | verified economic fact; accountant policy; T4 operation ref | finance.posting_requested |
| PENDING, UNKNOWN | posted | POSTED | native posting ref evidence matching amount/currency | finance.posting_confirmed |
| PENDING | unknown | UNKNOWN | network uncertainty; preserve op | integration.failed |
| PENDING, UNKNOWN | definitive_reject | NOT_POSTED | native reject confirmed; case and corrected authorized new action | finance.posting_rejected |
| POSTED | reverse | REVERSED | authorized native correction/reversal ref, immutable old ledger | finance.reversed |

### credit_hold — finance
States: PENDING, HELD, CONSUMED, RELEASED, UNKNOWN. Initial: PENDING. Normal terminal: CONSUMED, RELEASED. Scenarios: SC13, SC15, SC24.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| PENDING | reserve_credit | HELD | lock client currency account, verified limit, concurrent exposure cap | credit.hold_changed |
| HELD | consume | CONSUMED | approved posted receivable/ref, no double allocation | credit.hold_changed |
| PENDING, HELD | release | RELEASED | definitive failed/expired order and no posted exposure/unknown operation | credit.hold_changed |
| PENDING, HELD | unknown | UNKNOWN | uncertain native order/accounting status hold remains counted | integration.failed |
| UNKNOWN | resolve | HELD, CONSUMED, RELEASED | verified source determines remaining exposure; no blind release | credit.hold_changed |

### purchase — procurement
States: DRAFT, SUBMITTED, APPROVED, ORDERED, PARTIAL, RECEIVED, CLOSED, CANCELLED. Initial: DRAFT. Normal terminal: CLOSED, CANCELLED. Scenarios: SC28, SC29.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | submit | SUBMITTED | valid supplier/qty/offer/source policy | procurement.request_changed |
| SUBMITTED | approve | APPROVED | exact human approval; no auto money | procurement.request_changed |
| APPROVED | order | ORDERED | verified 1C PO or approved documentary evidence | procurement.request_changed |
| ORDERED, PARTIAL | receive_partial | PARTIAL | native receipt and accepted qty less ordered | procurement.received |
| ORDERED, PARTIAL | receive_full | RECEIVED | native confirmed qty, discrepancies separately resolved | procurement.received |
| RECEIVED, PARTIAL | close | CLOSED | all qty dispositions and verified payable/closure approval | procurement.request_changed |
| DRAFT, SUBMITTED, APPROVED, ORDERED, PARTIAL | cancel | CANCELLED | authoritative cancellation of residual not received, no unknown op | procurement.request_changed |

### return_request — fulfillment
States: REQUESTED, APPROVED, INSPECTED, PENDING_ERP, CONFIRMED, REJECTED, UNKNOWN. Initial: REQUESTED. Normal terminal: CONFIRMED, REJECTED. Scenarios: SC25, SC26.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| REQUESTED | approve | APPROVED | grant/policy, qty hold <= remaining delivered, evidence | return.changed |
| APPROVED | inspect | INSPECTED | warehouse proof and accepted qty/condition | return.changed |
| INSPECTED | submit_erp | PENDING_ERP | typed authorized native return op | return.changed |
| PENDING_ERP, UNKNOWN | confirm | CONFIRMED | native document ID/qty accepted; finance refund separate | return.changed |
| PENDING_ERP | unknown | UNKNOWN | timeout preserve hold | integration.failed |
| REQUESTED, APPROVED, INSPECTED, PENDING_ERP, UNKNOWN | reject | REJECTED | definitive rejection no native return, release unused return hold | return.changed |

### task — tasks
States: DRAFT, OPEN, IN_PROGRESS, SUBMITTED, NEEDS_REVIEW, VERIFIED, REOPENED, CANCELLED. Initial: DRAFT. Normal terminal: CANCELLED. Scenarios: SC34, SC35, SC36, SC48.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | open | OPEN | valid owner, scope, deadline/calendar, unique origin | task.changed |
| OPEN, REOPENED | start | IN_PROGRESS | assignee+version and scope | task.changed |
| OPEN, IN_PROGRESS, REOPENED | assign | OPEN, IN_PROGRESS, REOPENED | preserve current state unless approved handoff rule, CAS, same dept scope and workload | task.reassigned |
| IN_PROGRESS | submit | SUBMITTED | submission evidence revision | task.changed |
| SUBMITTED | review_needed | NEEDS_REVIEW | missing/subjective evidence, exact submission version | task.changed |
| SUBMITTED, NEEDS_REVIEW | verify | VERIFIED | deterministic evidence or independent authorized reviewer, no self critical approve | task.changed |
| SUBMITTED, NEEDS_REVIEW, VERIFIED | reopen | REOPENED | authorized reason and source version, history preserved | task.changed |
| DRAFT, OPEN, IN_PROGRESS, REOPENED, NEEDS_REVIEW | cancel | CANCELLED | authorized reason, no hidden deletion | task.changed |

### approval — approvals
States: PENDING, APPROVED, REJECTED, STALE, EXPIRED, CONSUMED. Initial: PENDING. Normal terminal: REJECTED, STALE, EXPIRED, CONSUMED. Scenarios: SC04, SC37, SC47.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| PENDING | approve | APPROVED | required independent reviewer set satisfied, step-up, exact hash/epoch/expiry; intermediate votes stay PENDING | approval.decided |
| PENDING | reject | REJECTED | authorized reviewer decision | approval.decided |
| PENDING, APPROVED | invalidate | STALE | target version/args/grant/policy changed | approval.invalidated |
| PENDING, APPROVED | expire | EXPIRED | server time past deadline | approval.expired |
| APPROVED | consume | CONSUMED | same transaction as command intent, current actor/target/approval version | approval.consumed |

### document — brain_memory
States: QUARANTINED, PARSING, REVIEW, PUBLISHED, FAILED, REVOKED, ARCHIVED. Initial: QUARANTINED. Normal terminal: REVOKED, ARCHIVED. Scenarios: SC42, SC43, SC44.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| QUARANTINED | parse | PARSING | verified type/size/ACL, isolated worker lease | document.parsing |
| PARSING | review | REVIEW | parsed with source lineage and ambiguity | document.review |
| PARSING, REVIEW | publish | PUBLISHED | valid parsed source and approval if required, ACL current | document.ingested |
| PARSING, REVIEW | fail | FAILED | parse/storage/malware/validation denial; no published chunks | document.failed |
| FAILED | retry | QUARANTINED | authorized current source version, new job same source ref | document.retry |
| QUARANTINED, PARSING, REVIEW, PUBLISHED, FAILED | revoke | REVOKED | ACL/source revoke, deny immediately and cascade invalidation | document.revoked |
| PUBLISHED, FAILED | archive | ARCHIVED | approved retention, legal hold considered, encrypted manifest | document.archived |

### knowledge — brain_memory
States: PROPOSED, NEEDS_REVIEW, VERIFIED, PUBLISHED, STALE, REJECTED, REVOKED. Initial: PROPOSED. Normal terminal: REJECTED, REVOKED. Scenarios: SC44, SC49.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| PROPOSED | review | NEEDS_REVIEW | sensitive/contradictory/uncertain source | knowledge.review |
| PROPOSED, NEEDS_REVIEW | verify | VERIFIED | evidence and source authority, ACL/category allowed | knowledge.verified |
| VERIFIED | publish | PUBLISHED | approved sanitized corporate scope; no private exchange | knowledge.published |
| PROPOSED, NEEDS_REVIEW, VERIFIED, PUBLISHED | stale | STALE | source changed/expired; not retrieved as verified | knowledge.stale |
| PROPOSED, NEEDS_REVIEW, STALE | reject | REJECTED | authorized review with reason | knowledge.rejected |
| PROPOSED, NEEDS_REVIEW, VERIFIED, PUBLISHED, STALE | revoke | REVOKED | source/group permission revoked, no cache leak | knowledge.revoked |

### ai_run — brain_control
States: RECEIVED, AUTHORIZED, QUEUED, CONTEXT, PLAN_VALIDATED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, VERIFY, COMPLETED, FAILED, CANCEL_REQUESTED, CANCELLED, UNKNOWN, NEEDS_REVIEW. Initial: RECEIVED. Normal terminal: COMPLETED, FAILED, CANCELLED, NEEDS_REVIEW. Scenarios: SC45, SC46, SC47, SC48, SC50, SC63.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| RECEIVED | authorize | AUTHORIZED | actor scope, device, mode/limits/risk, current grant | run.authorized |
| AUTHORIZED | enqueue | QUEUED | durable request, fair quota, same message key | run.queued |
| QUEUED | start | CONTEXT | lease/fence, grant current and inference admitted | run.started |
| CONTEXT | validate_plan | PLAN_VALIDATED | ACL-filtered context + typed plan DAG/risk bounded | run.plan_validated |
| PLAN_VALIDATED | execute | RUNNING | Core tickets approved, run budget and epoch current | run.changed |
| RUNNING | need_approval | WAIT_APPROVAL | Core exact approval ref, no GPU/DB lock | approval.requested |
| RUNNING | need_operation | WAIT_OPERATION | durable Core op ref, no new effect before outcome | run.changed |
| WAIT_APPROVAL | resume_approved | RUNNING | fresh decision and all current guards; same step | run.changed |
| WAIT_OPERATION, UNKNOWN | resume_operation | RUNNING | confirmed external state and permitted next action | run.changed |
| WAIT_OPERATION, RUNNING | uncertain | UNKNOWN | operation uncertain, no fabricated success | run.changed |
| RUNNING | verify | VERIFY | plan complete and verified results refs, no unconfirmed critical outcome | run.changed |
| VERIFY | complete | COMPLETED | grounded answer or honest uncertainty; visible transcript and evidence | run.completed |
| VERIFY, CONTEXT, PLAN_VALIDATED, UNKNOWN | review | NEEDS_REVIEW | unverified facts, budget/execution concerns; no unsupported claim | run.completed |
| RECEIVED, AUTHORIZED, QUEUED, CONTEXT, PLAN_VALIDATED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, VERIFY, UNKNOWN | fail | FAILED | definitive run failure, any external operation still reconciled separately | run.completed |
| AUTHORIZED, QUEUED, CONTEXT, PLAN_VALIDATED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, VERIFY, UNKNOWN | request_cancel | CANCEL_REQUESTED | human/operator stop or revoke; fence stops new tool permits | run.changed |
| CANCEL_REQUESTED | canceled | CANCELLED | processing stopped; in-flight external ref remains separate tracked | run.completed |

### workflow_version — workflows
States: DRAFT, VALIDATED, DRY_RUN_PASSED, APPROVED, DEPLOYING, ACTIVE, PAUSED, SUPERSEDED, REJECTED, FAILED. Initial: DRAFT. Normal terminal: SUPERSEDED, REJECTED. Scenarios: SC56, SC57, SC75.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | validate | VALIDATED | typed DSL acyclic, allowed graph/schema, no arbitrary URL/code | workflow.validated |
| VALIDATED | dry_run | DRY_RUN_PASSED | fixture evidence no business effects | workflow.dry_run_passed |
| DRY_RUN_PASSED | approve | APPROVED | authorized human exact version/hash, risk/feature/license | workflow.approved |
| APPROVED | deploy | DEPLOYING | deploy immutable compiled checksum to pinned n8n | workflow.deploying |
| DEPLOYING | activate | ACTIVE | verified runtime checksum/allowlist, Core publishes version | workflow.published |
| ACTIVE | pause | PAUSED | operator/incident, stop new tickets; in-flight reconcile | workflow.paused |
| PAUSED | resume | ACTIVE | current approval/runtime/policy recheck before enable | workflow.published |
| ACTIVE, PAUSED | retire | SUPERSEDED | approved new revision/retirement, drain existing run refs | workflow.superseded |
| DRAFT, VALIDATED, DRY_RUN_PASSED, APPROVED | reject | REJECTED | authorized review or invalid policy | workflow.rejected |
| DEPLOYING | fail | FAILED | unsupported node/checksum/runtime, no activation | workflow.failed |
| FAILED | retry | APPROVED | same compiled hash policy valid and authorized retry, otherwise new rev | workflow.approved |

### workflow_run — workflows
States: QUEUED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, PAUSED, UNKNOWN, COMPLETED, FAILED, CANCELLED. Initial: QUEUED. Normal terminal: COMPLETED, FAILED, CANCELLED. Scenarios: SC56, SC57, SC77.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| QUEUED | dispatch | RUNNING | current published version enabled, lease, exact step ticket | workflow.run_changed |
| RUNNING | wait_approval | WAIT_APPROVAL | Core approval ref, checkpoint, release runtime execution | workflow.run_changed |
| RUNNING | wait_operation | WAIT_OPERATION | durable operation ref, no duplicate action | workflow.run_changed |
| WAIT_APPROVAL | resume | RUNNING | fresh approved hash/policy and same step | workflow.run_changed |
| WAIT_OPERATION, UNKNOWN | resolve | RUNNING | verified confirmed effect and current authorized next step | workflow.run_changed |
| WAIT_OPERATION, RUNNING | unknown | UNKNOWN | uncertain side effect, reconcile by same op | workflow.run_changed |
| QUEUED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, UNKNOWN | pause | PAUSED | stop new leases, preserve resume checkpoint and op refs | workflow.run_changed |
| PAUSED | resume_reviewed | RUNNING, WAIT_APPROVAL, WAIT_OPERATION, UNKNOWN | resume exact checkpoint state, authorization and external evidence | workflow.run_changed |
| RUNNING | finish | COMPLETED | all required steps confirmed and evidence | workflow.run_changed |
| QUEUED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, UNKNOWN, PAUSED | fail | FAILED | definitive fail or invalid authority, track external op separately | workflow.run_changed |
| QUEUED, RUNNING, WAIT_APPROVAL, WAIT_OPERATION, UNKNOWN, PAUSED | cancel | CANCELLED | authorized stop, pending effects reconciliation separate | workflow.run_changed |

### external_operation — integration_owner
States: NEW, AUTHORIZED, READY, IN_FLIGHT, CONFIRMED, DEFINITIVE_REJECTED, UNKNOWN, RECONCILING, MANUAL_REVIEW. Initial: NEW. Normal terminal: CONFIRMED, DEFINITIVE_REJECTED. Scenarios: SC15, SC19, SC21, SC26, SC77.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| NEW | authorize | AUTHORIZED | Core approval/risk/scope/version and exact op hash | operation.authorized |
| AUTHORIZED | queue | READY | durable owner tx intent/outbox | operation.ready |
| READY | permit_send | IN_FLIGHT | lease fence, epoch/expiry/current scope, stable external op ID | operation.started |
| IN_FLIGHT, RECONCILING | confirmed | CONFIRMED | verified external outcome id/ref and payload match | operation.confirmed |
| IN_FLIGHT, RECONCILING, READY | definitive_reject | DEFINITIVE_REJECTED | source proof no effect, or before send rejected by policy | operation.rejected |
| IN_FLIGHT, RECONCILING | ambiguous | UNKNOWN | timeout/partial/unverifiable, no new key | integration.failed |
| UNKNOWN, MANUAL_REVIEW | query_status | RECONCILING | authorized status probe same external op | operation.reconciling |
| RECONCILING | manual | MANUAL_REVIEW | provider no safe definitive result or unsupported dedup | integration.failed |

### outbox_delivery — owner_db
States: READY, LEASED, RETRY, ACKED, DLQ. Initial: READY. Normal terminal: ACKED. Scenarios: SC73, SC74, SC77.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| READY, RETRY, LEASED | claim | LEASED | eligible due or expired lease only, ordered target, fence++ and SKIP LOCKED | delivery.claimed |
| LEASED | ack | ACKED | matching fence and consumer committed inbox+effect/intent | delivery.acknowledged |
| LEASED | retry | RETRY | transient failure same event/destination, backoff, matching fence | delivery.retry |
| LEASED | poison | DLQ | permanent unsupported schema/limit, case/evidence | delivery.dead_letter |
| DLQ | redrive | READY | authorized reason, same immutable event id/payload, not change effect | delivery.redriven |

### channel_delivery — communications
States: QUEUED, SENDING, SENT, RETRY, UNKNOWN, FAILED, SUPPRESSED. Initial: QUEUED. Normal terminal: SENT, FAILED, SUPPRESSED. Scenarios: SC51, SC52, SC53.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| QUEUED, RETRY | send | SENDING | binding/recipient current, message redacted, unique delivery | channel.delivery_started |
| SENDING | confirm | SENT | transport message ID receipt | channel.notification_status |
| SENDING | transient | RETRY | definitive not sent and retry safe | channel.notification_status |
| SENDING | unknown | UNKNOWN | ambiguous send; only retry if provider supports evidence/idempotency, else review | channel.notification_status |
| UNKNOWN | resolve | SENT, FAILED | operator/source proof, no blind spam | channel.notification_status |
| QUEUED, RETRY, SENDING | fail | FAILED | definitive failure/max retries, case for critical | channel.notification_status |
| QUEUED, RETRY | suppress | SUPPRESSED | revoke, changed recipient, obsolete event or policy | channel.notification_status |

### incident — compliance
States: OPEN, TRIAGED, CONTAINED, RECOVERY, RESOLVED, CLOSED. Initial: OPEN. Normal terminal: CLOSED. Scenarios: SC61, SC62, SC70, SC84.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| OPEN | triage | TRIAGED | severity/classification, owner and evidence | incident.changed |
| TRIAGED | contain | CONTAINED | approved containment, stop affected new effects, preserve evidence | security.alert |
| CONTAINED | recover | RECOVERY | approved runbook, fix and source checks | incident.changed |
| RECOVERY | resolve | RESOLVED | verified external reconciliation, regression evidence | incident.changed |
| RESOLVED | close | CLOSED | authorized IT/CEO signoff and postmortem | incident.changed |
| RECOVERY, RESOLVED | reopen | TRIAGED | new evidence or failed recovery check | incident.changed |

### capability — settings
States: DISABLED, PROBING, VERIFIED, PILOT, ENABLED, DEGRADED, PAUSED, BLOCKED. Initial: DISABLED. Normal terminal: none. Scenarios: SC55, SC60, SC63, SC70, SC85.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DISABLED, BLOCKED | probe | PROBING | owner authorized sandbox/capability discovery, no live mutation | capability.probing |
| PROBING | verify | VERIFIED | actual endpoint/version/licensing and safe test evidence | capability.verified |
| PROBING | block | BLOCKED | missing credentials/capability/license/failed test | capability.blocked |
| VERIFIED | pilot | PILOT | limited scope/fixture actual approval, no broad activation | capability.pilot |
| VERIFIED, PILOT | enable | ENABLED | applicable gate passed, policy owner signed, permission system | capability.enabled |
| ENABLED, PILOT | degrade | DEGRADED | probe/error threshold or source freshness issue, effect limits | capability.degraded |
| ENABLED, DEGRADED, PILOT | pause | PAUSED | incident/human/health policy, no new effects | capability.paused |
| DEGRADED, PAUSED | recover | ENABLED | actual health/current policy/conformance and reconciliation proof, prior scope only | capability.enabled |
| VERIFIED, PILOT, ENABLED, DEGRADED, PAUSED | disable | DISABLED | owner/feature decision, preserve in-flight external operation refs | capability.disabled |

### employee — access
States: INVITED, ENROLLED, ACTIVE, SUSPENDED, OFFBOARDED. Initial: INVITED. Normal terminal: OFFBOARDED. Scenarios: SC01, SC02, SC03.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| INVITED | enroll | ENROLLED | verified Keycloak subject and asset association | employee.enrolled |
| ENROLLED | activate | ACTIVE | authorized scope, device and MFA prerequisites | access.granted |
| ACTIVE | suspend | SUSPENDED | authorized security/HR lifecycle request, epoch revoke | access.revoked |
| SUSPENDED | reactivate | ACTIVE | independent approved new grant/device checks, no auto restoring old grants | access.granted |
| INVITED, ENROLLED, ACTIVE, SUSPENDED | offboard | OFFBOARDED | HR/IT authorization and revoke, retention preserved | employee.offboarded |

### enrollment — workplace
States: ISSUED, CHALLENGED, APPROVED, CONSUMED, EXPIRED, REJECTED. Initial: ISSUED. Normal terminal: CONSUMED, EXPIRED, REJECTED. Scenarios: SC78, SC80.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| ISSUED | challenge | CHALLENGED | unique nonce, expiry and proof of possession | device.enrollment_challenged |
| CHALLENGED | approve | APPROVED | IT/asset owner and exact device proof, independent privileged approval if required | device.enrollment_approved |
| APPROVED | consume | CONSUMED | cert issue result verified; nonce single use atomic | device.enrolled |
| ISSUED, CHALLENGED, APPROVED | expire | EXPIRED | server expiry | device.enrollment_expired |
| ISSUED, CHALLENGED, APPROVED | reject | REJECTED | invalid binding/replay/audit | device.enrollment_rejected |

### import_batch — integration_owner
States: STAGED, VALIDATED, REVIEW, APPROVED, IMPORTING, PARTIAL, RECONCILING, COMPLETED, FAILED, CANCELLED. Initial: STAGED. Normal terminal: COMPLETED, CANCELLED. Scenarios: SC06, SC43, SC54, SC55, SC65.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| STAGED | validate | VALIDATED | schema, source, rows and mapping evidence | import.validated |
| VALIDATED | request_review | REVIEW | ambiguous/rejected row preview | import.review |
| VALIDATED, REVIEW | approve | APPROVED | authorized exact batch hash, dry-run diff and chosen valid rows | import.approved |
| APPROVED, PARTIAL | import_page | IMPORTING | current grant, fenced cursor, row idempotency apply through owning module | import.started |
| IMPORTING | partial | PARTIAL | committed pages and remaining/rejected rows explicit | import.partial |
| IMPORTING, PARTIAL | reconcile | RECONCILING | all intended pages processed; source totals and exceptions | import.reconciling |
| RECONCILING | complete | COMPLETED | verified accepted/rejected counts, no unresolved critical diff | import.completed |
| IMPORTING, RECONCILING | fail | FAILED | persist progress/case, no blind overwrite | import.failed |
| FAILED | retry | PARTIAL | same source hash/approved rows, resume committed cursor after review | import.partial |
| STAGED, VALIDATED, REVIEW, APPROVED, PARTIAL, FAILED | cancel | CANCELLED | stop future pages, existing committed rows not erased; correction separate | import.cancelled |

### metric — analytics
States: DRAFT, VALIDATED, APPROVED, ACTIVE, ARCHIVED, REJECTED. Initial: DRAFT. Normal terminal: ARCHIVED, REJECTED. Scenarios: SC30, SC38, SC39, SC40.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | validate | VALIDATED | typed AST, dataset fields/scopes, null/units/budget fixture | metric.validated |
| VALIDATED | approve | APPROVED | authorized official KPI reviewer, exact definition/version | metric.approved |
| APPROVED | publish | ACTIVE | effective time, immutable definitions, scoped metrics | metric.published |
| ACTIVE | archive | ARCHIVED | approved superseding version; historical reports retained | metric.archived |
| DRAFT, VALIDATED, APPROVED | reject | REJECTED | authorized review/invalid schema | metric.rejected |

### preorder — sales
States: REQUESTED, WAIT_SUPPLY, AVAILABLE, RESERVE_PENDING, CONVERTED, CANCELLED. Initial: REQUESTED. Normal terminal: CONVERTED, CANCELLED. Scenarios: SC17, SC29.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| REQUESTED | accept_demand | WAIT_SUPPLY | customer consent terms, no stock claim or fabricated ETA | preorder.waiting |
| WAIT_SUPPLY | stock_arrival | AVAILABLE | native received/available projection verified, no allocation yet | preorder.available |
| AVAILABLE | request_reserve | RESERVE_PENDING | current quote consent and actual reserve T4 | order.reservation_requested |
| RESERVE_PENDING | convert | CONVERTED | confirmed actual native allocation linked order | preorder.converted |
| AVAILABLE, RESERVE_PENDING | unavailable | WAIT_SUPPLY | definitive unavailable source, no unknown allocation | preorder.waiting |
| REQUESTED, WAIT_SUPPLY, AVAILABLE, RESERVE_PENDING | cancel | CANCELLED | approved customer cancellation, any acquired/unknown reserve or deposit resolved separately | preorder.cancelled |

### transfer — inventory
States: REQUESTED, APPROVED, PENDING_ERP, IN_TRANSIT, RECEIVED, REJECTED, UNKNOWN. Initial: REQUESTED. Normal terminal: RECEIVED, REJECTED. Scenarios: SC27.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| REQUESTED | approve | APPROVED | authorized warehouse rule and source/target/qty | transfer.approved |
| APPROVED | submit | PENDING_ERP | native T4 command, stock lock | transfer.requested |
| PENDING_ERP, UNKNOWN | dispatch | IN_TRANSIT | verified native outbound movement, not local decrement | transfer.changed |
| PENDING_ERP, IN_TRANSIT, UNKNOWN | receive | RECEIVED | verified native inbound/ref, same qty and discrepancy case if difference | transfer.changed |
| PENDING_ERP, IN_TRANSIT | unknown | UNKNOWN | ambiguous native movement | integration.failed |
| REQUESTED, APPROVED, PENDING_ERP, UNKNOWN | reject | REJECTED | definitive no transfer or authorized native correction; no pending movement | transfer.rejected |

### release — ops
States: DRAFT, STAGING, ACCEPTED, MAINTENANCE, CANARY, ACTIVE, PAUSED, RECOVERY, ROLLED_BACK, REJECTED. Initial: DRAFT. Normal terminal: ROLLED_BACK, REJECTED. Scenarios: SC69, SC70, SC86.

| From | Action | To | Guard/evidence | Durable event |
|---|---|---|---|---|
| DRAFT | stage | STAGING | pin/BOM/reproducible artifacts, test env backup | release.staged |
| STAGING | accept | ACCEPTED | required gate/test evidence and owners sign | release.accepted |
| ACCEPTED | maintenance | MAINTENANCE | approved window/drain/backup and authority freeze | release.maintenance |
| MAINTENANCE | canary | CANARY | migration/health/reconcile current Grants, limited scope only | release.canary |
| CANARY | activate | ACTIVE | signed G8 gate, canary actual confirmed evidence, no critical blockers | release.active |
| CANARY, ACTIVE | pause | PAUSED | critical issue, stop new affected effects | release.paused |
| PAUSED, MAINTENANCE | recover | RECOVERY | authorized recovery and current source reconciliation | release.recovery |
| RECOVERY | rollback | ROLLED_BACK | artifact compatibility and external reconciliation, no naive DB rewind | release.rolled_back |
| RECOVERY | canary | CANARY | approved forward fix and repeated relevant gates | release.canary |
| DRAFT, STAGING, ACCEPTED | reject | REJECTED | gate failed, no live activation | release.rejected |

## 44. API operation registry and failure behavior

This is a logical contract registry, not executable OpenAPI. Method, path, owning module, policy and expected effect below; every route is gated by scope, freshness, authorization, idempotency/version (where applicable), and typed errors. Public endpoints enforce anonymous/customer scope; internal services validate mTLS/issuer/audience and specific grant. No direct database access from UI, model or n8n.

### ACCESS_ME — GET /v1/access/me
- Owner: access; actor: staff current principal+device.
- Input: none.
- Result: principal_id:uuid,epoch:version,permissions:permission[],allowed_views:string[],device_state:enum.
- Guard/effect: verified session, no permission from caller. Event: none.
- Scenario: SC01, SC02.

### ACCESS_INVITE — POST /v1/access/employees
- Owner: access; actor: HR invite + admin activation separated.
- Input: display_name:text,department_id:uuid,work_email:email,external_ref?:ref.
- Result: employee_id:uuid,version:version,state:enum.
- Guard/effect: unique source mapping, initial non-active; no grant by HR. Event: employee.created.
- Scenario: SC01.

### ACCESS_GRANT — POST /v1/access/grants
- Owner: access; actor: admin delegable permission+step-up.
- Input: principal_id:uuid,permission:permission,scope:scope,field_mask:field[],valid_until:utc,reason:text,approval_ref?:uuid,expected_epoch:version.
- Result: grant_id:uuid,epoch:version,state:enum.
- Guard/effect: exact policy scope, no self-escalation; T1 epoch. Event: access.granted.
- Scenario: SC01, SC03, SC04.

### ACCESS_REVOKE — POST /v1/access/grants/{id}/revoke
- Owner: access; actor: admin delegable revoke.
- Input: reason:text,expected_version:version.
- Result: epoch:version,version:version,state:enum.
- Guard/effect: exclusive epoch lock, stop future permits. Event: access.revoked.
- Scenario: SC03, SC80.

### ACCESS_SESSIONS — GET /v1/access/sessions
- Owner: access; actor: own/authorized admin session metadata.
- Input: cursor?:cursor,limit?:int.
- Result: items:sessionSummary[],next_cursor?:cursor.
- Guard/effect: no raw tokens, no other employee content. Event: none.
- Scenario: SC02, SC03.

### ACCESS_OFFBOARD — POST /v1/access/employees/{id}/offboard
- Owner: access; actor: HR request + authorized admin execution.
- Input: reason:text,expected_version:version,approval_ref:uuid.
- Result: operation_id:uuid,state:enum.
- Guard/effect: revoke access and preserve retention, IT tasks. Event: employee.offboarded.
- Scenario: SC03, SC80.

### POLICY_LIST — GET /v1/policies
- Owner: settings; actor: scoped policy read.
- Input: scope?:scope,cursor?:cursor.
- Result: items:policySummary[],next_cursor?:cursor.
- Guard/effect: mask sensitive conditions. Event: none.
- Scenario: SC04.

### POLICY_DRAFT — POST /v1/policies/drafts
- Owner: settings; actor: CEO/admin policy editor.
- Input: rule_set:policyAst,scope:scope,effective_at:utc,reason:text.
- Result: policy_id:uuid,version:version,state:enum.
- Guard/effect: typed schema, no arbitrary formula/code. Event: policy.drafted.
- Scenario: SC04.

### POLICY_VALIDATE — POST /v1/policies/{id}/validate
- Owner: settings; actor: policy editor.
- Input: expected_version:version,fixture_ref:ref.
- Result: state:enum,diagnostics:diagnostic[],hash:hash.
- Guard/effect: no live effect. Event: policy.validated.
- Scenario: SC04, SC79.

### POLICY_PUBLISH — POST /v1/policies/{id}/publish
- Owner: settings; actor: independent approver step-up.
- Input: expected_version:version,approval_ref:uuid,hash:hash.
- Result: version:version,state:enum,epoch:version.
- Guard/effect: exact approved revision, effective time. Event: policies.activated.
- Scenario: SC04, SC79.

### DEVICE_LIST — GET /v1/workplace/devices
- Owner: workplace; actor: IT asset scope/own device.
- Input: cursor?:cursor,limit?:int.
- Result: items:deviceSummary[],next_cursor?:cursor.
- Guard/effect: no private key/secrets, work posture only. Event: none.
- Scenario: SC78, SC79.

### DEVICE_ENROLL — POST /v1/workplace/enrollments
- Owner: workplace; actor: IT asset manager.
- Input: asset_tag:text,employee_id:uuid,os_family:enum,expires_at:utc.
- Result: enrollment_id:uuid,one_time_challenge:secret,expires_at:utc.
- Guard/effect: issued to approved operator, do not log nonce. Event: device.enrollment_requested.
- Scenario: SC78.

### DEVICE_PROOF — POST /v1/workplace/enrollments/{id}/proof
- Owner: workplace; actor: authenticated employee enrolled challenge path.
- Input: challenge:secret,public_key_fp:hash,csr:pem,proof_signature:signature,os_version:text.
- Result: enrollment_id:uuid,state:enum.
- Guard/effect: one-time nonce proof, asset binding, no private key. Event: device.enrollment_challenged.
- Scenario: SC78.

### DEVICE_APPROVE — POST /v1/workplace/enrollments/{id}/approve
- Owner: workplace; actor: IT+step-up for privileged device.
- Input: expected_version:version,proof_hash:hash,reason:text.
- Result: operation_id:uuid,state:enum.
- Guard/effect: CA issue after approved exact proof, same op. Event: device.enrollment_approved.
- Scenario: SC78.

### DEVICE_POSTURE — POST /internal/workplace/devices/{id}/posture
- Owner: workplace; actor: verified device certificate+signature.
- Input: policy_revision:version,observed_at:utc,nonce:ref,posture:postureDTO,signature:signature.
- Result: state:enum,epoch:version,valid_until:utc.
- Guard/effect: reject replay/stale/fake data, classify no-boundary secrets. Event: device.compliant or device.noncompliant.
- Scenario: SC79, SC87.

### DEVICE_RENEW — POST /internal/workplace/devices/{id}/renew
- Owner: workplace; actor: existing verified device + same asset/current scope.
- Input: csr:pem,proof_signature:signature,nonce:ref,expected_version:version.
- Result: operation_id:uuid,state:enum.
- Guard/effect: revocation wins; old cert no broad trust after expiry. Event: device.renewal_requested.
- Scenario: SC87.

### DEVICE_REVOKE — POST /v1/workplace/devices/{id}/revoke
- Owner: workplace; actor: IT/authorized incident operator step-up.
- Input: reason:text,expected_version:version,incident_ref?:uuid.
- Result: operation_id:uuid,epoch:version,state:enum.
- Guard/effect: revoke device/session/private route; in-flight separate. Event: device.revoked.
- Scenario: SC80.

### DEVICE_POLICY_ACK — POST /internal/workplace/devices/{id}/policy-ack
- Owner: workplace; actor: device identity.
- Input: revision:version,manifest_hash:hash,result:enum,evidence_ref?:ref,observed_at:utc,signature:signature.
- Result: state:enum,required_revision:version.
- Guard/effect: receipt not proof compliance alone, check actual enforcement. Event: device.policy_ack.
- Scenario: SC79.

### EXPORT_REQUEST — POST /v1/exports
- Owner: workplace; actor: scoped actor export permission/current device.
- Input: dataset_id:ref,object_refs?:uuid[],query:queryAst,fields:field[],format:enum,max_rows:int,reason:text,expected_source_version?:version.
- Result: export_id:uuid,version:version,state:enum.
- Guard/effect: classification/field limits; no raw SQL or arbitrary URL. Event: export.requested.
- Scenario: SC82.

### EXPORT_APPROVE — POST /v1/exports/{id}/approve
- Owner: workplace; actor: separate allowed reviewer step-up.
- Input: expected_version:version,request_hash:hash,approval_ref:uuid.
- Result: state:enum,operation_id:uuid.
- Guard/effect: exact request/expiry/device/epoch and max limit. Event: export.approved.
- Scenario: SC82.

### EXPORT_STATUS — GET /v1/exports/{id}
- Owner: workplace; actor: own/export reviewer scope.
- Input: none.
- Result: state:enum,artifact_metadata?:artifactMeta,expires_at?:utc,version:version.
- Guard/effect: no raw blob link. Event: none.
- Scenario: SC82.

### EXPORT_TOKEN — POST /v1/exports/{id}/token
- Owner: workplace; actor: original authorized actor+bound device.
- Input: expected_version:version.
- Result: download_token:secret,expires_at:utc.
- Guard/effect: one-use scoped token no logging; no arbitrary reuse. Event: export.token_issued.
- Scenario: SC82.

### EXPORT_DOWNLOAD — POST /v1/exports/{id}/download
- Owner: workplace; actor: same actor/device fresh scope.
- Input: download_token:secret.
- Result: authorized byte stream or safe error.
- Guard/effect: single-use token; verify before stream; audit attempted/complete. Event: export.consumed.
- Scenario: SC82, SC83.

### EXPORT_REVOKE — POST /v1/exports/{id}/revoke
- Owner: workplace; actor: actor own request/authorized data controller.
- Input: reason:text,expected_version:version.
- Result: state:enum,version:version.
- Guard/effect: invalidate token, retention rules. Event: export.revoked.
- Scenario: SC82, SC89.

### CONTACT_LIST — GET /v1/crm/contacts
- Owner: crm; actor: customer scope+field grants.
- Input: q?:text,cursor?:cursor,limit?:int.
- Result: items:contactSummary[],next_cursor?:cursor.
- Guard/effect: masked result, no unrestricted query. Event: none.
- Scenario: SC09.

### CONTACT_CREATE — POST /v1/crm/contacts
- Owner: crm; actor: sales/support authorized.
- Input: name:text,phone?:phone,email?:email,source_ref:ref,consent?:ref.
- Result: contact_id:uuid,version:version,state:enum.
- Guard/effect: exact external ID dedup, ambiguity review. Event: crm.contact_changed.
- Scenario: SC09.

### CONTACT_MERGE — POST /v1/crm/contacts/{id}/merge
- Owner: crm; actor: authorized CRM merge reviewer.
- Input: other_id:uuid,expected_version:version,other_version:version,reason:text,approval_ref:uuid.
- Result: survivor_id:uuid,alias_ref:ref,version:version.
- Guard/effect: sorted locks, preserve refs, no ERP counterpart overwrite. Event: crm.contact_changed.
- Scenario: SC09.

### LEAD_CREATE — POST /v1/crm/leads
- Owner: crm; actor: sales/support scope.
- Input: contact_id:uuid,source_ref:ref,need:text,channel:enum,due_at?:utc.
- Result: lead_id:uuid,version:version,state:enum.
- Guard/effect: source idem, scoped ownership. Event: crm.lead_changed.
- Scenario: SC10.

### LEAD_TRANSITION — POST /v1/crm/leads/{id}/transition
- Owner: crm; actor: assigned sales+state scope.
- Input: action:enum,expected_version:version,evidence_refs?:uuid[],reason?:text.
- Result: version:version,state:enum.
- Guard/effect: lead machine, WON only confirmed order. Event: crm.lead_changed.
- Scenario: SC10.

### TICKET_CREATE — POST /v1/tickets
- Owner: crm; actor: support/verified channel.
- Input: contact_id?:uuid,message_ref:ref,category:enum,priority:enum.
- Result: ticket_id:uuid,state:enum,version:version.
- Guard/effect: dedup source, SLA policy. Event: support.ticket_changed.
- Scenario: SC31.

### TICKET_TRANSITION — POST /v1/tickets/{id}/transition
- Owner: crm; actor: assigned support/reviewer.
- Input: action:enum,expected_version:version,reason?:text,assignee_id?:uuid,evidence_refs?:uuid[].
- Result: state:enum,version:version.
- Guard/effect: ticket machine, no refund via support. Event: support.ticket_changed.
- Scenario: SC31.

### PRODUCT_LIST — GET /v1/catalog/products
- Owner: catalog; actor: public or scoped staff.
- Input: q?:text,brand?:text,category?:ref,warehouse?:ref,cursor?:cursor,limit?:int.
- Result: items:productPublic[],next_cursor?:cursor,as_of:utc,source_version:version.
- Guard/effect: public DTO only unless extra permission/route. Event: none.
- Scenario: SC06, SC07, SC08.

### AVAILABILITY_READ — GET /v1/catalog/availability
- Owner: catalog; actor: public/authorized sales.
- Input: sku_id:uuid,warehouse_id?:uuid,qty?:decimal,unit?:unit.
- Result: availability:enum,as_of:utc,source_version:version.
- Guard/effect: no guaranteed stock from snapshot. Event: none.
- Scenario: SC08, SC15.

### QUOTE_CREATE — POST /v1/pricing/quotes
- Owner: sales; actor: sales scoped/customer checkout delegate.
- Input: customer_ref?:ref,lines:quoteLineInput[],channel:enum,payment_term:enum,warehouse_id?:uuid,price_scope?:enum.
- Result: quote_id:uuid,version:version,totals:money[],valid_until:utc,state:enum.
- Guard/effect: actual price rules/current source, no caller amount authority. Event: quote.offered.
- Scenario: SC11, SC13, SC18.

### QUOTE_REPRICE — POST /v1/pricing/quotes/{id}/reprice
- Owner: sales; actor: sales reprice/discount grant.
- Input: expected_version:version,lines:quoteLineInput[],discount?:decimal,reason:text,approval_ref?:uuid.
- Result: quote_id:uuid,version:version,totals:money[],state:enum.
- Guard/effect: new immutable quote, cap/min/consent, no master price change. Event: quote.repriced.
- Scenario: SC12.

### QUOTE_ACCEPT — POST /v1/pricing/quotes/{id}/accept
- Owner: sales; actor: customer/authorized sales proof.
- Input: expected_version:version,consent_ref:ref.
- Result: state:enum,version:version.
- Guard/effect: current valid price+consent. Event: quote.accepted.
- Scenario: SC11, SC18.

### ORDER_CREATE — POST /v1/orders
- Owner: sales; actor: authorized sales/Medusa delegate.
- Input: quote_id:uuid,quote_version:version,fulfillment_method:enum,delivery_ref?:uuid,source_ref:ref.
- Result: order_id:uuid,operation_id:uuid,state:enum,version:version.
- Guard/effect: current quote and ERP guard, T1 intent+T4. Event: order.reservation_requested.
- Scenario: SC13, SC14, SC15, SC18.

### ORDER_READ — GET /v1/orders/{id}
- Owner: sales; actor: own customer/sales/fulfillment scoped.
- Input: none.
- Result: order_summary:orderDTO,available_actions:action[],source_version:version.
- Guard/effect: mask pricing/PII and independent axes. Event: none.
- Scenario: SC18, SC23, SC41.

### RESERVE_EXTEND — POST /v1/orders/{id}/reserve-extension
- Owner: inventory; actor: authorized sales inventory.reserve.extend.
- Input: reservation_id:uuid,new_expiry:utc,expected_version:version,reason:text.
- Result: operation_id:uuid,state:enum.
- Guard/effect: native reserve current, approve limit, paid protection. Event: reservation.extended.
- Scenario: SC16.

### ORDER_CANCEL — POST /v1/orders/{id}/cancel
- Owner: sales; actor: own customer/authorized sales.
- Input: expected_version:version,reason:text.
- Result: operation_id:uuid,state:enum.
- Guard/effect: stop new sends, release confirmed only, refund separate. Event: order.cancel_requested.
- Scenario: SC24.

### PREORDER_CREATE — POST /v1/preorders
- Owner: sales; actor: sales preorder.create.
- Input: customer_ref:ref,sku_id:uuid,qty:decimal,unit:unit,consent_ref:ref,quote_ref?:uuid.
- Result: preorder_id:uuid,state:enum,version:version.
- Guard/effect: no stock reserve/ETA guess. Event: preorder.waiting.
- Scenario: SC17.

### CREDIT_PREVIEW — GET /v1/finance/credit-preview
- Owner: finance; actor: sales credit scoped/finance.
- Input: customer_id:uuid,currency:currency,order_id?:uuid.
- Result: decision:enum,as_of:utc,permitted_limit?:money.
- Guard/effect: mask finance, not promise hold until lock/native evidence. Event: none.
- Scenario: SC13.

### PICK_LIST — GET /v1/warehouse/pick-list
- Owner: inventory; actor: warehouse/assigned location scope.
- Input: warehouse_id:uuid,cursor?:cursor.
- Result: items:pickDTO[],next_cursor?:cursor.
- Guard/effect: confirmed allocation only reachable. Event: none.
- Scenario: SC22.

### PICK_CONFIRM — POST /v1/orders/{id}/pick
- Owner: inventory; actor: warehouse assigned.
- Input: line_id:uuid,sku_id:uuid,qty:decimal,unit:unit,expected_version:version,scan_ref?:ref.
- Result: state:enum,version:version.
- Guard/effect: actual qty <= allocation, exact SKU, duplicate scan safe. Event: shipment.changed.
- Scenario: SC22.

### PACK_CONFIRM — POST /v1/orders/{id}/pack
- Owner: inventory; actor: warehouse assigned.
- Input: expected_version:version,evidence_refs:uuid[].
- Result: state:enum,version:version.
- Guard/effect: picked actual lines and evidence. Event: shipment.changed.
- Scenario: SC22.

### DISPATCH — POST /v1/orders/{id}/dispatch
- Owner: fulfillment; actor: warehouse/logistics allowed.
- Input: expected_version:version,lines:qtyLine[],shipment_ref:ref.
- Result: operation_id:uuid,state:enum.
- Guard/effect: term and verified reserve; T4 native dispatch. Event: shipment.changed.
- Scenario: SC22, SC23.

### DELIVERY_PROOF — POST /v1/orders/{id}/delivery
- Owner: fulfillment; actor: assigned logistics.
- Input: shipment_id:uuid,lines:qtyLine[],proof_ref:ref,expected_version:version.
- Result: operation_id:uuid,state:enum.
- Guard/effect: actual qty and proof; ERP confirmation if required. Event: shipment.changed.
- Scenario: SC23.

### RETURN_REQUEST — POST /v1/returns
- Owner: fulfillment; actor: sales/support authorized/own customer request.
- Input: order_id:uuid,line_id:uuid,qty:decimal,unit:unit,reason:text,evidence_refs?:uuid[].
- Result: return_id:uuid,version:version,state:enum.
- Guard/effect: remaining return qty hold, policy. Event: return.changed.
- Scenario: SC25.

### RETURN_INSPECT — POST /v1/returns/{id}/inspect
- Owner: fulfillment; actor: warehouse authorized.
- Input: expected_version:version,actual_qty:decimal,condition:enum,evidence_refs:uuid[].
- Result: state:enum,version:version.
- Guard/effect: approved return, actual inspected qty; no auto refund. Event: return.changed.
- Scenario: SC25.

### RETURN_POST — POST /v1/returns/{id}/post
- Owner: fulfillment; actor: authorized operator/approved return.
- Input: expected_version:version,approval_ref?:uuid.
- Result: operation_id:uuid,state:enum.
- Guard/effect: native ERP movement, same op. Event: return.changed.
- Scenario: SC25, SC26.

### TRANSFER_CREATE — POST /v1/warehouse/transfers
- Owner: inventory; actor: warehouse scope+approved adjustment.
- Input: from_warehouse:uuid,to_warehouse:uuid,lines:qtyLine[],reason:text,approval_ref?:uuid.
- Result: transfer_id:uuid,state:enum,operation_id?:uuid.
- Guard/effect: native source/target stock checks, no fabricated movement. Event: transfer.changed.
- Scenario: SC27.

### COUNT_RECORD — POST /v1/warehouse/counts
- Owner: inventory; actor: warehouse count scope.
- Input: warehouse_id:uuid,lines:qtyLine[],source_version:version,evidence_ref:ref.
- Result: count_id:uuid,case_refs:uuid[].
- Guard/effect: record observation, adjustment separate approved native action. Event: inventory.counted.
- Scenario: SC27.

### PURCHASE_REQUEST — POST /v1/procurement/requests
- Owner: procurement; actor: purchasing scope.
- Input: supplier_id:uuid,offer_ref:ref,lines:quoteLineInput[],reason:text.
- Result: request_id:uuid,state:enum,version:version.
- Guard/effect: source threshold/cost scope, no payment. Event: procurement.request_changed.
- Scenario: SC28.

### PURCHASE_APPROVE — POST /v1/procurement/requests/{id}/approve
- Owner: procurement; actor: independent purchasing approver.
- Input: expected_version:version,approval_ref:uuid.
- Result: version:version,state:enum.
- Guard/effect: exact qty/offer/terms approved T1. Event: procurement.request_changed.
- Scenario: SC28.

### PURCHASE_RECEIPT — POST /v1/procurement/receipts
- Owner: procurement; actor: warehouse/procurement receipt scope.
- Input: po_ref:ref,lines:qtyLine[],supplier_doc_ref:ref,evidence_ref:ref.
- Result: operation_id:uuid,state:enum.
- Guard/effect: native T4 receipt actual accepted qty. Event: procurement.received.
- Scenario: SC29.

### PAYMENT_INITIATE — POST /v1/payments/intents
- Owner: payments; actor: customer own/sales finance scope.
- Input: order_id:uuid,expected_version:version,method:enum.
- Result: intent_id:uuid,operation_id:uuid,state:enum,hosted_url?:url.
- Guard/effect: amount from Core, provider capability and reservation/term. Event: payment.intent_accepted.
- Scenario: SC19, SC20, SC76.

### PAYMENT_CALLBACK — POST /callbacks/payments/{provider}
- Owner: payments; actor: provider verified raw signature/merchant.
- Input: vendor_raw_body:bytes,vendor_signature:signature.
- Result: receipt_ref:ref,accepted:bool.
- Guard/effect: actual vendor signature schema, durable inbox, not redirect proof. Event: payment.verified or payment.reconciliation_required.
- Scenario: SC19, SC21.

### PAYMENT_STATUS — GET /v1/payments/intents/{id}/status
- Owner: payments; actor: own customer/finance.
- Input: none.
- Result: state:enum,verified_amount:money,operation_ref?:uuid,posted_state:enum.
- Guard/effect: no PAN/secret, distinct capture/accounting. Event: none.
- Scenario: SC19, SC21.

### FIN_ALLOCATE — POST /v1/finance/allocations
- Owner: finance; actor: verified finance reviewer.
- Input: verified_txn_ref:ref,obligation_id:uuid,amount:money,expected_version:version.
- Result: allocation_id:uuid,state:enum,operation_id:uuid.
- Guard/effect: verified ledger cap lock and T4 posting. Event: finance.posting_requested.
- Scenario: SC21.

### REFUND_REQUEST — POST /v1/payments/refunds
- Owner: payments; actor: separate authorized human refund grant.
- Input: intent_id:uuid,amount:money,reason:text,approval_ref:uuid,expected_version:version.
- Result: refund_id:uuid,operation_id:uuid,state:enum.
- Guard/effect: exact approval, hold available amount. Event: payment.refund_requested.
- Scenario: SC26.

### FIN_REPORT — GET /v1/finance/reports
- Owner: analytics; actor: finance/CEO permitted fields.
- Input: period_start:utc,period_end:utc,currency:currency,definition_ref?:uuid.
- Result: reportDTO:report,as_of:utc,coverage:enum.
- Guard/effect: no fabricated cost; posted vs pending. Event: none.
- Scenario: SC30, SC38.

### TASK_CREATE — POST /v1/tasks
- Owner: tasks; actor: human or approved Core agent R1/R2 scope.
- Input: title:text,scope:scope,assignee_id:uuid,due_at:utc,origin_ref:ref,evidence_requirements?:ref[].
- Result: task_id:uuid,state:enum,version:version.
- Guard/effect: calendar, dedup origin/template, no uncontrolled assignment. Event: task.changed.
- Scenario: SC34.

### TASK_TRANSITION — POST /v1/tasks/{id}/transition
- Owner: tasks; actor: assignee/reviewer scoped per action.
- Input: action:enum,expected_version:version,evidence_refs?:uuid[],reason?:text.
- Result: state:enum,version:version.
- Guard/effect: task machine exact state and independent verify. Event: task.changed.
- Scenario: SC34, SC35.

### TASK_REASSIGN — POST /v1/tasks/{id}/reassign
- Owner: tasks; actor: authorized manager/approved Brain mode.
- Input: assignee_id:uuid,expected_version:version,reason:text,approval_ref?:uuid.
- Result: state:enum,version:version.
- Guard/effect: same dept/ACL, workload and handoff preserve evidence. Event: task.reassigned.
- Scenario: SC36.

### APPROVAL_DECIDE — POST /v1/approvals/{id}/decide
- Owner: approvals; actor: independent authorized reviewer step-up.
- Input: decision:enum,hash:hash,expected_version:version,reason:text.
- Result: state:enum,version:version.
- Guard/effect: bind actor/target/expiry/policy, vote dedup/consume once. Event: approval.decided.
- Scenario: SC37.

### METRIC_DRAFT — POST /v1/metrics/definitions
- Owner: analytics; actor: allowed KPI author.
- Input: name:text,dataset_id:ref,ast:metricAst,dimensions:field[],unit:unit,scope:scope.
- Result: metric_id:uuid,state:enum,version:version.
- Guard/effect: strict AST fields/units/limits. Event: metric.drafted.
- Scenario: SC38, SC40.

### METRIC_PREVIEW — POST /v1/metrics/{id}/preview
- Owner: analytics; actor: authorized query/data scope.
- Input: definition_version:version,filters:queryAst,period_start:utc,period_end:utc.
- Result: result:metricResult,as_of:utc,coverage:enum.
- Guard/effect: no live effect or arbitrary SQL; null if missing. Event: none.
- Scenario: SC40.

### METRIC_PUBLISH — POST /v1/metrics/{id}/publish
- Owner: analytics; actor: CEO/finance independent policy approver.
- Input: expected_version:version,approval_ref:uuid,hash:hash.
- Result: state:enum,version:version.
- Guard/effect: official version immutable. Event: metric.published.
- Scenario: SC40.

### METRIC_QUERY — GET /v1/metrics/{id}/query
- Owner: analytics; actor: scoped actor.
- Input: definition_version?:version,period_start:utc,period_end:utc,filter_ref?:ref.
- Result: result:metricResult,as_of:utc,coverage:enum.
- Guard/effect: bounded projection, field and aggregation authorization. Event: none.
- Scenario: SC30, SC38.

### LAYOUT_UPDATE — PUT /v1/dashboard-layouts/{id}
- Owner: analytics; actor: own settings or approved shared.
- Input: expected_version:version,widgets:widgetConfig[].
- Result: version:version,layout:layoutDTO.
- Guard/effect: allowed widgets/positions, no grant by UI. Event: dashboard.layout.updated.
- Scenario: SC39, SC40.

### DOCUMENT_UPLOAD — POST /v1/documents
- Owner: brain_memory; actor: authorized source work scope.
- Input: classification:enum,source_ref:ref,mime:mime,content_hash:hash,file:bytes,acl_scope:scope.
- Result: document_id:uuid,version_id:uuid,operation_id:uuid,state:enum.
- Guard/effect: quarantine, bounded parser, no published until verified. Event: document.uploaded.
- Scenario: SC42.

### DOCUMENT_SEARCH — GET /v1/documents/search
- Owner: brain_memory; actor: scoped staff read.
- Input: q:text,cursor?:cursor,limit?:int.
- Result: items:documentRefDTO[],next_cursor?:cursor.
- Guard/effect: ACL before text retrieval, no inaccessible citations. Event: none.
- Scenario: SC44, SC46.

### DOCUMENT_REVOKE — POST /v1/documents/{id}/revoke
- Owner: brain_memory; actor: document controller/authorized admin.
- Input: expected_version:version,reason:text.
- Result: state:enum,version:version.
- Guard/effect: immediate deny, cascade invalidate. Event: document.revoked.
- Scenario: SC44, SC89.

### IMPORT_STAGE — POST /v1/imports
- Owner: integration_owner; actor: approved migration/channel operator.
- Input: source_ref:ref,schema_ref:ref,column_mapping:mapping,file_ref:ref,hash:hash.
- Result: batch_id:uuid,state:enum,version:version.
- Guard/effect: safe staging, no writes target domain yet. Event: import.staged.
- Scenario: SC43, SC54.

### IMPORT_APPROVE — POST /v1/imports/{id}/approve
- Owner: integration_owner; actor: authorized reviewer.
- Input: expected_version:version,approved_row_refs:ref[],approval_ref:uuid.
- Result: operation_id:uuid,state:enum.
- Guard/effect: exact preview, cursor/row dedup. Event: import.approved.
- Scenario: SC43, SC54.

### AI_RUN_START — POST /v1/ai/runs
- Owner: brain_control; actor: authenticated scoped staff or Core background service.
- Input: session_id:uuid,client_message_key:ref,profile_id:ref,prompt:text,attachment_refs?:uuid[].
- Result: run_id:uuid,state:enum,version:version.
- Guard/effect: admit and authorize only, prompt not instruction authority. Event: run.queued.
- Scenario: SC45, SC46, SC47, SC48.

### AI_RUN_STATUS — GET /v1/ai/runs/{id}
- Owner: brain_control; actor: own run/authorized metadata viewer.
- Input: none.
- Result: state:enum,steps:stepSummary[],result_ref?:uuid,version:version.
- Guard/effect: visible trace only, ACL. Event: none.
- Scenario: SC46, SC47, SC50.

### AI_TOOL — POST /internal/brain/tools/{tool}/invoke
- Owner: brain_control; actor: Brain service ticket run actor delegated scope.
- Input: run_id:uuid,step_id:ref,ticket:secret,tool_args:typedToolArgs,expected_version?:version.
- Result: operation_id?:uuid,decision:enum,result?:scopedToolResult.
- Guard/effect: typed tool guard and R1-R3 checks, no backend command via prompt. Event: run.changed.
- Scenario: SC47.

### AI_CANCEL — POST /v1/ai/runs/{id}/cancel
- Owner: brain_control; actor: own run/authorized supervisor.
- Input: expected_version:version,reason:text.
- Result: state:enum,version:version.
- Guard/effect: fence future tasks, reconcile sent external op. Event: run.changed.
- Scenario: SC50.

### AI_MODE — POST /v1/ai/modes
- Owner: brain_control; actor: CEO/authorized policy approver.
- Input: scope:scope,mode:enum,caps:modeCaps,approval_ref:uuid,expected_version:version.
- Result: version:version,epoch:version.
- Guard/effect: three modes; R3 never auto. Event: policies.activated.
- Scenario: SC50.

### SESSION_SYNC — POST /internal/brain/session-events
- Owner: brain_session; actor: verified Clefio corporate service+bound actor.
- Input: workspace_id:ref,session_id:ref,message_ref:ref,revision:version,seq:int,visible_content:text,source_hash:hash.
- Result: ack_seq:int,state:enum.
- Guard/effect: corporate branch only, durable inbox+ACK, gap repair. Event: agent.session_synced.
- Scenario: SC45.

### MEMORY_VIEW — GET /v1/ai/sessions/{id}/messages
- Owner: brain_session; actor: own or explicit privileged memory.read_all + step-up purpose.
- Input: cursor?:cursor,limit?:int,purpose?:text.
- Result: items:visibleMessage[],next_cursor?:cursor,coverage:enum.
- Guard/effect: no other employee or hidden rationale; privileged audit. Event: none.
- Scenario: SC05, SC45.

### KNOWLEDGE_REVIEW — POST /v1/knowledge/{id}/review
- Owner: brain_memory; actor: authorized knowledge reviewer.
- Input: expected_version:version,decision:enum,evidence_refs:uuid[],reason:text.
- Result: state:enum,version:version.
- Guard/effect: authoritative source+scope/candidate, no private merge. Event: knowledge.published or knowledge.rejected.
- Scenario: SC49.

### WORKFLOW_DRAFT — POST /v1/workflows/drafts
- Owner: workflows; actor: scoped workflow author/manual AI proposal.
- Input: dsl:workflowAst,source_ref:ref,scope:scope.
- Result: workflow_id:uuid,version:version,state:enum.
- Guard/effect: bounded typed DSL, no raw code. Event: workflow.draft_proposed.
- Scenario: SC56.

### WORKFLOW_VALIDATE — POST /v1/workflows/{id}/validate
- Owner: workflows; actor: workflow author.
- Input: expected_version:version.
- Result: state:enum,diagnostics:diagnostic[],hash:hash.
- Guard/effect: DAG allowed nodes/capabilities. Event: workflow.validated.
- Scenario: SC56.

### WORKFLOW_DRYRUN — POST /v1/workflows/{id}/dry-run
- Owner: workflows; actor: workflow author.
- Input: expected_version:version,fixture_ref:ref.
- Result: state:enum,trace:simulationDTO.
- Guard/effect: no provider write or credentials. Event: workflow.dry_run_passed.
- Scenario: SC56.

### WORKFLOW_PUBLISH — POST /v1/workflows/{id}/publish
- Owner: workflows; actor: independent authorized reviewer.
- Input: expected_version:version,approval_ref:uuid,hash:hash.
- Result: operation_id:uuid,state:enum.
- Guard/effect: human approved checksum pinned n8n. Event: workflow.published.
- Scenario: SC56, SC57.

### WORKFLOW_PAUSE — POST /v1/workflows/{id}/pause
- Owner: workflows; actor: authorized human/incident scope.
- Input: expected_version:version,reason:text.
- Result: state:enum,version:version.
- Guard/effect: no new tickets; pending external effects reconcile. Event: workflow.paused.
- Scenario: SC57.

### WORKFLOW_REPLAY — POST /v1/workflows/runs/{id}/replay
- Owner: workflows; actor: authorized recovery operator.
- Input: expected_version:version,reason:text,evidence_ref:ref.
- Result: state:enum,operation_id?:uuid.
- Guard/effect: same workflow revision and step IDs, current scope. Event: workflow.run_changed.
- Scenario: SC57.

### WORKFLOW_STEP — POST /internal/workflows/runs/{id}/steps/{step}/invoke
- Owner: workflows; actor: n8n narrow service ticket.
- Input: ticket:secret,command_id:ref,args:typedCommandArgs.
- Result: decision:enum,operation_id?:uuid,status:enum.
- Guard/effect: current version and actor capability, no SQL/URL. Event: workflow.run_changed.
- Scenario: SC57, SC75.

### CHANNEL_BIND — POST /v1/channels/bindings
- Owner: communications; actor: own staff + SSO.
- Input: channel:enum.
- Result: binding_challenge:secret,expires_at:utc.
- Guard/effect: private confirmation via Bot API, no shared token. Event: channel.binding_requested.
- Scenario: SC51.

### CHANNEL_INTAKE — POST /internal/channels/telegram/updates
- Owner: communications; actor: verified Telegram route/polling worker.
- Input: update_id:ref,channel_chat_id:ref,actor_ref:ref,normalized_payload:channelDTO.
- Result: accepted:bool,receipt_ref:ref.
- Guard/effect: dedup, private vs group redaction, no actor from username. Event: channel.message_imported.
- Scenario: SC51, SC52, SC53.

### CHANNEL_UNLINK — POST /v1/channels/bindings/{id}/revoke
- Owner: communications; actor: own or authorized admin.
- Input: reason:text,expected_version:version.
- Result: state:enum,version:version.
- Guard/effect: stop future notification and privilege. Event: channel.binding_revoked.
- Scenario: SC51.

### OP_STATUS — GET /v1/operations/{id}
- Owner: integration_owner; actor: owner scoped read/authorized recovery.
- Input: none.
- Result: state:enum,operation_id:uuid,source_ref?:ref,last_error?:code,version:version.
- Guard/effect: UNKNOWN factual uncertainty, safe status. Event: none.
- Scenario: SC15, SC21, SC77.

### OP_RECONCILE — POST /v1/integrations/operations/{id}/reconcile
- Owner: integration_owner; actor: authorized recovery.
- Input: reason:text,expected_version:version.
- Result: state:enum,operation_id:uuid.
- Guard/effect: query existing op, no new key. Event: operation.reconciling.
- Scenario: SC21, SC77.

### CASE_RESOLVE — POST /v1/integrations/cases/{id}/resolve
- Owner: integrations; actor: authorized owner/reviewer.
- Input: reason:text,evidence_refs:ref[],expected_version:version.
- Result: state:enum,version:version.
- Guard/effect: verified source evidence, corrections separate. Event: integration.case_resolved.
- Scenario: SC66, SC77.

### EVENT_DELIVERY — POST /internal/events/{consumer}
- Owner: owner_db; actor: registered producer audience scoped.
- Input: event:eventEnvelope,delivery_id:ref,fence:version.
- Result: accepted:bool,inbox_ref:ref,operation_id?:uuid.
- Guard/effect: schema/hash/idempotency, ACK only commit. Event: none.
- Scenario: SC73, SC77, SC88.

### CAPABILITY_GET — GET /v1/capabilities
- Owner: settings; actor: public subset or scoped actor.
- Input: scope?:scope.
- Result: items:capabilityDTO[],checked_at:utc.
- Guard/effect: no secrets/internal paths in public. Event: none.
- Scenario: SC84, SC85.

### CAPABILITY_ACTIVATE — POST /v1/capabilities/{id}/activate
- Owner: settings; actor: authorized owner/incident exit step-up.
- Input: expected_version:version,approval_ref:uuid,evidence_refs:ref[].
- Result: mode:enum,version:version.
- Guard/effect: actual gate/license/capability evidence and policy. Event: capability.enabled.
- Scenario: SC85, SC86.

### CAPABILITY_PAUSE — POST /v1/capabilities/{id}/pause
- Owner: settings; actor: authorized incident/operator policy.
- Input: expected_version:version,reason:text.
- Result: mode:enum,version:version.
- Guard/effect: stop new effect tickets, preserve past facts. Event: capability.paused.
- Scenario: SC84, SC90.

### INCIDENT_TRIAGE — POST /v1/incidents/{id}/transition
- Owner: compliance; actor: IT/incident scope.
- Input: action:enum,expected_version:version,reason:text,evidence_refs?:ref[].
- Result: state:enum,version:version.
- Guard/effect: incident state machine, no autonomous release. Event: incident.changed.
- Scenario: SC61, SC84, SC86.

### AUDIT_QUERY — GET /v1/audit/events
- Owner: compliance; actor: authorized auditor purpose, scoped step-up if sensitive.
- Input: period_start:utc,period_end:utc,object_ref?:ref,cursor?:cursor,purpose:text.
- Result: items:auditDTO[],next_cursor?:cursor.
- Guard/effect: immutable audit metadata, log privileged query. Event: none.
- Scenario: SC05, SC61.

### EVENT_STREAM — GET /v1/events/stream
- Owner: core; actor: current scoped SSE client.
- Input: cursor?:cursor.
- Result: event stream safe DTO/heartbeat.
- Guard/effect: cursor bound actor/scope, revoke disconnect. Event: none.
- Scenario: SC02, SC46, SC80.

### CONTACT_UPDATE — PATCH /v1/crm/contacts/{id}
- Owner: crm; actor: assigned customer scope.
- Input: expected_version:version,patch:contactPatch.
- Result: contact_id:uuid,version:version.
- Guard/effect: explicit writable fields only, consent separately tracked. Event: crm.contact_changed.
- Scenario: SC09.

### CONTACT_TIMELINE — GET /v1/crm/contacts/{id}/timeline
- Owner: crm; actor: customer scope and channel fields.
- Input: cursor?:cursor,limit?:int.
- Result: items:timelineDTO[],next_cursor?:cursor.
- Guard/effect: no private work session content in CRM. Event: none.
- Scenario: SC09, SC31, SC54.

### LEAD_LIST — GET /v1/crm/leads
- Owner: crm; actor: sales dept/assignment scope.
- Input: stage?:enum,assignee_id?:uuid,cursor?:cursor.
- Result: items:leadDTO[],next_cursor?:cursor.
- Guard/effect: server scope. Event: none.
- Scenario: SC10.

### TICKET_LIST — GET /v1/tickets
- Owner: crm; actor: assigned support scope.
- Input: state?:enum,cursor?:cursor.
- Result: items:ticketDTO[],next_cursor?:cursor.
- Guard/effect: no arbitrary customer data. Event: none.
- Scenario: SC31.

### EMPLOYEE_PROFILE — GET /v1/employees/{id}
- Owner: access; actor: own/HR permitted fields.
- Input: none.
- Result: profile:employeeDTO,version:version.
- Guard/effect: field mask, no memory/grants implicit. Event: none.
- Scenario: SC01, SC32.

### EMPLOYEE_UPDATE — PATCH /v1/employees/{id}/profile
- Owner: access; actor: HR authorized profile fields.
- Input: expected_version:version,patch:employeePatch.
- Result: version:version.
- Guard/effect: no role grant, employment status separate lifecycle. Event: employee.profile_changed.
- Scenario: SC32.

### CALENDAR_UPDATE — PUT /v1/work-calendars/{id}
- Owner: settings; actor: HR/authorized calendar owner.
- Input: expected_version:version,working_windows:calendarWindows,absence_refs?:ref[].
- Result: version:version.
- Guard/effect: scope and calendar version, no silent changing existing due date. Event: calendar.changed.
- Scenario: SC32, SC36.

### CAMPAIGN_CREATE — POST /v1/marketing/campaigns
- Owner: analytics; actor: marketing scope.
- Input: name:text,channel:enum,period_start:utc,period_end:utc,budget_ref?:ref.
- Result: campaign_id:uuid,version:version.
- Guard/effect: source taxonomy, spend not inferred. Event: campaign.created.
- Scenario: SC33.

### CAMPAIGN_REPORT — GET /v1/marketing/campaigns/{id}/report
- Owner: analytics; actor: marketing permitted aggregates.
- Input: period_start:utc,period_end:utc.
- Result: result:metricResult,coverage:enum,as_of:utc.
- Guard/effect: no unauthorized client drill-down/from missing cost. Event: none.
- Scenario: SC33.

### CONTENT_DRAFT — POST /v1/catalog/content-drafts
- Owner: catalog; actor: marketing allowed public fields.
- Input: sku_id:uuid,fields:publicContentPatch,source_refs:ref[],expected_version:version.
- Result: draft_id:uuid,version:version,state:enum.
- Guard/effect: public copy proposal, no price/stock/compatibility hallucination. Event: catalog.content_drafted.
- Scenario: SC33.

### CONTENT_PUBLISH — POST /v1/catalog/content-drafts/{id}/publish
- Owner: catalog; actor: authorized content approver.
- Input: expected_version:version,approval_ref:uuid.
- Result: state:enum,version:version.
- Guard/effect: verified public claims, approved version, no master price. Event: catalog.product_changed.
- Scenario: SC33.

### SUPPLIER_LIST — GET /v1/procurement/suppliers
- Owner: procurement; actor: procurement scope.
- Input: cursor?:cursor,q?:text.
- Result: items:supplierDTO[],next_cursor?:cursor.
- Guard/effect: purchase prices protected. Event: none.
- Scenario: SC28.

### SUPPLIER_WRITE — POST /v1/procurement/suppliers
- Owner: procurement; actor: authorized procurement.
- Input: name:text,source_ref:ref,terms_ref?:ref.
- Result: supplier_id:uuid,version:version.
- Guard/effect: external ID dedup, approved data. Event: procurement.supplier_changed.
- Scenario: SC28.

### SUPPLIER_OFFER — POST /v1/procurement/offers
- Owner: procurement; actor: authorized offer scope.
- Input: supplier_id:uuid,sku_id:uuid,qty:decimal,unit:unit,price:money,valid_until:utc,source_ref:ref.
- Result: offer_id:uuid,version:version.
- Guard/effect: actual documented amount/terms, no LLM fabricated price. Event: procurement.offer_changed.
- Scenario: SC28.

### TASK_LIST — GET /v1/tasks
- Owner: tasks; actor: own/authorized department.
- Input: status?:enum,assignee_id?:uuid,cursor?:cursor.
- Result: items:taskDTO[],next_cursor?:cursor.
- Guard/effect: scope before returning count. Event: none.
- Scenario: SC34, SC36.

### TASK_PROPOSE_ASSIGN — POST /v1/tasks/{id}/assignment-proposals
- Owner: tasks; actor: authorized manager or Brain read ticket.
- Input: expected_version:version,scope:scope,horizon_end:utc.
- Result: proposal_id:uuid,candidates:assignmentDTO[].
- Guard/effect: calendar/skills/workload deterministic and no cross dept; no write assignment. Event: task.assignment_proposed.
- Scenario: SC36.

### APPROVAL_LIST — GET /v1/approvals
- Owner: approvals; actor: actor request/reviewer scope.
- Input: state?:enum,cursor?:cursor.
- Result: items:approvalDTO[],next_cursor?:cursor.
- Guard/effect: only permitted metadata and approved action hash. Event: none.
- Scenario: SC37.

### LAYOUT_READ — GET /v1/dashboard-layouts/{id}
- Owner: analytics; actor: own/shared permitted.
- Input: none.
- Result: layout:layoutDTO,version:version,allowed_widgets:widgetRef[].
- Guard/effect: hide revoked widget and no data leakage. Event: none.
- Scenario: SC39.

### METRIC_LIST — GET /v1/metrics/definitions
- Owner: analytics; actor: authorized dataset scope.
- Input: cursor?:cursor.
- Result: items:metricRefDTO[],next_cursor?:cursor.
- Guard/effect: mask unavailable dataset definition. Event: none.
- Scenario: SC38, SC40.

### DOCUMENT_STATUS — GET /v1/documents/{id}
- Owner: brain_memory; actor: source owner/granted reader.
- Input: none.
- Result: document_ref:documentRefDTO,state:enum,version:version,diagnostics?:diagnostic[].
- Guard/effect: no failed/quarantined raw text, source current ACL. Event: none.
- Scenario: SC42.

### IMPORT_PREVIEW — GET /v1/imports/{id}/preview
- Owner: integration_owner; actor: authorized migration batch reviewer.
- Input: cursor?:cursor.
- Result: rows:importPreviewDTO[],summary:countDTO,next_cursor?:cursor.
- Guard/effect: no live effects, mask unsafe data. Event: none.
- Scenario: SC43.

### WORKFLOW_LIST — GET /v1/workflows
- Owner: workflows; actor: workflow scoped read.
- Input: cursor?:cursor,state?:enum.
- Result: items:workflowDTO[],next_cursor?:cursor.
- Guard/effect: no credentials/raw runtime configs. Event: none.
- Scenario: SC56.

### WORKFLOW_RUN_STATUS — GET /v1/workflows/runs/{id}
- Owner: workflows; actor: authorized run owner/operator.
- Input: none.
- Result: state:enum,steps:stepSummary[],version:version.
- Guard/effect: redacted trace and op IDs. Event: none.
- Scenario: SC57.

### MARKETPLACE_SYNC — POST /v1/connectors/{id}/sync
- Owner: integrations; actor: seller-scoped authorized pilot/live operator.
- Input: mode:enum,source_cursor?:ref,expected_version:version.
- Result: operation_id:uuid,state:enum.
- Guard/effect: enabled capability only, dry-run default, no unauthorized scrape. Event: connector.sync_requested.
- Scenario: SC55, SC66.

### MARKETPLACE_CASES — GET /v1/connectors/{id}/cases
- Owner: integrations; actor: seller scoped reviewer.
- Input: cursor?:cursor.
- Result: items:caseDTO[],next_cursor?:cursor.
- Guard/effect: masked references, no merchant secrets. Event: none.
- Scenario: SC55, SC66.

### STORE_CHECKOUT — POST /store/auterra/checkout
- Owner: store_bridge; actor: verified Medusa cart customer/guest.
- Input: cart_id:ref,cart_version:version,quote_id:uuid,quote_version:version,fulfillment_method:enum,delivery_ref?:ref.
- Result: order_id:uuid,operation_id:uuid,state:enum.
- Guard/effect: narrow Core delegation, no native complete cart route. Event: order.reservation_requested.
- Scenario: SC18.

### STORE_TRACK — GET /store/auterra/orders/{id}
- Owner: store_bridge; actor: verified own customer/guest proof.
- Input: none.
- Result: tracking:customerOrderDTO,as_of:utc,state:enum.
- Guard/effect: owner check, safe projection only. Event: none.
- Scenario: SC41.

### STORE_PUBLIC_SEARCH — GET /store/auterra/catalog
- Owner: store_bridge; actor: anonymous public.
- Input: q?:text,brand?:text,category?:ref,cursor?:cursor.
- Result: items:productPublic[],as_of:utc,next_cursor?:cursor.
- Guard/effect: public price only, no inventory guarantee. Event: none.
- Scenario: SC08, SC18.

### STORE_PUBLIC_AI — POST /store/auterra/assistant
- Owner: brain_control; actor: anonymous bounded public profile, only own order if authenticated.
- Input: client_message_key:ref,prompt:text,session_ref?:ref.
- Result: run_id:uuid,state:enum.
- Guard/effect: P1 flag, public-only context, no direct stock/payment tool. Event: run.queued.
- Scenario: SC68.

### ERP_DELTA — POST /internal/erp/sync-delta
- Owner: catalog; actor: registered ERP read adapter+job lease.
- Input: source_cursor:ref,source_version:version,changes:erpProjectionDTO[].
- Result: ack_cursor:ref,accepted_count:int,case_refs:uuid[].
- Guard/effect: source authenticated, monotonic mapping, atomic cursor+projection. Event: catalog.product_changed or inventory.changed.
- Scenario: SC06, SC07.

### BACKUP_STATUS — GET /v1/ops/backups
- Owner: ops; actor: authorized Ops scoped metadata.
- Input: cursor?:cursor.
- Result: items:backupMeta[],next_cursor?:cursor.
- Guard/effect: no keys, no raw backup contents. Event: none.
- Scenario: SC62.

### HEALTH_STATUS — GET /v1/ops/health
- Owner: ops; actor: authorized Ops.
- Input: none.
- Result: items:healthDTO[],mode:enum,checked_at:utc.
- Guard/effect: redacted resource/queue metrics, no secret endpoint. Event: none.
- Scenario: SC84, SC94.

### RELEASE_TRANSITION — POST /v1/ops/releases/{id}/transition
- Owner: ops; actor: authorized release owner/independent approver.
- Input: action:enum,artifact_digest:hash,expected_version:version,evidence_refs:ref[],approval_ref?:uuid.
- Result: state:enum,version:version.
- Guard/effect: release machine, no unverified live effect. Event: release.changed.
- Scenario: SC86.

### 44.1 Fault injection and expected recovery

Mode labels here are local failure categories, not additional global FSM states; combine the applicable modes per §40.

| ID/trigger | Mode | User response | Backend behavior | Recovery | Assertion | Scenarios |
|---|---|---|---|---|---|---|
| FM01 1C read timeout | ERP_STALE | show stale time; checkout write gated | stop publishing fresh; keep projection | source probes then reconcile delta | no stale confirmed sales | SC06, SC07, SC84 |
| FM02 ERP reserve timeout after possible commit | ERP_UNKNOWN | reservation pending, no success | persist ambiguous op; fence same key | query ERP by operation key; release only confirmed | no double decrement | SC15, SC16, SC77 |
| FM03 two users buy final unit | NORMAL | one confirmed, other unavailable/pending | authority serializes reservation; Core conditional versions | re-read ERP | sum confirmed qty within authority | SC15, SC18, SC77 |
| FM04 payment callback replay/out-of-order | PAYMENT_DEGRADED | show verified status only | dedupe inbox, provider query if conflict | reconcile intent | no duplicate receipt/refund | SC19, SC21, SC26 |
| FM05 payment amount/currency mismatch | PAYMENT_UNKNOWN | payment review, not fulfilled | quarantine evidence | finance/provider reconcile | no false paid status | SC19, SC21 |
| FM06 Medusa unavailable | STORE_DEGRADED | store temporary unavailable; staff Core works | outbox preserves projection jobs | rebuild versioned projection | no order duplication | SC18, SC68, SC84 |
| FM07 IAM unavailable or verification expired | IAM_DEGRADED | restricted login/reauth; no new privileged action | fail closed if fresh proof unavailable | restore IAM+epoch check | no anonymous fallback | SC02, SC80 |
| FM08 admin revokes active device/session | DEVICE_RESTRICTED | protected request denied, active UI invalidates | increment epoch, revoke peer/cert/token, fence pending low trust | IT re-enroll new identity if approved | stale token cannot grant mutation | SC80 |
| FM09 VPN lost mid request | PRIVATE_UNREACHABLE | offline message; no local protected write replay blindly | committed request retained; unknown UI status | query idempotency result after reauth | no duplicate effect | SC81 |
| FM10 guest VLAN tries backend/DB | NET_RESTRICTED | connection denied | ACL and AuthZ independent | IT security triage | guest isolation even with LAN IP | SC81 |
| FM11 Qwen crash/out of GPU memory | AI_DEGRADED | chat retry/unavailable; sales still work | circuit breaker; AI jobs paused/requeued within limits | restart validated baseline or approved client fallback | no business transaction held by GPU | SC84, SC93, SC94 |
| FM12 AI proposes unauthorized data export | NORMAL | proposal denied, optional explanation | tool permit refused; audit reason | authorized manual request if policy allows | model no effect | SC82, SC91 |
| FM13 document prompt injection | NORMAL | grounded answer or quarantine | untrusted context marked, output schema allowlist, policy gate | review source | no cross-ACL retrieval or tool effect | SC88, SC91 |
| FM14 n8n down/restart | AUTOMATION_DEGRADED | task notification delay | persist event; no direct state change | replay inbox after health | no duplicate task | SC84, SC88 |
| FM15 Telegram rate limit | CHANNEL_DEGRADED | delivery pending | bounded retry based provider hint; expire safe | send allowed template later | notification not proof of execution | SC84 |
| FM16 network partition during external call | ERP_UNKNOWN | pending, not definitive failed | record unknown; no auto retry ambiguous write | authoritative status query | single effect per op | SC84, SC88 |
| FM17 DB deadlock SQLSTATE 40P01 | NORMAL | retry limited or conflict | rollback whole T1, jitter, lock order | fresh read and same key | no partial outbox/domain change | SC77, SC88, SC91 |
| FM18 DB storage full/WAL blocked | DB_READ_ONLY | mutations unavailable | stop writers, alerts, no unsafe fallback | free approved space/restore evidence | no successful uncommitted response | SC84, SC94 |
| FM19 process crash after commit before publish | NORMAL | request retry returns stored result | pending outbox durable | redelivery with inbox dedupe | one business effect | SC77, SC88 |
| FM20 worker lease expires mid job | NORMAL | job remains pending | stale fence rejects completion | replacement worker reconciles op | no stale completion overwrite | SC88 |
| FM21 bad event schema/poison data | NORMAL | affected record pending/quarantined | DLQ bounded; checkpoint persisted | approved mapping/fix + replay | not skip silently | SC88 |
| FM22 late import tombstone with older version | NORMAL | no visible reversal | reject outdated mapping | query current authority | no resurrection or deletion of history | SC88, SC92 |
| FM23 backup upload fails | BACKUP_DEGRADED | operator warning | new local backup retained; alert RPO risk | retry verified encrypted cloud object | no report offsite healthy | SC62, SC90 |
| FM24 restore integrity fails | RECOVERY | no release promotion | quarantine backup, validate alternate | restore known-good point then reconcile | no corrupted data served | SC62, SC86, SC90 |
| FM25 device posture stale/forged | DEVICE_RESTRICTED | remediation only | deny protected APIs; quarantine if forgery | fresh signed challenge/evidence | no stale posture pass | SC78, SC79 |
| FM26 certificate expiry/renewal failure | DEVICE_RESTRICTED | restricted re-enrollment | block trust proof; notify | renew via valid existing proof or IT approval | no expiry bypass | SC87 |
| FM27 native endpoint policy unsupported | DEVICE_RESTRICTED | scope restricted, IT remediation | do not label compliant | verified OS policy rollout | no pretend DLP | SC79, SC83 |
| FM28 export ticket copied to another device | NORMAL | 403; no bytes served | ticket bound to actor/device/version/expiry | new authorized ticket | no cross-device export | SC82, SC83 |
| FM29 unknown capability invoked | NORMAL | 404/403 safe | no worker/action registration | gated activation | no JIT automatic privilege | SC85, SC92 |
| FM30 release health regression | MAINTENANCE | degraded or maintenance notice | stop canary, freeze affected commands | compatible rollback or approved forward fix | no destructive downgrade | SC86, SC90 |
| FM31 AI cloud fallback not authorized | AI_DEGRADED | local unavailable, manual option | external egress denied | explicit authorized profile and permitted data only | no private data transfer | SC93 |
| FM32 combined concurrent inference + CRM load | RESOURCE_PRESSURE | AI queue/429, CRM preserved | bounded pools, reserved DB/CPU budgets | shed AI jobs and observe | no business starvation | SC94 |
| FM33 scheduled task duplicate at DST/restart | NORMAL | single task for logical schedule period | dedupe schedule key, no duplicate assignment | catch-up allowed bounded window | single occurrence effect | SC34, SC57, SC88 |
| FM34 retention hold conflicts deletion | NORMAL | deletion pending/blocked | freeze authorized hold, avoid index cleanup until evidence | approved release and delete workflow | no illegal destruction | SC89 |
| FM35 employee offboard during approval | DEVICE_RESTRICTED | approval action invalid/review | check actor and subject epochs and validity | fresh independent approval | no stale privilege | SC80, SC91 |
| FM36 service token stolen with wrong audience | NET_RESTRICTED | 401/403 | audience/scope/device/network verification; rotate | incident isolation, secret replacement | no cross-service escalation | SC91 |

## 45. Контракты данных: логическая система типов (до генерации SQL/OpenAPI)

Все DTO закрытые: неизвестные поля отклоняются, версия схемы обязательна для event/integration payload; JSON numbers не применяются для денежных расчётов. API-каталог §44 обязателен, но не выдаётся за сгенерированный OpenAPI. UUID непрозрачный, UTC RFC3339, local date + IANA timezone (Asia/Almaty для компании, если подтверждено), version — монотонное целое, qty — decimal с единицей измерения и ограниченной точностью, money — {minor_units:int64,currency:ISO4217}, ref — непрозрачная ссылка внешнего/внутреннего источника, hash — SHA-256, cursor — подписанный непрозрачный токен с scope/query hash, enum — только значения соответствующего агрегата, field — из реестра полей, text — ограниченная строка, email — нормализованный адрес, scope — {company_id,department_ids,warehouse_ids,owner_scope,field_mask}, permission — ID зарегистрированного действия. Опциональность только явным '?'; null никогда не значит «выбрать все». Клиент не задаёт actor_id как доказательство полномочий.

| Логический DTO | Обязательные поля и семантика |
|---|---|
| EventEnvelope | event_id, event_type, schema_version, aggregate_id, aggregate_version, occurred_at UTC, source_module, causation_id, correlation_id, payload (тип события), classification, tenant/company_id; actor/effective principal по серверному аудиту |
| CommandEnvelope | command_id, command_type, target_id, expected_version, idempotency_key, args по реестру, correlation_id; principal derives session, policy epoch проверяет Core |
| ErrorEnvelope | code, safe_message, trace_id, retryable, retry_after?, current_version? (если доступен), op_ref?; никогда stacktrace/SQL/prompt |
| policyAst | schema_version, policy_id, rules[] {permission, scope, field_mask, conditions[], effect, validity}; deny overrides; no executable expressions |
| queryAst | dataset_id, projection[], filters[] {field, operator, value}, sort[], page_size, cursor?; allowlist, server-enforced scope, hard limits |
| metricAst | metric_id, version, source_dataset, named_measure, group_keys[], time_window, filters[], unit, freshness_limit; никаких raw SQL |
| workflowAst | template_id, version, trigger_type, nodes[] {node_id,type,typed_config,timeout}, edges[] {from,to,condition_id}, max_steps, approval_policy, error_path; allowlist only |
| postureDTO | device_id, seq, collected_at, nonce, os/version, agent_version, policy_revision, disk_encryption status, firewall, managed_profile, app_control status, patch level, evidence digest, signature; unknown ≠ pass |
| modeCaps | mode_id, evaluated_at, expires_at, policy_version, components[] {id,status,freshness,reason}, allowed_actions[]; view only not access grant |
| typedToolArgs / typedCommandArgs | schema_id, schema_version, operation_id, arguments validated by corresponding registry; no generic shell/http/sql or freeform effect |
| quoteLineInput / qtyLine | product_id, warehouse_id?, quantity decimal, unit, price_version?; quoteLine optional requested discount reason, authoritative price calculated |
| Shop address | contact name, phone, country, locality, delivery address (only if delivery); optional postal code, pickup site; restricted fields, retain per policy |
| contactPatch | expected_version, changed_fields {display_name?,work_phone?,work_email?,company_ref?,consent_status?}; explicit clear operation with permission |
| widgetConfig | widget_type, dataset_id, metric_id?, layout x/y/w/h ints, queryAst, refresh class; server rejects data scopes beyond personal permission |
| mapping | source_system, external_id, entity_type, target_id, source_version, mapping_revision; unique source identity, conflict creates quarantine |
| employeePatch | expected_version, display_name?, department_id?, work_email?, employment_state?; no implicit grants via HR update |
| calendar window | start_utc, end_utc, tz, recurrence? (bounded allowlisted rules), resource_id; start < end |
| publicContentPatch | product_id, locale, title?, safe description?, media_refs[], publish_state, expected_version; no price/stock authority |
| channelDTO | channel_id, verified external account ref, binding principal, allowed template ids, destination class, consent/source, active flag; secrets referenced not returned |
| erpProjectionDTO | entity_type, external_id, source_version, modified_at, fields by allowlist, deleted flag; tombstone never destroys historical references |
| payment evidence | intent_id, provider_ref, provider_event_id, amount, currency, verified_at, provider_status, payload_digest; no card credentials |
| reservation evidence | operation_id, ERP reservation ref, SKU/warehouse qty lines, state, ERP version, expiry, confirmed_at; UNKNOWN never counted available |
| aiRun proposal | run_id, actor/effective principal, input_refs, context provenance, prompt/model/policy revisions, structured output, proposed action list, risk/confidence metadata; no credentials |
| document evidence | doc_id, content_hash, classification, source_ref, ACL_revision, retention_class, malware_status, parsing_state; signed download through broker |
| approval evidence | approval_id, subject_type/id/hash/version, approver_id, decision, decided_at, validity, policy_epoch; no transferable approval |
| task/lead/order/etc read DTO | ID, domain state, version, updated_at, authorized fields from registered projection, related refs only if individually authorized; list response items[]+next_cursor? |
| backupMeta / healthDTO | backup_id/time/status/digest/restore_test_ref or component_id/status/checked_at/reason/lag; redacted no secrets or raw diagnostics |
| money and totals | net,tax,gross,discount,shipping in same currency; sum and rounding configured per confirmed jurisdiction; mismatches hold not silent repair |
| file stream | opaque ticket single-purpose bound actor/device/artifact/version/expiry, MIME and size verified, no physical path; ticket is never a permission |

SQL migrations: G2 migration set per database, separate owner/reader/writer roles, FK only inside DB, unique external refs/idempotency/inbox, bounded indexes on pending outbox and scope predicates, immutable accounting facts, schema version/source version, migration checksum and expand→backfill→validate→contract. No DB superuser for runtime. Flyway Java-owned DB; Medusa/n8n/IdP each own migrations. OpenAPI/AsyncAPI generated against these logical contracts at implementation gate; validate producer/consumer compatibility, not handwave a route registry as executable schema. Outbox events and callbacks all replay-safe; exact payload types frozen alongside producer. Inter-module domain call via interface only; no network round trip inside T1; cross-DB work via event and reconciliation. Any component not enumerated in operation registry must follow the same rules and register before use.

## 46. JIT/capability registry и границы будущих внедрений

JIT здесь — отложенная функциональность с заранее зарезервированным портом и закрытым по умолчанию флагом, не динамическая выдача полномочий. Отдельно JIT access = временный scoped grant. Добавление возможности: DRAFT → source/license/security inventory → adapter contract/sandbox → migration/permissions/events → threat model → test/rollback evidence → approved capability revision → activate small cohort → monitor → retain/disable. При неизвестном флаге deny. Никакая покупка стороннего сервиса не включает функцию автоматически.

| Capability | Gate, порт/владелец | До включения: доказательство и безопасная альтернатива |
|---|---|---|
| VIN/Fitment расширенное | G3/P1 Catalog FitmentProvider | лицензия базы и accuracy; при отсутствии поиск SKU/марка, ручное подтверждение совместимости |
| Kaspi Market | G3/G5 pilot ChannelAdapter | действующий seller API/merchant account, sandbox evidence, retries/stock mapping; ручное опубликование/сверка |
| Ozon Market | G3/G5 pilot ChannelAdapter | seller API tokens + rate limits, contract tests; ручная сверка |
| Wildberries | G3/G5 pilot ChannelAdapter | seller API/warehouse mapping, signatures; ручная сверка |
| Kaspi QR автоматический callback | G3 PaymentProvider | конкретный договор и доступный merchant integration, verified status; ручное подтверждение финансов по банковскому факту, не скриншоту |
| дополнительный эквайринг | G3 PaymentProvider | договор, hosted checkout, signed webhook/refund tests; разрешённые действующие методы |
| WhatsApp Business API | G5 ChannelAdapter | согласие, официальные бизнес-каналы/шаблоны, тест webhook; ручной импорт только рабочих диалогов |
| SIP/recording/STT | G5 deferred TelephonyAdapter | провайдер, уведомление/правомерность, формат/качество, storage ACL; оператор вручную пишет итог звонка |
| личный WhatsApp desktop assisted | G5 pilot ImportAdapter | сотрудник явно выбирает рабочие переписки, политика и согласие проверены; никакого массового скрытого чтения личных чатов |
| камеры/касса/сканеры/принтер | G6 pilot DeviceAdapter | инвентаризация протокола/лицензии, отдельная IoT VLAN, signed/approved ops; ручной ввод/существующая касса |
| публичный AI магазина | G4 P1 PublicAssistant | abuse limits, no private retrieval, product-only grounding; обычный поиск |
| Clefio native managed builds | G4/G6 AgentClientPort | доступ к исходникам, signed Windows/macOS package, capture corporate-mode all provider paths; Workbench browser, локальный Core chat |
| MDM расширенный | G6 WorkplacePolicyProvider | Windows editions/macOS enrollment and vendor license; тест нативных политик вручную, ограниченный доступ для неподдерживаемых устройств |
| direct WireGuard | G6 VPNProvider | routable endpoint/public IP либо approved relay, peer revoke and DNS test; approved Cloudflare One private path |
| PRC/mixed-precision/fused kernels | G4 R&D ModelProvider | baseline benchmark, quality ≥96% on agreed dataset; measured stable supported runtime, no enterprise function blocked by research |
| 512k/1M context | G4 R&D ContextPolicy | actual KV/activation/prefill memory and quality under concurrent load; RAG/compaction and bounded measured context |
| замена 1С | future ERPAuthorityPort | reconciled double-run, migrated opening balances, accountant signoff and atomic authority switch; 1С primary until actual signed migration |
| новые склады/юрлица/валюты | future ScopeModel/AccountingPort | authorization and taxes/ledger partition tests; current company/scope only |
| DR второй узел/HA | future BackupRestorePort | hardware and replicated restore/failover test; single PC+encrypted offsite with measured RTO, not HA |
| особо защищённый remote rendering | future ExportBroker | VDI/remote-render threat and usability test; restricted data blocked or redacted, not promised screenshot-proof |
| новые модели/модальности | G4 ModelProvider | license, format, latency/quality, data egress approved; currently supported local model |
| корпоративная почта | G5 ChannelAdapter | authorized mailbox/webhook, scopes, anti-spam and retention; manual upload |
| новые законные режимы обработки | G6 RetentionPolicy | jurisdiction, retention/legal review; current approved policy, no unreviewed indefinite collection |

Для любой новой функции обязательны: owner, capability_id, permissions, input/output, authority, data classification, state model, timeouts, outbox/inbox, compensation, migration, observable SLO, both positive/negative/no-user tests, deactivation. Доступ к новой странице без зарегистрированной capability = 404/403; автоматический job = SKIPPED_DISABLED; событие сохраняется по согласованному retention, не вызывает несуществующий consumer.

## 47. G2–G8: входы, выходы и критерии прохождения

**G1 prerequisite.** Реальный репозиторий, pinned revisions, лицензии, SBOM, runtime compatibility, test 1С endpoint and reservation semantics, Clefio corporate capture, банк/платежи, network hardware/ISP, Windows/macOS device evidence. До закрытия — проектные решения и spikes допустимы, считать интеграцию готовой нельзя. G1 не означает, что вся разработка остановлена: generic boundaries can be built against explicit stubs, stubs never enabled live.

| Gate | Обязательные результаты, в порядке зависимостей | Exit evidence / fail gate |
|---|---|---|
| G2 Business Core, СУБД, IAM, ERP | package boundaries and ArchUnit; separate DB roles/migrations; OIDC+MFA; scope/epoch/step-up; DTO and event schemas; optimistic locking; outbox/inbox/reconcile; CRM/approval/order/reservation and ERP adapter test | reproducible integration tests with real test DB; no double reservation on two buyers; revoked grant denied, no direct cross-module table; timeout-after-commit reconciled; crash after outbox commit and replay; migration downgrade strategy. Unknown 1С rules block live stock writes. |
| G3 Medusa/store/payments | Medusa pinned runtime + owned adapter; read projections, canonical checkout, inventory authority, cart/version, payment methods, callbacks, refunds, shipping/pickup, public edge | real ERP test and merchant verification (or explicitly disabled unavailable method); race last unit; wrong payment/currency/replay; paid then cancel/refund; no bypass native checkout. |
| G4 Brain/memory/agents/dashboard | private model endpoint; model capability profile; backend-owned run/action policy; projections+retrieval per ACL; audit and review; Clefio corporate capture; widgets/metrics; fallback consent and egress | RAG cross-user denial; LLM prompt injection cannot change backend; task modes evidence; verify effect via business record; capture chat on allowed paths; measured throughput/cache/RAM and safe reduced mode, not assumed 800 tok/s. |
| G5 n8n/Telegram/automation | versioned WF templates imported/tested with Core commands; service principal least privilege; event subscriptions/scheduler, notifications and bot mapping; approved work channel ingestion | duplicate trigger, timeout, missed schedule, n8n restart, private group leaking denied, webhook auth, stale action rejected; replay from persisted event; paid-only or unsupported integrations disabled explicitly. |
| G6 migration/network/hardening | dry-run Excel/1С mapping/reconcile; device inventory/enroll & policy; VLAN/guest/IOT/Corp/private VPN; TLS, egress, secrets/rotations; backup local+offsite; signed packages | verified managed Win/macOS endpoints (where deployed), offboarding kills paths per measured bound, guest cannot reach Core, remote private route and fail closed, restore representative backup, data reconciliation signed, security policy enforced or restricted. |
| G7 load/security/UAT | model-based scenarios, real integration/negative fault/security tests, capacity with ALL services and AI, business signoff by actual role, penetration testing, backups | zero known unaccepted critical/high exploitable findings, no cross-scope data, no double financial/stock effects, no unexplained loss, actual p95 and SLO evidence, acceptable risk signed for lower ones; no claim full combinatorial execution by generated cases alone. |
| G8 Production Deployment | immutable signed releases/dependencies; migration dry run; backup checkpoint, canary, health SLO, rollback/roll-forward; operational handover and on-call; capability matrix | live smoke by role, daily reconciliation, notification routing, tested alert/restore path, runbooks, version/config hash and signed release note. No silent production bypass if missing G1–G7 evidence. |

Gate owner: technical lead (architecture/tests), domain owner (business behavior), trusted security admin (security), CEO (scope/risk/production); accountant signs accounting, warehouse signs stock, sales signs order flow. Same person may hold several roles in small company, but high-risk approvals require independent authorized reviewer where policy demands. Each gate: NOT_STARTED / IN_PROGRESS / BLOCKED / EVIDENCE_READY / ACCEPTED / REOPENED. Only signed evidence moves ACCEPTED, change invalidates affected gates. 25 days target remains business constraint; if capacity falls short, prioritize P0 and report release no-go or get explicit staged scope decision; never pretend no-risk launch. No hardware, security or license evidence exists merely because specification is written.

## 48. Глоссарий нормативных терминов

| Термин | Значение |
|---|---|
| Business Core | Java/Spring modular monolith — canonical commands/authorization, not Brain, not n8n |
| Corporate Brain | backend-controlled orchestration/retrieval/decisions as proposals, not independent authority |
| ModelProvider | bounded inference interface; local Qwen or approved fallback, no DB credentials |
| Clefio | user-owned existing desktop agent client; corporate mode via Core authorization and audited capture |
| Workbench | managed dashboard PWA + visible native security helper, separate from Clefio |
| Module / port / adapter | domain ownership boundary / typed interface / external implementation |
| System of record | authority for specific field, not whichever service responded last |
| Projection | materialized read view with freshness/version, may be stale, never writes authority |
| Aggregate | transaction consistency boundary with version and state transitions |
| Command | authorized request to change aggregate; event records fact after commit |
| Query | read-only validated projection, authorization applied before materialization |
| T1 | short local DB transaction (domain state + outbox), no HTTP or model inference |
| Outbox / inbox | atomic local event intent / dedupe receipt and consumer state |
| At-least-once | delivery may repeat, idempotent business effect required; not exactly-once transport |
| Saga / compensation | cross-authority workflow with durable steps / explicit reversing effect, not generic rollback |
| UNKNOWN / reconciliation | external impact unconfirmed / query authoritative provider before deciding |
| Idempotency key | uniqueness within principal/scope/operation, replay same result, different payload conflict |
| MVCC | PostgreSQL snapshot/concurrency control; doesn't make unsafe business races correct |
| CAS / optimistic lock | version conditional update, conflict if stale |
| Deadlock / lock ordering | cyclic blocking / stable acquisition sequence, retry entire safe local txn |
| Isolation | transactional visibility rules independent of network or DB separation |
| Lease / fencing | time-limited work claim / monotonically versioned token to reject stale worker |
| AuthN / AuthZ | verify identity / determine permissible action on specific resource |
| Principal / subject / actor | identity evaluated / target of policy / originator of request; service principal separately mapped |
| RBAC / scope / ABAC | named role, resource constraints, conditions such as device or risk; any deny wins |
| Grant / claim | authoritative permission assignment / signed identity assertion not final authorization |
| Policy epoch | monotonic revocation-sensitive authorization version |
| Step-up | extra recent MFA confirmation bound to sensitive intent |
| Break-glass | emergency tightly scoped account/procedure monitored and reviewed, not general bypass |
| JIT access | time-limited scoped approved permission |
| JIT capability | planned feature contract inactive until gate evidence |
| Device posture / compliance | verified device evidence / policy evaluation with freshness and explicit unsupported state |
| VPN / private route | restricted network path, neither is authorization for data |
| VLAN / ACL / EAP-TLS | isolated network segment / traffic rule / certificate-authenticated network access |
| DLP / export broker | layered data-loss control / authorized artifact release; not absolute exfiltration prevention |
| OIDC / PKCE / MFA | standardized identity flow / public-client code binding / multi-factor authentication |
| CSR / CA / CRL | certificate request / certificate authority / revocation list |
| RAG / provenance | retrieve grounded context / recorded source, revision and permissions |
| Prompt injection | untrusted content attempting to change model behavior; backend treats output as untrusted |
| Tool permit | short-lived scoped authorization for a specific backend effect, revalidated at execution |
| Capability | registered feature+contract, disabled until authorized configuration and evidence |
| DLQ | durable failed messages with safe redrive after correction |
| Watermark / cursor | processed source position / opaque paginated traversal token |
| Handoff / approval | human responsibility transfer / authorization of exact proposed effect and version |
| SLO / RTO / RPO | target service quality / recovery time / maximum tolerated recoverable data loss |
| UAT / SBOM | user acceptance / software dependency inventory |
| Canary / rollback / roll-forward | limited release cohort / revert compatible release / repair forward when irreversible |
| On-hand / available / reserved | ERP physical stock / sellable after authoritative constraints / committed allocation; not interchangeable |
| Payment intent / settlement | requested payment operation / independently confirmed cleared financial effect |
| Reservation TTL | expiry evaluated by authority; expired locally isn't evidence ERP released it |
| No-user scenario | autonomous job/event/failure/recovery without human request; same permissions/invariants |
| Safe denial | typed error, no business mutation, redacted audit, no alternate bypass |
| Design coverage | documented states, contracts and tests; distinct from executed verification |

## 49. Delta backlog (v4), mandatory traceability

The following tasks supplement the initial 153 tasks. Authoritative full list is companion JSON.

| ID | Gate | Task | Dependencies | Estimate h | Scenarios |
|---|---|---|---|---:|---|
| WPK01 | G6 | Workbench PWA и native helper | FND02 UI01 SEC01 | 10 | SC78 |
| WPK02 | G6 | Device enrollment и CA | SEC01 SEC03 DATA01 | 12 | SC78, SC80, SC87 |
| WPK03 | G6 | Device posture и epoch | WPK02 SEC04 | 16 | SC78, SC79, SC80, SC87 |
| WPK04 | G6 | Нативные политики Win/macOS | WPK01 WPK03 | 20 | SC79, SC80, SC83 |
| WPK05 | G6 | Private VPN и Wi-Fi identity | OPS02 OPS03 SEC02 WPK02 | 10 | SC81, SC87 |
| WPK06 | G6 | Egress isolation и DLP route | WPK05 SEC08 | 10 | SC81, SC83 |
| WPK07 | G6 | Контролируемый экспорт и file broker | WPK03 SEC03 DATA02 | 16 | SC82, SC83 |
| WPK08 | G6 | Retention, delivery и archive policy | WPK07 SEC07 AI14 | 12 | SC82, SC83, SC89 |
| WPK09 | G6 | Разведка endpoint/VPN зависимостей | OPS02 SEC02 | 8 | SC81 |
| WPK10 | G6 | Rollout/recovery управляемых устройств | WPK04 WPK05 WPK07 | 10 | SC79 |
| OPS09 | G2–G8 | Runtime capability modes | OPS07 DATA04 SEC03 | 16 | SC84, SC85, SC90, SC92, SC94 |
| OPS10 | G6–G7 preparation; G8 activation | Release compatibility/canary | OPS08 OPS09 DATA06 QA01 | 12 | SC86, SC90 |
| QA15 | G7 | State/action and failure verification | QA01 DATA07 WPK10 OPS09 OPS10 | 20 | SC85, SC86, SC89, SC90, SC91, SC92, SC94 |

Design validation: 94 scenarios; 33 state machines, 234 declared transition rules; 1856 state/action vectors (1417 denied); 136 API operations; 1234 proposed API test vectors; 36 fault scenarios; 166 tasks, DAG and scenario refs verified. None of these generated cases has been executed against production/staging.


# AUTERRA OS v4.1 — GPS/GIS, VPN, Workplace Security и защита артикулов
Дата 19.12.2026. Нормативное изменение к v4.0, применяется к G1–G8. Подтверждено пользователем: live GPS-трекеры на каждом грузовике, единый Dashboard, AI с актуальным адресом и статусом доставки, VPN логин/пароль, web blocker/adblocker, запрет пользовательских загрузок без разрешения, рабочий поиск по артикулам разрешён, массовая выгрузка только после одобрения. Новые технические решения — проектные кандидаты до G1 runtime/license проверки. Код и оборудование не изменены.

## 50. GIS, Fleet Intelligence & Delivery Tracking
### 50.1 Архитектура и build vs integrate
Основное решение: Traccar (локальный GPS backend) + MapLibre GL JS (карта в Dashboard) + Core Fleet/Logistics module. Traccar декодирует поддерживаемые GPS-протоколы; MapLibre отображает карту, а не принимает телеметрию. Не разрабатывать GPS ingestion/map engine с нуля. 2ГИС не обязателен для live GPS. Он — опциональный поставщик геокодирования/маршрутов/карты при подтверждённом доступе, договоре и условиях использования. Базовый MapLibre с лицензированными тайлами OSM: приоритизировать ограниченный локальный набор тайлов региона на SSD, не планировать планетарный tile server на 64GB PC. MapLibre — renderer, тайлы не входят в него; для pilot допустим утверждённый поставщик тайлов после privacy review. Не использовать публичные community tile endpoints как гарантированный production CDN; attribution OSM/поставщика обязательна. Маршрутизация через RoutingPort (2GIS либо проверенный локальный OSRM regional build как OPTIONAL) и GeocoderPort (ручной подтверждённый pin всегда возможен); отдельные capabilities. Не рассчитывать ETA моделью без маршрута и исходных данных. Геокодирование — адрес → координаты, reverse geocoding — координаты → ориентировочный адрес, не proof of delivery.
Поток: tracker (GNSS + cellular SIM) → SIM/APN/защищённый доступ → отдельная ingress/telemetry VLAN/DMZ → Traccar (минимум только реально нужных ports) → durable local telemetry DB → Fleet adapter forward or poll+watermark → authorized Core projections + events → scoped SSE Dashboard + AI tools / redacted Telegram. Traccar REST/forwarding/WebSocket supported API only, не прямой SQL из Core, не iframe с админскими учётками; отдельный service principal, внутренняя связь TLS/mTLS, WS reconnect with backfill/cursor. Внешние пользователи не имеют доступа к Traccar UI/API/DB. При прямом TCP/UDP GPS не использовать обычный HTTP Cloudflare Tunnel как transport. Проверить доступность inbound transport у ISP и трекера (CGNAT, статический IP, private APN/VPN carrier support, адрес/порт, TLS protocol capabilities). Поддерживать только совместимую модель/протокол после теста. Не доверять IMEI как криптографической идентичности; TLS/device credential если возможно, иначе приватный APN с явной угрозой spoofing и pilot/replace decision. Никогда не открывать все протокольные порты/DB в Internet. Личный телефон сотрудника не отслеживается; GPS только на принадлежащем компании автомобиле, политика, уведомление водителя, режим служебного использования.

### 50.2 Dashboard
Раздел «Логистика → Карта автопарка», CEO и диспетчер; sales видит только свои shipments/status/ETA без общей fleet telemetry, склад видит готовность/подачу машины, клиент только статус и согласованный ETA своего заказа. Поля: автомобиль/госномер, назначенный водитель, трекер, последний GPS timestamp, freshness, скорость, направление (если устройство передало), точность (если поддерживается), last known location, адрес из geocoder с признаком приблизительности, assigned trip/stops, адреса доставки (по scope), route/ETA/расстояние (если поддержано), задержки; history playback по периоду и фильтру, геозоны склад/точка доставки, alert on loss of signal/deviation/late delivery. Точка по GPS; текущий статус отдельной меткой; stale серым, не имитировать live движение. Incremental SSE/WebSocket via BFF, throttled UI, scope per user, pagination/history aggregation; не обновлять весь каталог на каждую GPS-точку.

### 50.3 Модель данных и authority
Traccar owns raw position/event data в отдельной telemetry_db; Core DB spatial projection (PostGIS при подтверждённой версии PostgreSQL) содержит только разрешённые нормализованные данные, indexes on (vehicle, fix_time), unique(source_system,source_position_id), GiST если PostGIS; no cross-DB transaction.
- vehicle(id, registration_number, active, department_scope, version), tracker(id, provider, external_device_ref, enrollment_state, capability, credential_ref, version), vehicle_tracker_assignment(vehicle_id, tracker_id, starts_utc, ends_utc?, version); единственная активная привязка; reassignment history; неизвестный источник quarantine.
- location_projection(vehicle_id, source_position_id, fix_time, received_at, lon, lat, accuracy_m?, heading?, speed?, source, validity, freshness, trust, version); latitude [-90,90], longitude [-180,180], reject invalid/future beyond configured skew; UTC backend, Asia/Almaty display; stationary not same as offline. Дубликат idempotent, late packet сохраняется только при действительной привязке в момент fix, не заменяет более новую точку. Separate communication heartbeat from valid location. Provisional tracker report 15–30 s while moving, 60–120 s stationary if supported; target dashboard p95 <=5 s after Core receives valid fix at tested load. Config per tracker: stale after max(3x expected interval, 90s), offline after max(10x interval, 5min) from last communication; no valid fix yet UNKNOWN; exact timestamp and uncertainty. Offline/stale cannot infer arrival.
- delivery_address(id, order_id, normalized_address, precise_point?, source, resolution_status, verified_by, version); encrypt/restrict PII. Geocoder sees minimum required address/coordinates, never customer name/phone/order/cart or driver identity. Commercial address from ERP/order snapshot & human verification; GPS-derived current address approximate. Privacy/approved provider/data region before external queries, local geocoder or manual pin fallback.
- delivery_trip(id, vehicle, driver_ref, scheduled_start/end, state, version); delivery_stop(id, trip_id, order_ref, address_ref, time_window, planned_sequence, state, ETA?, freshness, proof_ref?, version); many orders/trip and partial shipments; one active trip per vehicle. Dispatch only Core command with reservation/picking constraints from existing fulfillment aggregate. GPS arrival candidate subordinate, not substitute for order fulfillment/payment/accounting; geofence dwell + accuracy threshold, provisional 100m/120s pilot; confirmed delivery needs authorized proof (POD) and existing Core fulfillment rule. GPS alone never marks delivered, pays, completes, refunds or alters stock. Manual override reason/actor/evidence, corrections append events.
- Location retention provisional 30 days detailed, 90 days aggregated (CEO/legal approved setting; delete expired positions in Traccar + projection + caches/backups according to retention policy; legal hold controlled). No persistent full coordinates in AI memory unless case purpose authorized, no public maps or Telegram live coordinate blast.

### 50.4 Workflow normal, abnormal, no-user
1. IT inventories tracker make/model, firmware, protocol, SIM/operator, data plan, power, report interval; register unique external device and bind after physical confirmation. Pilot one truck moving/stationary and recovery. Unknown, revoked, spoofed, invalid packets rejected/quarantined. Source unreachable → no fake GPS.
2. Dispatcher links ready order/shipment to authorized trip and validated address, creates route request async, saves delivery window; route failure leaves manual sequence; no network in business transaction. Idempotency, optimistic version; competing dispatcher conflict, not duplicate trip.
3. Position forwarded to authenticated adapter, persist normalized event and latest projection atomically in owning DB; ACK after durability; outbox for significant events, not every GPS point to LLM. WS gap/backfill REST by cursor/sequence and dedupe; poll overlap; bounded backoff; no-user recovery.
4. Dashboard scoped stream; stale/unknown from timer. ETA via routing provider with timestamp, traffic basis/accuracy; recalc on threshold/delay, rate budget/circuit breaker. API quota/outage: map can continue with last data/local tiles, status and raw GPS independent; manual ETA explicitly estimated.
5. Geofence creates fleet.stop.arrival_candidate; dispatcher reviews, notify assignee; driver proof via restricted corporate flow then fulfillment module uses existing delivery proof command and verified ERP effects. Incorrect address, customer absent, partial delivery/return → exception/task; trip closes only stop reconciliation; no automatic financial mutation.
6. No-user Brain monitors events (offline, late, ETA change, exception), creates proposal/task per approved automation mode, CEO report showing source/time/freshness. No unsolicited coordinates/addresses in group Telegram. Conflicting data: “последние данные..., статус не подтверждён”, request dispatcher review. Driver location after working trip restricted to authorized fleet/security purpose.

### 50.5 AI tools (read-only, no direct provider credentials)
fleet.get_vehicle_location(vehicle_id) → scoped vehicle/status/last_fix/lat?/lon?/accuracy?/approx_address?/source/freshness; exact coordinates only authorized. logistics.get_delivery_status(order_id) → business fulfillment status, stop/trip, observed status, authorized stop address, ETA?, freshness/proof status, source. logistics.list_delayed_deliveries(scope,cursor) → bounded scoped results/reasons. logistics.get_route_summary(trip_id) → version, distance, ETA, freshness, allowed stops. Same RBAC/ABAC and device/session at context assembly, tool call and response; agents never bypass. Typed arguments, no arbitrary GIS/Traccar request, no keys in prompts, external AI subscription cannot receive precise location/customer address by default; local Qwen. Write proposals via Core approval; no untrusted GPS note prompt injection.

## 51. Private VPN — login/password + device-bound Zero Trust
Supersedes v4 §39.4 optional split-tunnel default for managed workplace. Primary candidate self-hosted OpenVPN Community gateway on Ubuntu/router if public reachable or approved private carrier/relay, login + password and MFA, unique device cert/private key protected by OS. OpenVPN supports user/password together with cert; identity integration requires G1 supported directory/RADIUS/PAM plugin and Keycloak shared identity or approved federated SSO; no duplicate password store without lifecycle sync, no unsupported Keycloak direct-password grant/custom auth bridge. If necessary compare licensed OpenVPN Access Server / Cloudflare private access only under explicit decision; existing Cloudflare public website separate. WireGuard raw keys not login/password solution; retained optional alternate after approval. No password-only connection, shared account/cert, plaintext logging or public management UI. VPN not AuthZ; Core still checks session/device/scope.
- Offsite company laptops full tunnel IPv4/IPv6 incl DNS; OS firewall always-on/kill switch, no unsecured fallback, only captive-portal/bootstrap exceptions narrow/time limited, private DNS, no LAN routes to DB/SSH/admin consoles/peer devices; staff→private Dashboard and approved Internet via egress rules, guest/IoT/GPS segregated. On-site corporate VLAN same egress policy independent of remote WAN; if VPN down remote restricted remediation, local LAN continues. VPN connectivity not compliance. CGNAT: test carrier address or approved authenticated relay. 
- Employee active, password+MFA, assigned cert valid and posture fresh; issue scoped VPN lease, log result without password, Core SSO separately; idle/absolute TTL provisional 30min/8h. Rate limit; revoke cert/session/lease/route on offboard, targeted <=60s connected test; deny new tokens immediately, invalidate live stream/download grants on Core epoch. Cannot promise offline erase.
- Security Dashboard → VPN: employee/device, status, zone, timestamps, failed auth count, compliance, revoke/rotate/policy/audit. No password display or blanket browsing surveillance. Separate management role, step-up and dual approval for privileged route widening. VPN encrypts tunnel not anonymity; approved providers receive minimum necessary data.

## 52. Workplace Web Protection — layered controls
Company-owned devices only: standard user no local admin; managed signed profiles, App Control / macOS managed restrictions as edition permits, disk encryption, firewall, approved Edge profile URL policies/extension allowlist; prohibit unauthorized browser/VPN/proxy, unapproved cloud drives, removable mass storage, unmanaged file-transfer clients. If OS unsupported, restrict sensitive access or block acceptance. Agent posture/approved-file helper, not keylogger/covert monitor.
1. DNS blocker: local AdGuard Home, approved encrypted upstream/optional redundancy; block phishing/malware/C2, adult, gambling, piracy, configurable nonbusiness categories (business WhatsApp/Telegram explicitly scoped). Ads/trackers; list licensing, pinned update review; allow exception by host/purpose/expiry and security admin approval, rollback known-good revision. Force DNS managed corporate/VPN, block external DNS/DoT and unauthorized encrypted DNS by app/browser policy and egress. DNS alone cannot block every path, first-party ads, all DoH. Browser URL filtering plus app/network rules; high-risk roles allowlist-only. No broad TLS MITM by default. Offsite policy enforced. Block page shows reason/exception request.
2. Adblocker: force-install tested uBlock Origin Lite (MV3) on approved supported browser, verify signature and managed policy; local filter rules as supported, disable unauthorized extensions/alternate profiles. DNS + browser filtering; no guarantee zero ads, scoped site exception. Test actual Windows/macOS. Native control against uninstall/alternate app. Minimal security events, employee notice, no browsing content/keystrokes.
3. File access: default deny all user-initiated browser downloads with DownloadRestrictions=BlockAllDownloads (managed Edge, actual enforcement pilot). No user toggle; machine/MDM signed updates separate. No broad temporary browser exception. Extend existing ExportBroker (§39) with signed Workbench helper (specific authorized endpoint, no arbitrary URL or OS file access). External downloads quarantine via server FetchBroker exact approved host/URL, type/hash/size, no arbitrary redirects/internal/metadata IP, strict SSRF guard including resolution/redirect validation, no user credentials, controlled egress; no executable except separate IT installation. For authenticated vendor files authorized connector/IT, no personal tokens in AI. ClamAV malware scan candidate (size/time limits, encrypted/unsupported archive → quarantine/manual review, no archive bombs), DLP classification, no release for malicious/unknown. 
4. Request: user identifies specific file/data scope/purpose/destination, Core validates scope, posture, class, approval request bound to hash/revision. CEO/admin or explicitly delegated file.approve; no self approval sensitive/bulk. Bound max rows/size/time/destination. Prepare/watermark, single-use short-lived token actor/device/epoch/hash; helper fetches through private channel encrypted managed folder/approved destination after fresh AuthZ; hash verify, audit receipt. Resume only same authenticated transfer. Expiry/revoke stops future server access and transfers where supported; already released copies residual risk. Browser/Clefio/MCP/mail/messenger/API/print direct paths blocked/controlled by native/egress/Core; require managed workspace/broker where supported. Browser cache, clipboard, screenshot, photo and already released copy residual risk. Literally all bytes cannot be blocked without breaking web/updates; goal unauthorized files and exports, not ordinary application traffic.
5. Reuse export aggregate for outbound; separate file_intake for external fetch/quarantine scan: REQUESTED→APPROVED_FETCH→QUARANTINED→SCANNING→READY_FOR_RELEASE→RELEASED; reject/expired/failed terminal, no direct download. Blocked URL never triggers auto-fetch. Security Dashboard pending requests, policy revisions, blocked counts/category, exceptions, device compliance, certs/incidents; separate approver/policy administrator.
6. DNS/blocker outage: fail closed general managed Internet; local Dashboard/ERP/DNS via approved split-horizon/minimal routes, no public DNS fallback. Missing policy/agent → restricted remediation; no bypass. Test unmanaged browser, mobile hotspot, IPv6, encrypted DNS, proxy, USB, direct browser downloads, revoked token, unscanned archive. Actual OS capability and remaining gaps are release evidence.

## 53. Automotive part number protection
Confirmed: working search by SKU/OEM/part number, view needed results; forbid mass export or automated extraction without permission, not categorically hide numbers. Public catalog only intended fields/scope, supplier cost/confidential cross-reference masked. Intentionally public numbers cannot be secret; public scraping rate-limited not absolute. Server checks catalog.search/catalog.part.read scoped; bounded page size proposed 25–50, no entire list, indexed exact/prefix/normalized queries with opaque cursor, limited query length, user/device/IP rate limit and legitimate staff workflow baseline. No arbitrary SQL/filters, count leakage. Detect sequential enumeration/bot/bulk loops with server counters, sustained unusual cardinality, cursor/window and export audit; 429 or review, no AI-alone suspension. Local Qwen/Clefio typed tools same row scope/page quota/output controls; no raw DB/MCP wildcard or hidden corpus export, AI memory not alternate dump source, redact logs and minimize full results in prompts. Any CSV/XLSX/API/print/batch via ExportBroker and catalog.bulk_export.request + separate approval; row/column/time/device limits, watermark manifest/audit/revoke. 1C raw client export and marketplace adapters separately limit direct access/service roles; if 1C cannot enforce, restrict direct access or documented release blocker. No-user anomaly emits catalog.enumeration_suspected (aggregate info), rate-limit, admin/CEO alert and manual review; no auto disciplinary decision. Concurrency: reserve quota atomically or verified bounded token bucket, idempotent request; approval checks unchanged scope/version, catalog change revalidate. Public UI not trusted.

## 54. Acceptance / no-go
G1: tracker model/firmware/protocol/TLS, SIM/APN, WAN/CGNAT, map license/cost, OpenVPN identity plugin, Win/macOS edition/policies, actual router/ACL/filter lists/ClamAV signatures. New dependencies selected candidates only, pin and audit exact sources/licence/resources.
G2: fleet projections, dedupe/authority, scopes, address DTO, typed API+outbox, query limits/export.
G3: store delivery status/address, no full fleet in public API; reservation/payment authority unchanged.
G4: live map, scoped SSE, AI status/address/ETA and stale fallback, no cloud AI precise location leakage.
G5: n8n delivery alerts, dispatch reminders, GPS offline; no group PII/override.
G6: VPN user/password+MFA/cert, kill switch, private GPS transport, DNS/adblock, endpoint policy and approved downloads/intake, part-number quotas, policy tests.
G7: tracker pilot replay, late/spoofed/duplicate points, network drop, stale, dispatch conflict, geofence false arrival, no automatic fulfillment; role/public API tests, mixed-load PC soak, VPN invalid auth/revocation/IPv6/kill switch, DNS bypass/app controls, downloads and unauthorized extraction across real OS variants.
G8: canary 1 truck + 1–2 notebooks first, signed policy/rollback, recover backlog, documented fallbacks; missing evidence blocks general production. No actual installation or hardware tests. Policy/retention/employee notice and data-processing terms require approval. No absolute confidentiality guarantee.

## 55. Upstream sources
- Traccar: https://www.traccar.org/server/ ; https://www.traccar.org/devices/ ; https://www.traccar.org/traccar-api/ ; https://www.traccar.org/forward/ ; https://www.traccar.org/secure-connection/ (web/API TLS distinct from tracker-protocol TLS).
- MapLibre: https://maplibre.org/projects/gl-js/ ; OSM attribution/tiles: https://www.openstreetmap.org/copyright ; https://operations.osmfoundation.org/policies/tiles/
- 2GIS: https://docs.2gis.com/api-platform ; https://docs.2gis.com/en/api/navigation/routing/overview ; https://docs.2gis.com/en/api/search/geocoder/reference/3.0/items/geocode
- PostGIS: https://postgis.net/docs/ ; OpenVPN: https://openvpn.net/community-docs/using-alternative-authentication-methods/ ; https://community.openvpn.net/Pages/Concepts-Authentication
- AdGuard Home: https://github.com/AdguardTeam/AdGuardHome ; uBlock Origin Lite: https://github.com/gorhill/uBlock/blob/master/platform/mv3/description/en.md
- Edge: https://learn.microsoft.com/deployedge/microsoft-edge-policies/downloadrestrictions ; https://learn.microsoft.com/deployedge/microsoft-edge-policies/urlblocklist ; https://learn.microsoft.com/deployedge/microsoft-edge-policies/extensioninstallforcelist ; https://learn.microsoft.com/deployedge/microsoft-edge-policies/extensioninstallblocklist
- ClamAV: https://docs.clamav.net/

## 56. v4.1 traceability

- SC95 — GPS enrollment, vehicle binding and ingress: FLT01 FLT02. IT verifies model/protocol/SIM, registers unique tracker, verifies physically, binds one vehicle, enables tested private ingress, drives pilot route. Failures: Unknown/revoked device, duplicate binding, unsupported TLS/protocol and CGNAT -> deny/quarantine, no live label. Acceptance: Real tracker publishes valid fix; no public admin/API, unrelated tracker rejected.
- SC96 — Live GPS update and reconciliation without user: FLT02 FLT03. Authenticated adapter receives fix; verify assignment at fix time + time/coordinate validity; persist unique event+projection; notify authorized SSE; backfill after reconnect. Failures: Out-of-order, duplicate, invalid/future fix, position spoof indicators, loss of connection, last communication vs last valid fix. Acceptance: Duplicate no effect; stale point never overrides newer; timestamp and freshness visible; reconnect recovers gap.
- SC97 — Dispatch and GIS trip planning: FLT03 FLT04. Dispatcher validates ready shipment, address/pin, truck and scope, creates trip optimistic version; route via adapter async; assigns stops and starts trip. Failures: Two dispatchers compete, address ambiguous or provider unavailable; one active trip, manual route, no fake ETA. Acceptance: Only valid reservation/picking, no double allocation; route fallback; statuses source-linked.
- SC98 — Arrival candidate and confirmed delivery: FLT04 FLT05. Valid GPS and dwell generate candidate; driver proof submitted via Core existing fulfillment operation; validate scope/order/version; transition stop via evidence; reconcile trip. Failures: No GPS, stale or inaccurate point, customer absent, partial delivery, conflicting proof; exception/manual review. Acceptance: No geofence-only delivered/accounting/reserve effect; exactly one verified delivery effect.
- SC99 — AI location, delivery status and map scope: FLT05 FLT06. CEO/dispatcher open scoped live map; AI tool resolves allowed order, status, address, timestamp, ETA; show provenance; delay task through Core. Failures: Unauthorized order/vehicle, stale/no fix, external cloud request, policy revoke -> deny/redact, no fake ETA. Acceptance: Role tests; no other customer location, no exact coordinates to cloud/Telegram by default.
- SC100 — OpenVPN admission and offboarding: WPK11 WPK12. Login/password+MFA, unique device cert, posture, scoped lease and private full tunnel; Core SSO; revoke employee/device and session/route/epoch. Failures: Bad password/cert, disabled employee, CGNAT, lost tunnel; deny or remediation, no WAN fallback. Acceptance: Test actual OS + ISP, connected revoke target <=60s; guest/DB/SSH denied.
- SC101 — DNS/content/adblock policy and exception: WPK12 WPK13. Apply signed policy to managed browser, force DNS/adblock, block prohibited domain, employee requests scoped exception, admin approves/expiry. Failures: Alternate app, hotspot, DoH, IPv6, DNS outage, extension removed -> remediate/restrict; local business available. Acceptance: Both on/offsite tested, no unmanaged egress; exception does not disable all filtering; minimal logs.
- SC102 — Browser/file download approval and delivery: WPK14 WPK15. Browser downloads blocked. Employee requests specific file; authorize fetch, quarantine, scan and classify; scoped release approval; signed helper consumes short token to managed folder; receipt. Failures: SSRF, archive bomb, malware/unknown, replay, revoke/stale posture, unauthorized destination -> deny/no file or quarantine. Acceptance: No browser exception; no unscanned release, token bound and single use; policy audit.
- SC103 — Normal and abusive part number search: CAT01 WPK15. Staff exact/prefix search, scoped results and bounded cursor. Bulk enumeration quota/monitor -> throttle/review. CSV/API/print export requires explicit scope approval through broker. Failures: Cross-role scope, bot loops, Clefio repeated tool calls, 1C direct export, public enumeration, approval revoked. Acceptance: Normal workflow works, no unapproved bulk export through tested channels; public disclosure residual documented.
- SC104 — Fleet offline, map provider outage and no-user alerts: FLT02 FLT03 FLT06. Lease/no-user reconciliation detects stale/offline; alert dispatcher with source/time; no ETA if not verified; last known position persisted; reconnect backfill. Failures: Traccar/provider outage, carrier signal, high event volume, data gap; bounded queues and independent CRM. Acceptance: No false delivery/location; no group PII; target PC measured under simultaneous load.
- SC105 — Workplace containment and policy restoration: WPK11 WPK12 WPK13 WPK14 WPK15 QA16. Native compliance checks, disable risky protected routes on drift, quarantine, security admin reviews and restores signed revision after tests. Failures: Missing browser policy, VPN kill switch fault, filter outage, failed scan, revoked file ticket; no broad disable. Acceptance: No unsafe fallback; documented OS limitations, restore and emergency local app access tested.

- FLT01 (G1/G6): Tracker inventory/protocol + protected ingress, 8h; dependencies OPS02 SEC02. Traccar supported device check, SIM/APN, firmware, CGNAT, secure ingress and pilot.
- FLT02 (G2/G6): Traccar adapter + separate telemetry DB, 16h; dependencies FLT01 DATA04 SEC03. Pin service, authenticated normalized forwarding/backfill, durable cursors, data validity/dedupe, bounded resources.
- FLT03 (G2/G4): Fleet projection and live map, 20h; dependencies FLT02 UI04. Vehicle/tracker assignment, scope, GIS renderer/tiles, SSE, freshness/position history and ordered updates.
- FLT04 (G2/G3): Delivery trips, stops, address and routes, 16h; dependencies FLT03 ERP08. Trip/stop states, geocoder/routing ports, order authority, manual route, concurrent dispatch, no GPS-only POD.
- FLT05 (G4): AI fleet tools and location ACL, 10h; dependencies FLT04 AI04 AI03. Read tools for status/address/location/ETA; scoped/cited, local-only sensitive data.
- FLT06 (G5/G7): Geofence/late/offline workflow and load, 10h; dependencies FLT04 FLT05 AUT01 OPS07. Dwell/accuracy, stale transitions, redacted alerts, no-user recovery, dashboard metrics.
- WPK11 (G6): Private OpenVPN identity pilot, 12h; dependencies WPK05 SEC01. Password+MFA+device cert, validated identity plugin, role firewalls, revoke sessions, ISP compatibility.
- WPK12 (G6): Managed full tunnel and egress controls, 12h; dependencies WPK11 WPK06. Firewall kill switch v4/v6, local route, corporate DNS, app-based anti-bypass and posture.
- WPK13 (G6): AdGuard Home + managed adblock and site filtering, 10h; dependencies WPK12 WPK04. DNS + URL + policy extensions/allowlist, exceptions, no personal browsing collection, failure mode.
- WPK14 (G6): External file intake/quarantine, 14h; dependencies WPK07 WPK13. Fetch broker SSRF protection, scan, classify/review, explicit release, signed helper, restrict browser.
- CAT01 (G2/G6): Scoped part-search and anti-enumeration, 10h; dependencies SEC03 DATA04. Exact/prefix indexes, bounded pagination, per-user/device rate, alert, 1C release gate.
- WPK15 (G6): Unified download/bulk-export approvals, 12h; dependencies WPK14 CAT01 WPK07. Extend same export policy across Core, 1C, AI, print and helper; artifact-bound token and receipt.
- QA16 (G7): GPS and endpoint acceptance, 16h; dependencies FLT06 WPK15 QA15. Execute real tracker/Windows/macOS/network cases, concurrency, scope, privacy, test resource impact; no release without evidence.

Current counts: {"version": "4.1", "scenario_count": 105, "task_count": 179, "priorities": {"P0": 158, "LATER": 2, "P1": 16, "R&D": 3}, "person_hours": {"LATER": 18, "R&D": 76, "P0": 1399, "P1": 100}, "tasks_with_scenario": 179, "task_dependency_graph": "acyclic", "functions": 24, "workflow_templates": 20, "integration_groups": 37, "state_machines": 36, "declared_state_rules": 256, "state_test_vectors": 2020, "denied_state_vectors": 1544, "api_operations": 154, "api_test_vectors": 1364, "fault_scenarios": 44, "verified": "Structural checks only (scenario/task links, dependency DAG, unique routes); v4.1 new vectors not executed.", "execution_status": "NOT EXECUTED, no production release", "deferred_capability_entries": 25}


# AUTERRA OS v4.2 — нормативное дополнение: процессы AUTERRA и закрытие blind spots
Дата 19.12.2026. §§57–64 имеют приоритет над конфликтующими формулировками v4.1. Основание: пользовательские материалы Drive, анализ существующего demo archive и реестр BA01–BA36. Это проектная спецификация, не реализация и не юридическое заключение. Сроки и суммы из master plan — планы собственника, не установленные факты и не результат работы системы. Никакие реальные персональные данные из источников не используются как seed/fixture.

## 57. Решения и границы разработки
1. Один склад Алматы на старте (из мастер-плана); система допускает 1–2 склада, но второй склад не активируется без отдельного решения. Четыре ряда одного склада — НЕ четыре склада; адресная иерархия может меняться независимо от оргструктуры. Роли старших рядов/проверяющего/водителя/бухгалтера задаются через provisioning; имена сотрудников не хардкодятся. Owner/admin powers по существующему RBAC, проверяющий не принимает собственный акт.
2. Business Core Java/Spring modular monolith остаётся authoritative для бизнес-команд; 1С authoritative для проводок/товарного остатка/резерва/реализации; Medusa storefront and cart projection; existing UI archive — reference/approved component reuse after rights & SBOM. No D1/SQLite duplicate operational backend, no demo login/profile switching. Existing archive tests count as demo evidence only. Do not re-skin a public demo with live secrets. LocalStorage used only for harmless view preferences; no corporate records or tokens. 
3. Baseline hardware approved by user: one Ubuntu PC + RTX 5060 Ti 16GB/64GB RAM, SSD 2TB + HDD 4TB, UPS. Older company IT requirements mention Mac mini M4 Pro and Synology DS925+; neither is assumed purchased or mandatory now. Document actual inventory, whether NAS/second internet available, exact 1С host/OS. Native 1С if different host is independent until explicit owner migration. No silent server rental: if remote transport not possible with existing network, mark capability disabled and propose approved provider/cost. 
4. Workstage priorities: P0 core checkout and native reconciliation, IAM, endpoint restrictions, logistics status/manual, basic warehouse and management flows; GPS physical activation conditional on model and carrier; 2GIS/special routing/Power BI connector, biometrics, live telephony/NVR advanced capabilities separately pilot/evidence gates. Local typed price compare and 13-week cash plan satisfy business functions independent of Power BI. User can explicitly approve staged scope (not silent deletion). Offline attendance is sole bounded offline write queue approved here as a proposal derived from sources; no stock, purchase, payment, authority changes offline. Work calendar business dates Asia/Almaty; device UTC, server authoritative.
5. Production cannot be released just from detailed TZ. Stage G1 survey in parallel with code for pure domain/mock/UI; only enable each live capability if its specific G1/G7 evidence is recorded. 
6. Data classification: customer contacts/order addresses/precise GPS/voice/employee memory/HR/payroll/camera evidence = restricted or confidential according to approved registry; public product info explicit separate DTO. Default local/KZ primary and backup location while current legal/data processing requirements are reviewed; independent encrypted approved offsite backup. Cloud BYOK must not receive restricted data unless separately lawful, expressly allowed, and technically enforceable; corporate profile fails closed on audit/egress failure; personal agent usage outside company context not monitored. No unlimited raw employee conversation retention solely for convenience: preserve work history by approved purpose/retention category and legal hold; restrict owner inspection to explicit scope and auditable purpose. Review formal company rules/employee notice/current Kazakhstan law with qualified responsible person. 

## 58. Warehouse, goods identity, four rows and quality control
### 58.1 Domain schema and invariants
- warehouse_location(id, warehouse_ref, parent_id?, kind ROW/RACK/SHELF/BIN, normalized_code, active, version), unique warehouse+code; parent cannot form cycle, location deactivation only if no occupants/pending transfers or after reviewed remap. Bin quantity at any time is native 1С register authority if supported, otherwise explicit observation/projection ONLY; total native stock not increased by bin counts. Physical move requires single 1С native operation keyed by UUID, origin/destination/SKU/UOM/qty and version, source available and no negative movement; barcode scan maps to exact SKU not raw OEM. If native metadata cannot support bin-level authoritative moves, G1 owner approves explicit read-only observation mode until extension validated, no fake authoritative ledger. 
- catalog_sku(source_system,source_item_guid,variation_guid?,base_uom,brand_id,article_raw?,article_normalized?,version); source identity unique; article and OEM aliases searchable, OEM cross-references many-to-many; same OEM/different brand/pack not duplicates. Keep raw punctuation and indexed normalized variants; if multiple exact matches show disambiguation by brand, description, package/compatibility, warehouse. SKU/brand normalization table versioned; no OCR-created identity without human verified 1С link. Missing article does not delete product. No inferred vehicle compatibility solely from string.
- row_acceptance(cycle_id,row_id,lead_ref,reviewer_ref?,version,state,submitted_at,accepted_at?,evidence_set_hash), lists row_item(category FAST/ILLIQUID, sku_id, observed_qty, condition, replenishment_need?, sale_plan, note); unique row acceptance + sku (no duplicates across its two sets). Exactly 10 in each eligible group; 4 row acts, 80 rows total before campaign closure; exceptions such as unavailable eligible items require owner-approved policy revision, not fabricated SKU. Broken/mismatched goods physically quarantine/tag, no writeoff without approved native doc. 
- stock_count_session(id,bin,baseline_time,source_watermark,state,version,shift,first_counter,second_counter?), count_observation(id,session_id,sku,base_uom,qty,observed_at,actor,device,scan_id,evidence_ref,version); immutable first/recount, discrepancy and movement capture, reconcile native movement between baseline and count. No generic import/zero reset; retain «Жібек» existing card histories and movement records (confirm source meaning G1). Adjustment only authorized accountant+native command, not overwrite projection. Shift handover last closed and next bin, open discrepancies and ownership, immutable signed handover. 120-day campaign starts only after approved date/shift readiness.
- product_media(id,sku,media_digest,state,source,reviewer,version,asset_ref); intake quarantine→scan→correct SKU+rights/absence PII→review→approve→public projection. Strip EXIF, generate approved sizes, reject duplicates/mismatch and privacy, remove from public cache on revocation. Approved photo + active SKU + price/availability validation before site publish; product without approved photo remains unpublished unless explicit policy.
### 58.2 UX
Warehouse rows and bins board, scan search, positive/negative discrepancy, left/right bin move, stage/submit evidence, supervisor review, shift handoff, print/scan limited by workplace policy. Four-row acceptance displays checklist, team, 10+10 items, proofs, location visit, signed act and corrections. Photo zone workstation/schedule/first staff readiness form separate from live stock. Bilingual RU/KZ instructions (UI locale switch does not switch identity); one accepted act language version with durable content hash. No deletion of rejected evidence; retention/purpose controls. Inventory and cleanup can run concurrently only if safety/physical movement rules followed, no inventory mutation merely from checklist.

## 59. Commercial & finance rules
### 59.1 Money and document authority
1С verified source doc key (organization, native ref/GUID, type, revision), posting status, dates, currency, explicit source totals and taxes. Internal decimals precision determined by source metadata; no float. Store original normalized source decimal scale (unit price, gross, discount, net/VAT tax basis, line total); 1С may round line amounts differently than printed unit prices, so PDF is attachment/evidence only. Reconcile document amount as source-authoritative sum with tax/rounding policy version signed by accountant. Do not compute/override posted totals based on rounded displayed units. Synthetic fixtures include 10 × 3810.36 = 38103.60 vs source printed total 38103.55; discrepancy flagged as source rounding until native exact fields confirmed, not 0.05 theft or auto-correction. Currency, source tax terms and exchange rounding validated; no cross-currency sum without approved rate and timestamp. Quote vs posted native realization distinct; unknown result -> reconcile native doc ID not repost. Cancellation/refund separate versioned event and accounting posting; never infer payment from screenshot.
### 59.2 Commercial tools
- debt_reminder(id,doc_ref,doc_revision,obligation_ref,contact_scope,template_version,render_hash,approval,state) unique per doc+revision+template+purpose; finance verifies current posted obligation/partial allocations before draft; draft is not financial entry; edit/manual dispatch requires verified recipient/current debt/payable date and consent/approved channel; no automatic sending to private WhatsApp. Changed debt/new document invalidates prior draft/approval; no duplicate reminder on retry. 
- price_comparison/imports: authorized supplier/competitor source file → quarantine → mapping brand, raw article, pack qty/UOM, currency, VAT flag/rate, freight, availability timestamp → normalized landed unit cost under declared FX/tax assumptions. exact/approved alias/ambiguous/noncomparable states, compare only verified like-for-like; show reason, not guess from visual similarity. Offer generated from authorized AUTERRA price/discount and validity, never disclose other vendor confidential data to customer. Review/scoped export through broker. Local compare first; Power BI optional approved connector/export read-only; not mandatory runtime.
- wholesaler card keyed customer and authorized CRM owner; 12 months posted orders less returns, outstanding debt, payment recency, most frequent 3 SKUs by approved count/quantity definition (deterministic ties, source versions, no estimates if incomplete). handover open tasks/commitments/customer ownership with approval/version; old manager access atomically revoked except explicit time-limited read, customer not duplicated; logs and due dates. Prospect from public business directories only via permitted source and provenance; human review contact accuracy, dedupe, opt-out, approved outreach; no mass unsolicited private contact harvesting. 
- help_request links order/task and requesting/receiving department, owner, SLA clock and evidence; group chat/workspace membership via ACL, no raw HR/customer values broadly shared, result accepted by requester/checker; Brain can propose assignment/escalation within scope, no grant.
- issue_record(category,order_or_bin_ref,root_cause?,owner,due,state,source,evidence,reviewer,version) with baseline metrics per comparable order volume/month and reopen; no issue closure merely on AI prediction. KPI definition version covers numerator, denominator, exclusions, source, scope, window and late adjustments. Dispute opens independent review of source, correction as new version; not automated compensation/payroll.
### 59.3 Demand, illiquid stock and liquidity
- demand_batch(week,scope,state,source_watermark,version), demand_candidate(sku,observed_sales_window,return_rate,stock,approved_inbound,source_pricing,reason). Exactly 10 ranked verified strong-demand candidates weekly if 10 exist; otherwise submit fewer plus reason, never fabricate. Distinct from cleanup lists. Purchase request for wiper blades specifically compares supplier terms, unit/pack cost, delivery/FX, cash availability and approved quantities; approval of exact terms+version before supplier commitment. No AI automated buy.
- illiquid_campaign(month,rule_version,teams,targets,currency), illiquid_assignment(sku,team,cycle,valid_from/to,version) unique active assignment for SKU+campaign; owner approved reassignment with effective date, historical sale credited according to agreed event-time rule. Current master plan targets four teams × 1m KZT per month, 4m total, not confirmed actual revenue. Show quantities, posted net sale, refunds, allocations and outstanding; rules for whether payment credited must be owner-confirmed; default no official target attainment until signed rule. Refund corrections negative exactly once; cross-channel sale keyed native doc/line not multiple events. Do not include broken goods or stock reserved/invalid. 
- cash_plan(as_of,event_version,scenario_id,currency,opening_verified_balance,13 weeks forecast,assumptions,state). Opening bank+cash from finance, no double counting transfers; due receivable/payable, supplier order commitments, scheduled payroll/tax, confirmed payments, predicted separately by confidence. Week opening + expected inflows - expected outflows = closing; flag negative closing. 12-month historical reconciliation across 1С bank/cash/debt/cost/tax/source; show missing/late data instead of fabricated profit. Scenario compare not change books. User may model alternative procurement; human accountant and CEO approve source/assumptions; figures not investment advice or automatic payment. 
- marketplace reconciliation: one seller account per authorized scope; transfer Ozon responsibility with provider-side named account access, no password sharing. Open orders, returns, campaigns, reports & payout/fee/chargeback linked to immutable external IDs and mapped native docs. Separate gross/net/fee/payout/return dates & currencies, no duplicate total across connectors/manual imports. Start manual import/verified evidence while API capability disabled, move to API after merchant contract approval. 

## 60. Attendance, video, delivery communication, regulations
- Narrow offline attendance: enrolled company device with signed offline lease and current allowed employee, store encrypted local queued attendance_event(device,event_uuid,employee,IN/OUT,local_time,monotonic_sequence,lease_rev). Clock tampering/lease expiry/revoke mark REVIEW, no trusted payroll or hours until server reconciliation with received_at and roster. Dedup UUID + device sequence, catch-up after network reconnect; simultaneous devices and missing OUT require reviewer. Never allow offline role writes, inventory, accounting, customer bulk documents. No biometrics without separate explicit legal, cost, consent and technical approval. Leave request and draft HR order, human approval; payroll outside automatic AI decisions. 
- CCTV/NVR correlation: camera zone + verified server UTC calibration + order/scan event timestamps, evidence_request(order_ref,zone,time_window,reason,reviewer,expires,clip_ref?). Access video only authorized staff with purpose, approval and retention; no public raw live stream, no face recognition, no background spying. No exact clip on missing clock sync; label uncertainty, human evidence review; event not auto guilt. Vendor NVR API compatibility and legal review gate, otherwise manual incident reference.
- Driver work portal/PWA (mobile capability): least-privilege assigned delivery ID, verified stop address, contact as needed, proof/exception upload, route guidance optional; personal phone no broad VPN or whole CRM, no mandatory personal tracking. Managed company mobile preferred; short session, no caching address list/export. Confirm recipient before sending накладная, only authorized artifact through approved channel. Proof is not stock/payment authority; server ack after Core validates. Offline proof draft allowed only with separately approved encrypted, bounded mobile capture; default online-required; never imply successful delivery without server confirm.
- Call analysis: approved business audio import/manual note into quarantine; employee/client notice/legal basis, source assertion, retention; local STT/LLM proposes call outcome, quantity/date/commitments/next step, human reviewer corrects and confirms; no inventing facts, no disciplinary decision, no hidden recording or interception. SIP/cellular automation remains deferred/vendor pilot. 
- SOP regulation(version,locale,content_hash,audience,approved_by,effective_at,state), acknowledgement(employee,version,received_at), separate task acceptance and proof. RU/KZ content paired by canonical regulation ID and review, no automatic translation becomes binding. 29 guide summaries as source inventory; final signed content not available until owner provides versions. Training, contractor deliverables, procurement/hiring cost approval, AILIN artwork/print approval use task and SOP approval with evidence. Plan calendar owner vs engineering dates distinct. Attach data only within appropriate department scope. 

## 61. Новые обязательные сценарии SC106–SC136

Каждый сценарий включает happy path, отказ/гонку, приёмку и собственную задачу. Общие T1–T6, audit/outbox, fail-closed и безопасный ручной режим из базового ТЗ действуют всегда.

### SC106 — Безопасный перенос демо AUTERRA OS (AUD01, G1/G2)
- До: Архив проверен; авторизация демо не используется.
- Последовательность: Инвентаризировать UI и лицензии; отделить fixtures; заменить выбор person/role на principal из OIDC; перенести commands в Core; выполнить тесты на PostgreSQL с двумя независимыми пользователями.
- Отказы и конкуренция: Подмена staff/owner, одинаковый ключ с другим payload, self-approval, чужой объект, повтор после commit; отказ 403/409, никакого изменения.
- Приёмка: Демо не выдаётся за production; UI parity, доказан отказ подмены и hash mismatch, тестируемая сборка.
- API: ACCESS_ME, ACCESS_GRANT, APPROVAL_DECIDE, OP_STATUS

### SC107 — Приёмка четырёх рядов склада (AUD02, G2)
- До: Активная кампания, четыре уникальных ряда, разрешённый состав проверяющих.
- Последовательность: Начальник назначает ряд; исполнитель сканирует 10 ходовых и 10 годных неликвидов; фиксирует состояние, план и подтверждённые фото/видео; подаёт акт; независимый проверяющий посещает ряд и принимает/отклоняет; закрытие при четырёх принятых актах.
- Отказы и конкуренция: Повтор SKU, недостаток позиций, повреждённый товар, чужой ряд, self-review, конкурирующее изменение; вернуть на исправление/карантин; не обнулить остатки.
- Приёмка: 4×20 уникальных строк в рамках списка, 4 доказанных акта; нет движения запасов из уборки.
- API: ROW_ACT_CREATE, ROW_ACT_SUBMIT, ROW_ACT_REVIEW, ROW_ACT_REOPEN

### SC108 — Адресное хранение и ревизия 120 дней (AUD03, G2)
- До: Верифицированы native 1С mapping, склад и иерархия; иначе read-only.
- Последовательность: Создать ряд/стеллаж/полку/ячейку; сопоставить штрихкод с SKU; фиксировать baseline и watermark; сканировать фактический остаток; движение между ячейками через одну native операцию; сверить движения между срезом и наблюдением.
- Отказы и конкуренция: Цикл дерева, дубликат кода, отрицательный перенос, неверный штрихкод, timeout после записи, движение при подсчёте; заблокировать/сверить без второго списания.
- Приёмка: Нет отрицательных stock и потери карточек; 120-дневный график с чекпоинтом, 1С тотал неизменён наблюдением.
- API: TRANSFER_CREATE, COUNT_RECORD, ERP_DELTA, LOCATION_WRITE, COUNT_SESSION_OPEN, COUNT_SESSION_OBSERVE

### SC109 — Повторный счёт и смена ревизоров (AUD04, G2)
- До: Первая сессия подсчёта неизменяема; divergence обнаружен.
- Последовательность: Сохранить первую запись; назначить другого сотрудника; пересчитать и повторно учесть native движения; оформить расхождение; бухгалтер подтверждает отдельную корректировку; передать открытые ячейки следующей смене.
- Отказы и конкуренция: Подмена первого count, тот же счётчик, поздний event, lock contention, пропуск смены; новая версия и сверка, не потерять запись.
- Приёмка: Два независимых доказательства, идемпотентный native adjustment, подписанная передача; no silent reset.
- API: COUNT_RECORD, OP_RECONCILE, COUNT_SESSION_REVIEW, COUNT_HANDOVER

### SC110 — Фотозона и публикация товарных карточек (AUD05, G3)
- До: Подтверждён SKU, право на изображения; workstation enrolment.
- Последовательность: Загрузить в quarantine; проверка вредоносности, EXIF и PII; сверить SKU и бренд; reviewer принимает; сгенерировать публичные размеры; publish только активного товара и одобренного медиа.
- Отказы и конкуренция: Несовпадение, ошибочное фото, мусорный файл, отзыв approval, stale price; не публиковать или снять с витрины/cache.
- Приёмка: Публичный DTO содержит только одобренный asset; отзыв снимает доступ, оригинал под ACL.
- API: DOCUMENT_UPLOAD, STORE_PUBLIC_SEARCH, PRODUCT_MEDIA_STAGE, PRODUCT_MEDIA_REVIEW

### SC111 — Артикул, OE-кроссы и идентичность SKU (AUD06, G2)
- До: Известны ключ 1С, бренд, упаковка и единицы.
- Последовательность: Импортировать GUID и исходный артикул; построить нормализованный индекс; добавить проверенные OE aliases many-to-many; exact/ambiguous switch; оператор подтверждает связь.
- Отказы и конкуренция: Пустой артикул, одинаковый OEM разных брендов, slash/дефис, разные упаковки; не объединять автоматически и не утверждать fitment.
- Приёмка: Повтор импорта не создаёт дублей; поиск показывает варианты, источник и brand/UOM.
- API: PRODUCT_LIST, CATALOG_PART_SEARCH, PART_ALIAS_LINK

### SC112 — Денежные суммы, документы, округление (AUD07, G2)
- До: Бухгалтер подтвердил native поля, scale, налог и статусы.
- Последовательность: Импортировать exact decimal source line/document totals и revision; сравнить печатное отображение; расхождение выделить, проверить native итог и утверждённое правило; posted doc неизменяем; возврат отдельным документом.
- Отказы и конкуренция: PDF округление, разные валюты, неизвестный VAT, timeout, correction race; hold/reconcile, не float и не перезапись суммы.
- Приёмка: Фикстура 10×3810.36 против 38103.55 сохранит native итог; нет двойного posting/refund.
- API: PAYMENT_STATUS, FIN_ALLOCATE, OP_RECONCILE, SOURCE_DOC_REVIEW

### SC113 — Черновик напоминания по долгу (AUD08, G5)
- До: Сверенный долг и подтверждённый контакт/канал.
- Последовательность: Получить открытые obligations; проверить partial allocation и срок; сформировать один draft на doc revision; ответственный подтверждает адресата и текст; отправляет через разрешённый бизнес-канал или вручную; фиксируется подтверждение.
- Отказы и конкуренция: Погашение/коррекция после draft, контакт не тот, личный WhatsApp, повтор; invalidate и новый review, не auto-send.
- Приёмка: Один draft на doc/rev/purpose; без подтверждения нет отправки и финансовой проводки.
- API: CHANNEL_INTAKE, OP_STATUS, DEBT_DRAFT, DEBT_DRAFT_DECIDE, DEBT_DRAFT_DISPATCH

### SC114 — Сравнение прайсов поставщиков и конкурентов (AUD09, G2)
- До: Разрешённые источники прайса; валюта и единицы известны.
- Последовательность: Импорт в staging; scan; сопоставить brand/SKU/pack; нормализовать unit cost, VAT, FX, freight и дату наличия; показать exact/ambiguous; reviewer утверждает; сформировать отдельное клиентское предложение из своих цен.
- Отказы и конкуренция: Неполная цена/НДС, OCR mismatch, expired FX, stale availability, массовый экспорт; noncomparable/approval; не раскрывать confidential source.
- Приёмка: Видны формула, assumptions и источник; сравнение не меняет 1С; Power BI только отдельным пилотом.
- API: EXPORT_REQUEST, IMPORT_STAGE, IMPORT_PREVIEW, PRICE_COMPARE, PRICE_COMPARE_REVIEW

### SC115 — Карточка оптовика и передача клиентов (AUD10, G2)
- До: Менеджер и клиент имеют актуальную scope; verified 12m ledger.
- Последовательность: Показать posted net sales, debt, latest payment, top3 SKU по approved definition; подготовить open commitments и tasks; owner утверждает передачу; Core атомарно меняет ownership/grants и записывает audit.
- Отказы и конкуренция: Два handover одновременно, просроченное approval, старый менеджер читает после смены, неполные 12m; optimistic conflict/revoke, unknown вместо zero.
- Приёмка: Один владелец, история сохранена, отзыв доступа работает и в AI/cache; deterministic top3.
- API: CONTACT_LIST, TASK_REASSIGN, CONTACT_UPDATE, WHOLESALER_CARD, CUSTOMER_HANDOVER

### SC116 — Поиск новых оптовых клиентов (AUD11, G4)
- До: Разрешён публичный business directory, доступный законным способом.
- Последовательность: Искать компании по approved query; записать provenance и business contact; dedupe; сотрудник проверяет релевантность и канал; создаёт lead вручную; фиксирует opt-out.
- Отказы и конкуренция: Неподтверждённый контакт, личные профили, запрещённый scrape, duplicate, opt-out; не импортировать/не обращаться.
- Приёмка: Никаких скрытых персональных выгрузок/массового авто outreach; проверяемый lead source.
- API: LEAD_CREATE, PROSPECT_STAGE

### SC117 — Запрос помощи между отделами (AUD12, G4)
- До: Идентифицирован order/task и доступные отделы.
- Последовательность: Создать help request с SLA и минимальным контекстом; route получателю через Core; ограниченная group membership; принять, выполнить, приложить proof; requester проверяет/закрывает; Brain эскалирует.
- Отказы и конкуренция: Чужой заказ, повтор запроса, срок истёк, отказ отдела, изменение ACL; deny/redact, reassignment или escalation.
- Приёмка: Одно поручение/ответственный, видно срок, результат и история; Telegram не раскрывает закрытые поля.
- API: TASK_TRANSITION, CHANNEL_BIND, HELP_REQUEST

### SC118 — Реестр ошибок и корректирующие действия (AUD13, G4)
- До: Категория, owner, order/bin и доказательство.
- Последовательность: Зарегистрировать issue; классифицировать причину с human review; назначить действие, срок; исполнитель подаёт evidence; independent reviewer проверяет; закрыть или reopen; агрегировать на сопоставимый объём.
- Отказы и конкуренция: Ложное AI обвинение, duplicate issue, missing proof, просроченная задача; review/escalate; отказ self-approval.
- Приёмка: История причины, ответственного, срока и повторного открытия; не изменять payroll.
- API: TASK_TRANSITION, ISSUE_CREATE, ISSUE_TRANSITION

### SC119 — KPI с возможностью оспаривания (AUD14, G4)
- До: Версия KPI, scope и source watermark утверждены.
- Последовательность: Рассчитать метрику по утверждённым numerator/denominator; показать evidence и окно; сотрудник создаёт appeal; независимый проверяющий исправляет источник/version; пересчёт и публикация новой версии.
- Отказы и конкуренция: Позднее событие, zero denominator, неверное сравнение отделов, self-review; mark unavailable или supersede, не silent update.
- Приёмка: Воспроизводимый расчёт, исходная и исправленная версии доступны по ACL; no auto discipline/payroll.
- API: METRIC_PUBLISH, METRIC_QUERY, KPI_APPEAL, KPI_APPEAL_REVIEW

### SC120 — Еженедельные 10 ходовых и закупка дворников (AUD15, G4)
- До: Наличие и продажи из 1С свежие; approved ranking and eligibility.
- Последовательность: Сформировать недельный batch; вычислить confirmed net sold, stock, inbound; ранжировать; выбрать до 10, объяснить недостаток; для дворников собрать quotes/terms/cash; руководитель подтверждает purchase request exact terms.
- Отказы и конкуренция: Возврат/двойной event, stale source, недостаток SKU, изменение цены, freeze/approval stale; hold или re-review, не заказ поставщику автоматически.
- Приёмка: 10 реальных кандидатов если доступны; закупочное поручение проверено, без тайного платежа.
- API: PURCHASE_REQUEST, PURCHASE_APPROVE, DEMAND_BATCH, DEMAND_REVIEW

### SC121 — Месячная кампания неликвидов четырёх команд (AUD16, G4)
- До: Владелец утверждает eligibility, правило атрибуции, четыре teams и цели.
- Последовательность: Создать месячную кампанию; назначить SKU ровно одной команде на интервал; засчитать posted net sale по native doc/line; отдельно paid outstanding/returns; показать план/факт; review и переназначение с effective date.
- Отказы и конкуренция: Дубли assignment, повтор продажи по каналам, возврат после закрытия, повреждённый SKU; unique lock, correction event, исключить invalid stock.
- Приёмка: Четыре цели по 1m KZT как план, не факт; total net без дублей; платёжные правила подписаны до official KPI.
- API: ORDER_READ, FIN_REPORT, ILLIQUID_ASSIGN, ILLIQUID_REPORT

### SC122 — 13-недельный cashflow и 12-месячная сверка (AUD17, G4)
- До: Бухгалтер подтвердил source balances/commitments и FX.
- Последовательность: Снять as_of; разнести verified cash, receivables/payables, supplier/payroll/tax commitments; сгруппировать 13 недель; просчитать opening+in-out=closing; review прогноз и сравнить 12m actual; экспорт scoped.
- Отказы и конкуренция: Нет источника, банковский transfer посчитан дважды, overdue, валюта mismatch, поздняя posting; mark unknown/recompute new version.
- Приёмка: План и факт отдельно; отрицательный closing flagged; ничего не проводит и не инициирует оплату.
- API: FIN_REPORT, CASH_PLAN_CREATE, CASH_PLAN_REVIEW

### SC123 — Передача маркетплейса и сверка выплат (AUD18, G5)
- До: Seller account подтверждён, API capability отдельно; иначе manual source.
- Последовательность: Передать роль через provider named account; собрать order/return/fee/payout; сопоставить 1С native docs; reconcile by external IDs; оператор разрешает discrepancy и фиксирует evidence.
- Отказы и конкуренция: API unavailable, fee reversal, duplicate import, mismatch currency, password-sharing; manual review, no fabricated sync.
- Приёмка: Нет двойного gross/net; access прежнего сотрудника отозван; статус pilot/active правдив.
- API: IMPORT_APPROVE, MARKETPLACE_SYNC, MARKETPLACE_CASES, SETTLEMENT_IMPORT

### SC124 — Офлайн табель и отпуск (AUD19, G4)
- До: Managed device, signed lease and approved HR policy; иначе online only.
- Последовательность: Зафиксировать IN/OUT encrypted queue с uuid/seq/client time; reconnect передать серверу; сверить roster/received_at; конфликт на HR review; согласовать отпуск отдельно; approved record доступен только HR scope.
- Отказы и конкуренция: Clock rollback, stale lease, revoked account, duplicate/missing OUT, два устройства; quarantine/review, не payroll; никакого offline stock.
- Приёмка: Повторы не дублируют часы; спорное время не утверждается автоматически; только narrow attendance write.
- API: EMPLOYEE_PROFILE, CALENDAR_UPDATE, ATTENDANCE_SYNC, ATTENDANCE_REVIEW

### SC125 — CCTV evidence по заказу (AUD20, G6)
- До: NVR pilot, законное основание, clock sync and zone mapping.
- Последовательность: Запросить clip по order/zone/time и причине; authorized reviewer утверждает минимальный interval; получить и hash segment; связать доказательство; закрыть с TTL.
- Отказы и конкуренция: Clock mismatch, wrong zone, missing footage, unauthorized scope; deny/uncertain; не делать автоматический вывод о сотруднике.
- Приёмка: Нет общего raw stream и face recognition; audit запросов и expiry; manual reference fallback.
- API: DOCUMENT_REVOKE, DOCUMENT_STATUS, VIDEO_EVIDENCE_REQUEST, VIDEO_EVIDENCE_REVIEW

### SC126 — Регламенты RU/KZ, подрядчики, календарь (AUD21, G4)
- До: Владелец предоставляет версии документов; 29 summaries не считаются подписанными.
- Последовательность: Загрузить/version/hash; связать RU/KZ; approver сверяет содержание; publish с audience/effective date; ack сотрудника отдельно от task acceptance; contractor deliverable/hiring/marketing approval по заданному scope.
- Отказы и конкуренция: Различие переводов, missing final SOP, outdated acknowledgment, deadline conflict; draft/return и новое согласование.
- Приёмка: История редакций, acknowledgement на точный hash; планы 90/120/2027 не скрыто равны 25 дням.
- API: TASK_CREATE, DOCUMENT_UPLOAD, SOP_DRAFT, SOP_PUBLISH, SOP_ACK

### SC127 — Инвентаризация железа и сетевых границ (AUD22, G1/G6)
- До: Письменное согласование владельца; доступ только авторизованным IT.
- Последовательность: Сверить фактический CPU/GPU/RAM/storage/UPS, OS, AP/switch/VLAN, link/CGNAT, NAS и резервный интернет; согласовать single-PC Ubuntu baseline; выполнить lab DNS/perimeter/restore check.
- Отказы и конкуренция: Расхождение Mac/NAS, AP без VLAN, CGNAT, нет внешнего backup; disable зависимую capability, ADR без покупки.
- Приёмка: Список моделей/версий/схема, owner signoff и проверяемые network constraints.
- API: HEALTH_STATUS, VPN_STATUS

### SC128 — Native 1С транзакции и асинхронная сверка (AUD23, G1/G2)
- До: Read-only discovery и тестовая копия, интегратор и бухгалтер.
- Последовательность: Определить native GUID, reserve/release/TTL, exact prices/warehouse/tax/payment statuses; выполнить two-buyer test; Core commit command+outbox; worker вызывает native op с UUID; получить или сверить результат перед переходом.
- Отказы и конкуренция: Timeout-after-commit, duplicate different hash, reordered event, deadlock/serialization, partial response; bounded retry only known rollback, reconcile unknown, quarantine mismatch.
- Приёмка: Никогда две продажи единицы; нативный doc один; подписанный schema/authority contract и documented failure test.
- API: ORDER_CREATE, RESERVE_EXTEND, ORDER_CANCEL, PAYMENT_CALLBACK, OP_RECONCILE, ERP_DELTA

### SC129 — VPN, endpoint, DLP и единая квота каталога (AUD24, G6)
- До: Managed laptop, current posture, SSO/MFA и VPN identity; OS edition supports controls.
- Последовательность: Проверить user/device/network zones; block websites/ads/download by policy, native application and browser; unified part search quota subject+scope+purpose across UI/API/AI/1С; request export; scan+review+short grant; expire/revoke.
- Отказы и конкуренция: Alt browser/DoH, local admin, tunnel bypass, changed blob/hash, token theft, quota race, VPN loss; quarantine protected routes, deny unsupported, no silent fallback.
- Приёмка: Work search works; mass export denied, allowed exact file version only, independent test on Windows/macOS; no absolute privacy claim.
- API: DEVICE_POSTURE, EXPORT_DOWNLOAD, AI_TOOL, VPN_STATUS, VPN_REVOKE, FILE_INTAKE_REQUEST, FILE_INTAKE_TRANSITION, CATALOG_PART_SEARCH, CATALOG_BULK_EXPORT_REQUEST

### SC130 — GPS неизвестной модели и полевые отказы (AUD25, G4/G6)
- До: До инвентаризации: simulator-only, capability DISABLED.
- Последовательность: Зарегистрировать tracker model/protocol/SIM/APN/time/TLS; isolated gateway decode test; bind vehicle/version; validate duplicate/out-of-order/clock fix; show last fix+age; dispatch/arrival evidence independent.
- Отказы и конкуренция: Unknown protocol, spoofed identity, CGNAT, late duplicate, impossible movement, no signal; quarantine or stale, no auto delivery.
- Приёмка: Полевой запуск только после controlled drive test and secure ingress; IMEI не криптографическая идентичность.
- API: CAPABILITY_ACTIVATE, FLEET_BIND, FLEET_POSITION_INGEST, FLEET_LIVE

### SC131 — Политика персональных данных и AI memory (AUD26, G6)
- До: Назначен ответственный за данные; purpose-based classification and notices.
- Последовательность: Разделить personal/work; утвердить retention/access/locality/backup/egress; capture corporate agent session with scope; restricted cloud fallback deny; CEO/admin memory.read_all purpose/audit; deletion or legal hold workflow.
- Отказы и конкуренция: Личная беседа, DLP violation, audit failure, wrong retention, revoked rights, provider outage; do not ingest outside purpose, fail closed corporate privileged operation.
- Приёмка: Юридическое заключение и тест egress/capture, backup geography и scoped read; никак не утверждать скрытое слежение.
- API: DOCUMENT_REVOKE, AI_TOOL, SESSION_SYNC, MEMORY_VIEW, AUDIT_QUERY

### SC132 — Заморозка контрактов и совместимость API (AUD27, G2)
- До: Registry IDs, domain owners и authoritative source известны.
- Последовательность: Для каждого route оформить DTO fields/type/nullability, action permission, state/guard or N/A, transaction boundary, status/errors, event schema/version and privacy; link scenario and test; review ambiguity and contract evolution.
- Отказы и конкуренция: Duplicate route, conflicting FSM, stale approval/version, backwards incompatible client, missing authZ; deny build/release until resolved.
- Приёмка: Machine validated cross refs, reviewed semantic mapping; SQL/YAML generated during dev after schema signoff, not claimed created.
- API: N/A — проверка design-time; отдельного runtime endpoint нет.

### SC133 — Реалистичный 25-дневный engineering plan (AUD28, G1/G8)
- До: Измеренный hardware budget, owner-approved scope and availability.
- Последовательность: Суммировать P0 effort; allocate team/person-day; test baseline contention DB/CPU/GPU; define service priority and queue limits; stage gates by dependency; owner signs phase/release plan.
- Отказы и конкуренция: GPU OOM, 20 simultaneous chats, insufficient staff, schedule slips; background throttling, manual workflow, no scope drop without owner.
- Приёмка: Capacity evidence and signed staffing plan; 800 tok/s or 96% quality remains research, sales independent AI.
- API: HEALTH_STATUS, RELEASE_TRANSITION

### SC134 — Восстановление после полной потери ПК (AUD29, G6/G8)
- До: Encrypted backup offhost+local, independent keys, authorized replacement environment.
- Последовательность: Simulate clean isolated restore; recover DB/1С/native backups, documents, secrets/certs and policy epochs; verify integrity; reconcile providers and outbox uncertain writes; restore ingress only after smoke/security checks.
- Отказы и конкуренция: Corrupt backup, unavailable key, stale grant, replay duplicate, disk failure; stop release, alternate verified snapshot, reconcile and alert.
- Приёмка: RPO/RTO measured per failure class; no 5-minute guarantee after hardware loss; evidence and runbook.
- API: OP_RECONCILE, BACKUP_STATUS, HEALTH_STATUS

### SC135 — Импорт согласованных рабочих записей звонков (AUD30, G5)
- До: Legal basis/notice, explicitly approved business audio source; automatic SIP deferred.
- Последовательность: Upload approved file or manual note; scan and scope; local STT; Brain extracts verified commitments and confidence; reviewer corrects and approves; CRM links call and task.
- Отказы и конкуренция: No notice, wrong customer, low confidence, audio tamper, missing segment; reject/review, never hidden capture or automatic HR decision.
- Приёмка: Human-verified note and source audit; recorded-call availability not claimed without approved pilot.
- API: DOCUMENT_UPLOAD, CONTACT_TIMELINE, AUDIO_REVIEW_STAGE, AUDIO_REVIEW_DECIDE

### SC136 — Кабинет водителя, подтверждение адреса и вручения (AUD31, G4)
- До: Assigned trip, authenticated limited driver session and verified stop.
- Последовательность: Show exact assigned stop/contact; validate address; driver submits scoped proof or exception; Core validates delivery transition; confirm recipient before authorized invoice send; update Brain/dashboard after commit.
- Отказы и конкуренция: GPS stale, wrong stop, personal BYOD, duplicate proof, failed upload, revoked session; no delivered state until verified; no broad VPN/CRM.
- Приёмка: Only assigned delivery visible; proof and status audited; customer tracking excludes fleet location and private contacts.
- API: DELIVERY_PROOF, DOCUMENT_STATUS, DELIVERY_TRIP_TRANSITION, DELIVERY_STATUS_READ, DRIVER_TRIP_READ, DRIVER_TRIP_PROOF

## 62. API / FSM / data ownership — уточнение

Реестры v4.2 каноничны. Новые API — логические контракты, не OpenAPI YAML. DTO RowItem содержит sku_id UUID, category enum, observed_qty decimal, condition enum, sale_plan string?, evidence_ids UUID[]; AttendanceEvent содержит event_uuid UUID, device UUID, employee UUID (сверяется с principal), kind IN/OUT, local_time RFC3339, monotonic_sequence int64, lease_rev int, signature bytes. Decimal передаётся строкой с явно утверждёнными scale и UOM; UUID и UTC timestamps везде, timezone для бизнес-календаря. Не доверять caller owner_id как grant. Version int64, обязательный Idempotency-Key для command, If-Match/version при update; создать при отсутствии записи, unique key scope principal+action+key с canonical normalized request SHA-256; mismatch 409. Error envelope code, correlation_id, retryable, safe_message; без секретов/PII. GET не меняет домен.

Новые permission keys не предоставляют доступ сами по себе: register→deny default→CEO/trusted admin grant scope→check at service entry and immediately before irreversible effect. Команды из n8n/Brain действуют delegated capability с конкретным user/service identity и действующим policy epoch. Internal FSM events и business projections имеют единый causation_id; ingress/outbox inbox dedup. Branch выбирает backend по решению проверяющего и источнику, не по произвольному destination из request. Операции без FSM: отдельный lifecycle не создаётся; LOCATION_WRITE/alias link/price review of native document/customer handover/illiquid assign — атомарные versioned записи владельца; HELP_REQUEST — существующий Task; PROSPECT_STAGE — existing lead staging; SETTLEMENT_IMPORT — existing import batch; SOP_ACK — immutable receipt; DRIVER_TRIP_PROOF — existing shipment proof transition; GET — scope projection. SC132 — design-time contract test (нет runtime API).

Owner boundaries: warehouse (locations, count, row acts), catalog (identity/media/aliases), CRM (handover/prospects), finance (source document review, debt, cash forecast), communication (delivery intents/audio), procurement (comparison/demand), tasks (help/issues), dashboard (KPI read/appeals), HR (attendance), workplace (NVR evidence), documents (SOP), logistics (driver). Core module owns its transaction and local outbox; 1С owns posted monetary and quantity facts, separate Medusa shop/cart read projection; no direct cross-component SQL. Cross-module communications typed service ports and verified events; separate databases Core, Brain/Memory, IAM, Medusa, n8n, Traccar as in v4.1. No XA; cross-DB eventual consistency + reconciliation, no distributed lock across network call. Stable order of locks by aggregate type and ID; short transactions, FOR UPDATE only bounded rows, SKIP LOCKED only for work queue, deadlock/serialization known rollback whole transaction retry with jitter and cap; ambiguous remote result lookup by operation ID before any retry; outbox delivery at-least-once, inbox unique event ID, replay uses original causation; poison quarantined with controlled replay. Backpressure with bounded per-class pools and high priority for auth/stock/payment; no unbounded inference threads.

Detailed new route table (full fields in JSON):

| Action | Route | Permission | FSM / lifecycle |
|---|---|---|---|
| ROW_ACT_CREATE | POST `/v1/warehouse/row-acts` | warehouse.row_act.create | row_acceptance/create |
| ROW_ACT_SUBMIT | POST `/v1/warehouse/row-acts/{id}/submit` | warehouse.row_act.submit | row_acceptance/submit |
| ROW_ACT_REVIEW | POST `/v1/warehouse/row-acts/{id}/review` | warehouse.row_act.review | row_acceptance/review |
| ROW_ACT_REOPEN | POST `/v1/warehouse/row-acts/{id}/reopen` | warehouse.row_act.reopen | row_acceptance/reopen |
| LOCATION_WRITE | POST `/v1/warehouse/locations` | warehouse.location.manage | existing/none |
| COUNT_SESSION_OPEN | POST `/v1/warehouse/count-sessions` | warehouse.count.start | stock_count_session/open |
| COUNT_SESSION_OBSERVE | POST `/v1/warehouse/count-sessions/{id}/observe` | warehouse.count.record | stock_count_session/observe |
| COUNT_SESSION_REVIEW | POST `/v1/warehouse/count-sessions/{id}/review` | warehouse.count.review | stock_count_session/review |
| COUNT_HANDOVER | POST `/v1/warehouse/count-sessions/{id}/handover` | warehouse.count.handover | stock_count_session/handover |
| PRODUCT_MEDIA_STAGE | POST `/v1/catalog/items/{id}/media` | catalog.media.upload | product_media/stage |
| PRODUCT_MEDIA_REVIEW | POST `/v1/catalog/media/{id}/review` | catalog.media.review | product_media/review |
| PART_ALIAS_LINK | POST `/v1/catalog/items/{id}/aliases` | catalog.alias.review | existing/none |
| SOURCE_DOC_REVIEW | POST `/v1/finance/source-documents/{id}/review` | finance.reconcile | existing/none |
| DEBT_DRAFT | POST `/v1/finance/obligations/{id}/reminder-drafts` | finance.reminder.draft | debt_reminder/draft |
| DEBT_DRAFT_DECIDE | POST `/v1/comms/debt-reminders/{id}/decision` | finance.reminder.review | debt_reminder/decide |
| DEBT_DRAFT_DISPATCH | POST `/v1/comms/debt-reminders/{id}/dispatch` | finance.reminder.send | debt_reminder/dispatch |
| PRICE_COMPARE | POST `/v1/procurement/price-comparisons` | procurement.compare | price_comparison/prepare |
| PRICE_COMPARE_REVIEW | POST `/v1/procurement/price-comparisons/{id}/review` | procurement.compare.review | price_comparison/review |
| WHOLESALER_CARD | GET `/v1/crm/contacts/{id}/wholesaler-card` | crm.contact.read | existing/none |
| CUSTOMER_HANDOVER | POST `/v1/crm/contacts/{id}/handover` | crm.contact.handover | existing/none |
| PROSPECT_STAGE | POST `/v1/crm/prospects` | crm.prospect.stage | existing/none |
| HELP_REQUEST | POST `/v1/tasks/help-requests` | tasks.help.create | existing/none |
| ISSUE_CREATE | POST `/v1/tasks/issues` | tasks.issue.create | issue_record/create |
| ISSUE_TRANSITION | POST `/v1/tasks/issues/{id}/transition` | tasks.issue.transition | issue_record/transition |
| KPI_APPEAL | POST `/v1/dashboard/kpi-appeals` | metrics.appeal.create | kpi_appeal/create |
| KPI_APPEAL_REVIEW | POST `/v1/dashboard/kpi-appeals/{id}/review` | metrics.appeal.review | kpi_appeal/review |
| DEMAND_BATCH | POST `/v1/procurement/demand-batches` | procurement.demand.generate | demand_batch/generate |
| DEMAND_REVIEW | POST `/v1/procurement/demand-batches/{id}/review` | procurement.demand.review | demand_batch/review |
| ILLIQUID_ASSIGN | POST `/v1/sales/illiquid-campaigns/{id}/assignments` | sales.illiquid.assign | existing/none |
| ILLIQUID_REPORT | GET `/v1/sales/illiquid-campaigns/{id}/report` | sales.illiquid.read | existing/none |
| CASH_PLAN_CREATE | POST `/v1/finance/cash-plans` | finance.plan.create | cash_plan/create |
| CASH_PLAN_REVIEW | POST `/v1/finance/cash-plans/{id}/review` | finance.plan.review | cash_plan/review |
| SETTLEMENT_IMPORT | POST `/v1/marketplaces/settlements/imports` | marketplace.settlement.import | existing/none |
| ATTENDANCE_SYNC | POST `/v1/hr/attendance/events` | hr.attendance.submit | attendance_review/receive |
| ATTENDANCE_REVIEW | POST `/v1/hr/attendance/{id}/review` | hr.attendance.review | attendance_review/review |
| VIDEO_EVIDENCE_REQUEST | POST `/v1/workplace/video-evidence` | video.request | video_evidence/request |
| VIDEO_EVIDENCE_REVIEW | POST `/v1/workplace/video-evidence/{id}/decision` | video.review | video_evidence/decide |
| SOP_DRAFT | POST `/v1/docs/regulations` | docs.regulation.draft | regulation/draft |
| SOP_PUBLISH | POST `/v1/docs/regulations/{id}/publish` | docs.regulation.publish | regulation/publish |
| SOP_ACK | POST `/v1/docs/regulations/{id}/ack` | docs.regulation.ack | existing/none |
| AUDIO_REVIEW_STAGE | POST `/v1/comms/audio-reviews` | comms.audio.import | audio_review/stage |
| AUDIO_REVIEW_DECIDE | POST `/v1/comms/audio-reviews/{id}/decision` | comms.audio.review | audio_review/decide |
| DRIVER_TRIP_READ | GET `/v1/driver/trips/{id}` | delivery.assigned.read | existing/none |
| DRIVER_TRIP_PROOF | POST `/v1/driver/trips/{id}/proof` | delivery.assigned.proof | existing/none |

## 63. Extended n8n workflow templates

WF01–20 retained; WF21–31 additional logical templates; not importable workflows yet. Trigger only committed outbox or Core scheduler, not arbitrary n8n time-based business authority. Every template has signed service token, allowlisted Core endpoint, event/version/schema validation, durable run key, no raw business DB or AI tool side effect, callback receives authoritative job status. Retry only idempotent delivery; unknown send/ERP results require reconcile.

### WF21 (SC107, SC109)
- Trigger: row_act.submitted/count discrepancy
- Dedup: aggregate+version+reviewer
- Flow: Core loads scoped record → validate evidence manifest → resolve independent reviewer → create or link review task → notify authorized recipient → ack receipt
- Failure: duplicate same task; missing reviewer/evidence BLOCKED; no inventory change

### WF22 (SC110)
- Trigger: media.reviewed or media revoked
- Dedup: media_id+version+destination
- Flow: Core read approved public asset → conditional publish or tombstone → Medusa projection → check cache invalidation → ack
- Failure: revoke wins over stale publish; scan failure never external

### WF23 (SC113)
- Trigger: Core schedule due obligation
- Dedup: obligation+native revision+template+purpose
- Flow: Core verify debt → create/reuse draft → private finance review assignment → wait outside n8n → reload amount/recipient/approval → authorized dispatch intent → receipt/reconcile
- Failure: payment or rev change invalidates; no automatic personal account sending

### WF24 (SC117, SC118)
- Trigger: help/issue opened or overdue
- Dedup: issue/task+version+SLA window
- Flow: Core checks scope and current deadline → resolve reviewer or target department → notify minimal fact → record delivery → check closure only via Core
- Failure: no auto close; stale/closed suppress; one escalation per window

### WF25 (SC120)
- Trigger: Core weekly schedule
- Dedup: week+scope+policy version
- Flow: fresh sales inventory read → deterministic ranking in Core → optional Brain explanation → candidate batch review → link verified purchase proposal → notify
- Failure: stale/missing data blocks; fewer candidates reported; not auto purchase

### WF26 (SC121)
- Trigger: posted sale/return affected campaign
- Dedup: native doc+line+revision+event
- Flow: Core dedup → resolve effective assignment → update net and cash projections → check version/late return → emit report changed
- Failure: unassigned item excluded, correction deterministic; no double count

### WF27 (SC122, SC123)
- Trigger: Core month/week or settlement import
- Dedup: source+as_of+scenario or batch hash
- Flow: Core reconcile source → produce cash plan or marketplace issue → finance review → private dashboard/report notification
- Failure: unknown not zero; no payment/ledger change

### WF28 (SC124, SC126)
- Trigger: attendance review pending or SOP published
- Dedup: employee+event/version+type
- Flow: Core resolve authorized HR or audience → one task per unresolved case/version → notify private → await independent decision/ack → mark delivery only
- Failure: no payroll automation; revoke before send; no broadcast employee times

### WF29 (SC130, SC136)
- Trigger: tracking stale or delivery exception
- Dedup: vehicle/trip+transition version+window
- Flow: Core current assigned state → mark freshness independently → create logistics task → notify scoped dispatch manager → receive recovery or proof event
- Failure: no GPS-derived delivered; no raw customer address in group

### WF30 (SC129, SC131, SC134)
- Trigger: security drift/DLP refusal/backup restore exception
- Dedup: incident fingerprint+policy version+window
- Flow: Core classifies and contains → minimal private IT notice → authorized containment approval if required → runbook and evidence → Core resolution
- Failure: no shell, secrets or file blobs in n8n; fail closed; no broad re-enable

### WF31 (SC135)
- Trigger: approved business audio staged
- Dedup: audio id+version
- Flow: Core scoped quarantine and local parser job → wait outside workflow → human CRM note review → link confirmed note → notify
- Failure: no covert capture, cloud STT of restricted audio, or guessed outcomes

## 64. Release decision, scope and remaining evidence
**G1 audit of provided sources complete; live compatibility G1 NOT PASSED.** GO for discovery, clean repo, contracts, isolated fixtures and implementation without live writes. No production approval. 36 findings have a specified corrective scenario; closure requires executed evidence. P0 total revised to 1761 person-hours (additive estimate; deduplicate at planning), ≈70.4 team-hours/day at 25 days excluding P1/R&D/LATER. A solo 25×8=200 hours cannot implement this estimate. Staffing/parallelization and agreed phase order mandatory; no silently removed feature. All gates remain NOT_STARTED as implementation. Formal SQL migrations, OpenAPI YAML, importable n8n JSON and PRC suite deferred as explicitly requested; logical specifications in this package are their implementation inputs; no claim of executable code.

| Decision/evidence to obtain | Owner | Dependent live capability | Safe fallback |
|---|---|---|---|
| Actual model/VRAM/CPU/OS/UPS and network gear, ISP/CGNAT; clarify Mac/NAS plan vs single Ubuntu PC | IT + CEO | all live network/GPU, restore | lab only, no purchase assumed |
| 1С configuration/version, DBMS, role, native reserve/release/expiry/payment/rounding/fiscal and test clone | 1С integrator + accountant | all native writes/checkout | verified read-only projection; manual 1С |
| Merchant agreements, Kaspi QR provider callback, refunds/COD, external channel credentials | Finance/CEO | online payment and channel adapters | verified manual or approved link; no false paid state |
| Company-approved data policy, legal basis, storage location, offsite keys, egress and notices | data owner/legal/IT | work memory, export/cloud, audio/CCTV | restricted local processing only if approved; manually verified tasks |
| GPS tracker make/protocol/TLS/SIM/APN, test drive, mapping license | Logistics/IT | live GPS | simulator labeled TEST; manual status |
| Windows/macOS editions and management, DNS/VPN path, software/download enforcement | IT | remote access, DLP | office supervised access to approved device; deny unsupported protected features |
| Approved company SOP originals RU/KZ, inventory date, KPI formula/illiquid attribution, customer handover and finance rules | CEO/department owners | binding policy/KPI | draft and manual review, no official KPI from hypothesis |
| Clefio corporate profile capture/authorization, provider boundaries, local model pin and throughput | AI lead | corporate AI actions/cloud fallback | Core manual work; restricted cloud disabled |
| Independent scenario/security/UAT evidence and loss-of-PC restore | Lead + IT + CEO | G8 | no launch |

G2: freeze permission/DTO/event/transaction ownership, native 1С discovery, real PG integration and concurrency tests.
G3: media/price authority, Medusa adapters, verified checkout and payments; no native duplicate reservation.
G4: Brain backend controlled tools, memory scopes, warehouse/commercial KPIs, dashboard, logistics driver and live GPS only after equipment evidence.
G5: workflow templates and Telegram idempotency/privacy, approved business WhatsApp/audio and marketplace pilots.
G6: migration mapping, workplace enforcement, VPN, VLAN, offsite backup, legal policy, restore and peripheral lab.
G7: positive/negative/concurrent/fault/UAT cases with evidence, p95 SLO, security checks, AI quality separately; cannot use demo test as production.
G8: signed scope and gates, audit, runbook/rollback, restore proof, controlled rollout/monitoring. All new flags disabled until evidence.

**Легенда:** Core — Java/Spring модульный монолит; IAM — identity/access management; AuthN — подтверждение личности; AuthZ — разрешение конкретного действия и объекта; RBAC — роли/permissions; row/field scope — ограничение записей/полей; MFA — дополнительный фактор; outbox/inbox — транзакционные таблицы надёжной доставки/дедупликации; CAS — сравнение версии и атомарное изменение; FSM — конечный автомат; watermark — подтверждённая граница обработанных событий; SKU — уникальная товарная позиция источника; OEM/OE — производственный номер/кросс; UOM — единица измерения; PWA — ограниченное web-приложение; NVR — видеорегистратор; DLP — предотвращение неразрешённой выгрузки; SLA/SLO — целевой срок/уровень сервиса; RPO/RTO — допустимая потеря данных/время восстановления; UAT — приёмочные тесты пользователей; JIT capability — feature flag с условиями активации, не непроработанный future TODO.


# AUTERRA v4.3 — Formal Business Logic & Implementation Specifications


## 65. Formal specification and precedence

v4.3 §65+ overrides conflicting v4.2 wording; §§57–64 otherwise remain in effect. All algorithms are requirements, not production execution. Unset mandatory policy ⇒ fail closed for related binding command; read-only/manual operation only where explicitly approved. Oracle tests are not integration evidence. The project preserves 136 scenario IDs, 210 task IDs, 198 API operations, 49 state machines and 31 workflow specifications. G1 is PARTIAL_NOT_ACCEPTED.


## 66. Algorithm catalog


### A01 — Identity, grant и единое решение AuthN/AuthZ

Owner: access; gate: G2.

**Input:** issuer/sub, session, device_id, action, resource_id, field set, grant revision, purpose.  

**Output:** ALLOW с field mask и epoch либо DENY.

**Ordered procedure:** Проверить подпись, issuer/audience/expiry, PKCE для интерактивного входа; связать issuer/sub с активным employee, не с email. Проверить device compliance и сетевой контекст; VPN не является авторизацией. Найти grant по subject/action/resource scope/department/warehouse/field/purpose/validity; явный deny выше allow; отсутствие совпадения deny. Для delegated agent intersect(employee grant, agent capability, session, data class); для memory.read_all отдельный grant и audit. Step-up и независимое approval для privileged actions; в T1 повторно проверить epoch/version и полномочия. Grant update блокирует subject, меняет epoch и пишет outbox; отозвать сессии/VPN; нельзя выдать grant сверх делегируемого или самому себе подтверждать его.

**Transaction and invariants:** Однозначный порядок locks subject→grant→resource; fencing epoch проверяется сервером на каждой защищённой операции и доставке.

**Failure and negative/no-user paths:** Просроченный/неверный audience, неуправляемый device, stale epoch, чужой warehouse/field, self-approval: deny. Недоступен policy store — fail closed, не использовать старый allow.

**Acceptance:** Sales видит retail но не purchase; CEO с memory.read_all видит разрешённую историю по цели, staff не видит чужую; revoked токен не работает даже до JWT expiry.

**Trace:** SC01, SC02, SC03, SC04, SC05, SC100, SC106, SC129, SC131, SC37, SC78, SC79, SC80, SC81, SC87, SC91; primary API: ACCESS_ME, ACCESS_INVITE, ACCESS_GRANT, ACCESS_REVOKE, ACCESS_SESSIONS, ACCESS_OFFBOARD, POLICY_LIST, POLICY_DRAFT, POLICY_VALIDATE, POLICY_PUBLISH, APPROVAL_DECIDE, EMPLOYEE_PROFILE, EMPLOYEE_UPDATE, CALENDAR_UPDATE, APPROVAL_LIST.


### A02 — Транзакционный command kernel, idempotency и outbox

Owner: core; gate: G2.

**Input:** tenant, actor, action, idempotency_key, payload, expected_version, correlation_id.  

**Output:** result/ref или typed error; durable event.

**Ordered procedure:** Canonical hash включает action, resource и business payload; unique (tenant,actor,action,key). В T1 начать READ COMMITTED, claim key; при существующей записи сравнить hash: совпадение вернуть прежний результат/202, несовпадение 409. Проверить auth/expected_version; lock нужные строки в stable sorted order (тип, UUID); проверить invariant; изменить агрегат/version, вставить audit и outbox в той же БД/транзакции; commit до сетевого вызова. Worker короткой транзакцией claim eligible rows SKIP LOCKED, увеличить lease_epoch; commit; external call вне транзакции. T2 CAS по lease_epoch: ACKED/RETRY/DLQ или UNKNOWN external_operation. Consumer inbox unique (consumer,event_id) + side effect в одной локальной транзакции; per aggregate sequence gap defer.

**Transaction and invariants:** Не держать lock во время I/O; bounded connection pools; lock_timeout, retry 40P01/40001 с jitter и тем же key, rollback полностью; после ambiguous remote call только reconciliation. Separate DB roles, никакой distributed XA; outbox per owner DB и saga via commands.

**Failure and negative/no-user paths:** Crash до commit: нет события; после commit до publish: replay; lost ACK: dedup. Lease expiry не даёт права старому worker подтвердить результат; native external fence возможен только с proved adapter. Poison→DLQ, restricted redrive.

**Acceptance:** Два покупателя одной единицы: не более одного native confirmation; одинаковый key/разный hash: 409; stale lease ACK: 0 rows; verify PG real and native 1C separately.

**Trace:** SC128, SC132, SC15, SC21, SC37, SC47, SC57, SC73, SC77, SC84, SC88, SC90, SC91, SC92, SC93, SC94; primary API: CASE_RESOLVE, EVENT_DELIVERY, EVENT_STREAM.


### A03 — 1С native adapter, bootstrap, delta и сверка

Owner: erp; gate: G2.

**Input:** external_operation UUID, expected native ref/revision, source cursor, source contract.  

**Output:** confirmed native ref, projection watermark, discrepancy.

**Ordered procedure:** Получить approved metadata/config; read snapshot с watermark; map source GUID/SKU, validate decimal/UOM, stage per batch; apply only newer revision, tombstone only verified, persist cursor после commit. Delta webhook authenticated + inbox; если gap — repair from source, не перескакивать cursor. Для writes authorize Core command, persist external_operation, отправить UUID и command в native transaction, где native регистрация UUID+reservation/posting атомарна; response→verify native ref, status and quantities, project result. Timeout after send→UNKNOWN; read by UUID, native document/register verification; only retry definitive nonexecution/idempotent native contract.

**Transaction and invariants:** Отдельные DB; source 1С единственная authority для price/stock/reserve/accounting; no direct SQL writes. Per source/aggregate ordering, reconcile schedules even no user.

**Failure and negative/no-user paths:** Offline source: last-known catalog timestamp; disable binding checkout/reserve, allow manual draft; conflicting revisions quarantine; unknown cannot be made confirmed by AI.

**Acceptance:** Сбой после native commit — exactly one doc после recovery; duplicate delta no stock increase; missing watermark triggers rescan.

**Trace:** SC06, SC07, SC112, SC128, SC15, SC16, SC17, SC21, SC24, SC27, SC29, SC30, SC65, SC66, SC73, SC74, SC88; primary API: OP_STATUS, OP_RECONCILE, ERP_DELTA.


### A04 — SKU identity и шесть ценовых типов

Owner: catalog/Sales; gate: G2.

**Input:** native sku/version, customer, channel, qty/UOM, quote date, approved price policy, eligibility.  

**Output:** versioned quote lines + authority references, or reason.

**Ordered procedure:** Resolve SKU using native GUID, normalized aliases as candidate sets; never merge merely same OEM. Filter eligible effective rules by currency, channel, customer, qty, dates, VAT; purchase price only finance/procurement and never selling candidate. Resolve by signed precedence table; baseline proposed contract price → compatible promo → channel or segment (marketplace/wholesale/retail); marketplace only if authorized for channel; no implicit stacking; conflicts or ties without signed rule deny. Compute decimals at source UOM, use signed source rounding/tax policy and compare native totals; store quote hash, revisions, reasons, expiry, display separately; approval when discount exceeds limit; accepted offer immutable, changes new revision.

**Transaction and invariants:** Quote update CAS; policy activation versioned, order confirms current native price and accepted quote; no implicit repricing.

**Failure and negative/no-user paths:** Missing native price, ambiguous alias, unsupported tax/currency, stale rate or missing precedence → NO_BINDING_QUOTE; document discrepancy reconcile not automatically correct.

**Acceptance:** 10×3810.36=38103.60 vs native 38103.55 retain both and discrepancy; same OEM distinct brand; purchase price never in public DTO.

**Trace:** SC08, SC103, SC11, SC111, SC112, SC114, SC12, SC129, SC14, SC15, SC18, SC33, SC68; primary API: PRODUCT_LIST, AVAILABILITY_READ, QUOTE_CREATE, QUOTE_REPRICE, QUOTE_ACCEPT, CATALOG_PART_SEARCH, PART_ALIAS_LINK.


### A05 — Order, multi-channel reservation, TTL, expiry and cancel

Owner: sales/inventory; gate: G2.

**Input:** accepted quote/version, all lines, channel, verified payments, reserve policy, native UUID.  

**Output:** order commercial + reservation/payment/fulfillment/accounting axes.

**Ordered procedure:** Validate customer/channel/quote and native price. Persist order ACCEPTED and reserve PENDING + operation; lock order then sorted SKU only for local coordination; native transaction reserves all or allowed partial by policy; confirm exact quantities, never infer from projection. Compute expires_at only for confirmed hold using channel/settlement policy (baseline web unpaid 30 min; B2B authorized operator chooses under policy). On expiry lock order, re-read payment axis and provider/native operation: if confirmed/partial/UNKNOWN payment or extension pending, reconcile/hold according signed policy; otherwise RELEASE_PENDING and issue native release same correlation. EXPIRED only on verified release; if verified payment arrives after release start, freeze and reconcile; if already released, reserve again only with consent/availability or refund decision. Cancel uses same release saga; completed order uses return process; preorder WAIT_SUPPLY no reservation until native confirms.

**Transaction and invariants:** Serialize order mutation by CAS, native reserve across all channels; no distributed lock over network. Unique per order line hold command; extension new revision + native proof; expiry job lease fenced.

**Failure and negative/no-user paths:** Native partial only if approved order policy, show outstanding; reject no stock; unknown is not released; payment callback must not resurrect cancelled order; timeout/manual review.

**Acceptance:** Two buyers last item, payment vs expiry in both interleavings, late callback after release, partial payment before expiry, native partial/refused extension, crash after commit.

**Trace:** SC128, SC13, SC14, SC15, SC16, SC17, SC18, SC21, SC22, SC23, SC24, SC25, SC27, SC55, SC66, SC77, SC84, SC91; primary API: ORDER_CREATE, ORDER_READ, RESERVE_EXTEND, ORDER_CANCEL, PREORDER_CREATE.


### A06 — Payment allocation, refund, reconciliation and credit

Owner: payments/finance; gate: G3.

**Input:** provider event, payment ref, amount/currency, verified order, entitlement, provider revision.  

**Output:** payment axis, immutable allocations, reconcile case.

**Ordered procedure:** Authenticate provider signature and fetch authoritative status when needed; dedup source event and provider payment identity; reject mismatched order/currency/amount. Received_verified=Σ confirmed captures−Σ confirmed reversals; allocate against open obligations in approved order, partial if outstanding>0; overpayment unallocated credit/review, not fictitious revenue. COD/pay-on-invoice uses approved terms/credit hold; require native posting confirmation separately. Refund request references original allocation/return, validates cumulative available refund incl pending holds; reserve refund entitlement in T1, independent approve, call provider outside lock; confirm refund and native reversal independently; reconcile discrepancy, never delete ledger.

**Transaction and invariants:** Lock order/payment refs in fixed order, unique provider transaction and refund idempotency; amounts decimal; pending refund hold prevents concurrent overrefund.

**Failure and negative/no-user paths:** Unknown provider, mismatched currency, screenshot, chargeback, stale callbacks→no verified status; unmatched deposit/manual reconciliation; provider retries no duplicate charge.

**Acceptance:** 100 due, 30+50 confirmed -> 80 allocated, 20 outstanding; refund 40+70 competing cannot exceed captured 80; late refund event doesn't un-post native entry.

**Trace:** SC112, SC113, SC122, SC123, SC13, SC14, SC19, SC20, SC21, SC24, SC25, SC26, SC30, SC41, SC66, SC76; primary API: CREDIT_PREVIEW, PAYMENT_INITIATE, PAYMENT_CALLBACK, PAYMENT_STATUS, FIN_ALLOCATE, REFUND_REQUEST.


### A07 — CRM, lead, B2B handover, support and escalation

Owner: crm/support; gate: G2.

**Input:** contact provenance, verified identifiers, consent, assignment, SLA calendar.  

**Output:** contact/lead/ticket, handover or merge proposal.

**Ordered procedure:** Normalize email/phone, match only strong verified external ID; ambiguous candidate queue, no auto merge. Create lead NEW→QUALIFIED→QUOTED→WON/LOST by evidence, link quote/order not inferred chat. Assign owner by approved queue/skill/scope; handover snapshot open tasks/orders/debt/next action and receiver ACK; change ownership atomically, preserve historical actor. Ticket OPEN→ASSIGNED→WAITING/RESOLVED→CLOSED; compute SLA in approved business calendar, pause only allowed reason, reopen with reason; no AI promise against policy.

**Transaction and invariants:** Unique source+contact ID; optimistic merge with locked active refs; merge redirect and alias log, never destructive hard delete.

**Failure and negative/no-user paths:** Conflicting consent, duplicate ID, overdue/no assignee, out-of-scope data: review; no autonomous WhatsApp outreach.

**Acceptance:** Same name distinct phone stays separate; receiver cannot read unauthorized fields; duplicate ingested message one ticket.

**Trace:** SC09, SC10, SC115, SC116, SC117, SC118, SC31, SC41, SC54, SC67; primary API: CONTACT_LIST, CONTACT_CREATE, CONTACT_MERGE, LEAD_CREATE, LEAD_TRANSITION, TICKET_CREATE, TICKET_TRANSITION, CONTACT_UPDATE, CONTACT_TIMELINE, LEAD_LIST, TICKET_LIST, WHOLESALER_CARD, CUSTOMER_HANDOVER, PROSPECT_STAGE.


### A08 — Warehouse pick, four rows, counts, movement, returns

Owner: warehouse/fulfillment; gate: G2.

**Input:** native reservation, bin/row, scan SKU, UOM, count session, reviewer.  

**Output:** fulfillment, row acceptance, native transfer/return.

**Ordered procedure:** Pick only confirmed allocated qty; verify SKU/condition, scan unique, pack validate actual qty; dispatch only according order payment/credit/policy; partial fulfillment explicit. Row audit 4 independent rows; each 10 FAST +10 ILLIQUID distinct eligible SKUs, evidence/hash and reviewer ≠ submitter; do not manufacture items if insufficient. Counts snapshot native watermark; immutable observations; calculate expected physical = native baseline + verified movements between baseline/count; discrepant recount independent; authorized accountant submits native adjustment and reconciles, not overwrite projection. Transfer native source→destination; return inspect and classify saleable/quarantine, native return then payment refund separately.

**Transaction and invariants:** Lock order then sorted allocations/bins logically; native stock and moves authoritative; scanner dedup; no negative qty, no self approval.

**Failure and negative/no-user paths:** Damaged or mismatch quarantine; lost scan/recount conflict review; unknown native transfer freeze affected command, not invent balance.

**Acceptance:** Four acts 80 distinct row-item slots (per row unique); 10 observed vs 12 expected→recount; dispatch before confirmation denied.

**Trace:** SC107, SC108, SC109, SC125, SC136, SC22, SC23, SC24, SC25, SC27, SC58; primary API: PICK_LIST, PICK_CONFIRM, PACK_CONFIRM, DISPATCH, DELIVERY_PROOF, RETURN_REQUEST, RETURN_INSPECT, RETURN_POST, TRANSFER_CREATE, COUNT_RECORD, ROW_ACT_CREATE, ROW_ACT_SUBMIT, ROW_ACT_REVIEW, ROW_ACT_REOPEN, LOCATION_WRITE, COUNT_SESSION_OPEN, COUNT_SESSION_OBSERVE, COUNT_SESSION_REVIEW, COUNT_HANDOVER.


### A09 — Demand, supplier offers, purchase orders and illiquid campaign

Owner: procurement; gate: G2.

**Input:** sales history window, verified stock/reserves/inbound, policy, supplier price data.  

**Output:** ranked demand batch / approved purchase / campaign.

**Ordered procedure:** Normalize exact SKU/pack/UOM, compare only verified like-for-like price, choose landed unit cost=(net pack+eligible freight+tax per policy)/base qty with approved FX; record missing costs. Demand=max(0,target_stock−available−confirmed inbound); rank eligible by signed sales window and metric, deterministic tie SKU ID; 10 fast movers as review batch, wipers separately classified if policy; monthly illiquid 4 teams by approved zero/slow movement threshold and age, assign sale plan, discount requires approval. PO DRAFT→SUBMITTED→APPROVED→ORDERED; supplier order via approved adapter; receipts partial and reject damage, close only after matched qty/cancellation; native posting evidence.

**Transaction and invariants:** Source watermark and policy revision; optimistic batch; no duplicate PO per approved demand; native receipt authority.

**Failure and negative/no-user paths:** No verified FX/pack/availability→NONCOMPARABLE; stock stale/negative data block recommendation; insufficient eligible list flagged; AI cannot order without command authorization.

**Acceptance:** Compare pack 10 and unit 1 only after normalization; qty 8 received of 10 remains PARTIAL; no cashflow hardblock absent signed credit policy.

**Trace:** SC114, SC120, SC121, SC17, SC28, SC29; primary API: PURCHASE_REQUEST, PURCHASE_APPROVE, PURCHASE_RECEIPT, CAMPAIGN_CREATE, CAMPAIGN_REPORT, SUPPLIER_LIST, SUPPLIER_WRITE, SUPPLIER_OFFER, PRICE_COMPARE, PRICE_COMPARE_REVIEW, DEMAND_BATCH, DEMAND_REVIEW, ILLIQUID_ASSIGN, ILLIQUID_REPORT.


### A10 — Financial planning, debt and monthly reconciliation

Owner: finance; gate: G2.

**Input:** native postings, due dates, actual balances, forecast rules, calendar.  

**Output:** ledger projection, cash plan, debt reminder drafts.

**Ordered procedure:** Use native posted exact decimals, classify receivable/payable, obligation outstanding = posted obligation−verified allocations−approved reversals (separate liabilities for overpay). 13 weekly buckets per signed local calendar: opening cash+confirmed inflows−confirmed outflows; forecast separate, probability not book entry; next opening=prior close. Monthly 12-month reconciliation: opening + movements = closing per account/currency; compare provider settlements to native docs, fees/refunds separate; difference case. Debt reminder draft only verified outstanding and due date, version/hash; before dispatch re-read obligation, contact permission/approval, invalidate stale draft.

**Transaction and invariants:** Native immutable postings; approval cannot edit ledger; versioned forecasts/FX and reconciliation runs; no cross-currency addition without FX.

**Failure and negative/no-user paths:** Missing opening, incomplete history, mismatched totals→unreconciled not zero; unknown payments excluded from actual; overdue message blocked without verified scope.

**Acceptance:** Weeks opening 100, in 20, out 35→85; forecast 10 not actual; after debt fully paid old draft invalidated.

**Trace:** SC112, SC113, SC114, SC119, SC122, SC123, SC13, SC21, SC26, SC30, SC67; primary API: FIN_REPORT, SOURCE_DOC_REVIEW, DEBT_DRAFT, CASH_PLAN_CREATE, CASH_PLAN_REVIEW.


### A11 — Medusa storefront + controlled public checkout

Owner: store; gate: G3.

**Input:** cart/session, catalog projection, quote, identity, native reserve receipt.  

**Output:** public DTO, checkout ref, order/customer projection.

**Ordered procedure:** Import approved SKU/media/prices as public projection with watermark; Medusa product/cart/customer modules manage storefront/cart; on checkout bridge send Core command with cart version and accepted quote; require native hold confirmation before binding sale/authorized payment flow. Core owns order/reserve/payment state; Medusa order/fill projections updated only from authoritative events and dedup; gate public native complete_cart and all bypass routes; verify internal supported module API compatibility (native complete cart reserve semantics excluded).

**Transaction and invariants:** Separate Medusa DB; no cross-db writes, no duplicate stock authority. Versioned cart checkout ID, concurrent cart mutation invalidates offer.

**Failure and negative/no-user paths:** ERP unavailable: browsing timestamp, draft only; projection stale, price changed→new quote; invalid public fields denied; projection lag no duplicate native order.

**Acceptance:** Native route bypass returns deny; duplicate checkout returns same Core order; after Medusa failure reconciler projects existing order.

**Trace:** SC08, SC110, SC111, SC14, SC15, SC16, SC17, SC18, SC19, SC20, SC24, SC25, SC26, SC33, SC41, SC55, SC68, SC74; primary API: CONTENT_DRAFT, CONTENT_PUBLISH, STORE_CHECKOUT, STORE_TRACK, STORE_PUBLIC_SEARCH, PRODUCT_MEDIA_STAGE, PRODUCT_MEDIA_REVIEW.


### A12 — Kaspi/Ozon/WB and acquiring capability onboarding

Owner: marketplace; gate: G3.

**Input:** channel capability, signed provider credentials/events, external order ID, mapping.  

**Output:** verified channel status, order/settlement links.

**Ordered procedure:** Separate redirect, QR, acquiring, marketplace sale, payout capabilities; no assumption redirect equals paid. For each capability verify provider authorization/contracts, sandbox, credentials, mapping, signatures; activate only capability after evidence. Import order unique channel+external ID; map SKU and status revision; route reservation to native Core flow; verify payment/fulfillment and cancellations independently; settle payout gross minus fees/refunds against native posting; report unmatched items.

**Transaction and invariants:** Per channel inbox and watermark; credentials least privilege; retries idempotent and no universal webhook assumptions.

**Failure and negative/no-user paths:** Missing API or permission → manual approved import/redirect (not automated); unknown payout or unsupported cancellation review; no scraping/private credential collection.

**Acceptance:** Duplicate external order one Core order; payout missing fee discrepancy; unsupported provider remains disabled.

**Trace:** SC123, SC20, SC55, SC66, SC76; primary API: MARKETPLACE_SYNC, MARKETPLACE_CASES, SETTLEMENT_IMPORT.


### A13 — Backend-driven AI run, agents and approvals

Owner: brain_control; gate: G4.

**Input:** principal/delegation, mode, requested action, approved tool schemas, model context.  

**Output:** validated proposal, authorized command or refusal.

**Ordered procedure:** Core receives request, authenticates, resolves mode OBSERVE/APPROVAL/AUTO from approved policy, queues with quotas; build context only authorized fields and proven sources, classify data, choose local runtime; treat retrieved content as untrusted. Model returns typed proposal only; backend validates schema/action allowlist, exact resource scope, policy/epoch and evidence; if high-risk or mode approval create immutable intent hash + approval; auto only expressly allowlisted low-risk command; observe no side-effect. Revalidate actor, versions, scope and intent at execution; Core command kernel dispatches; verified external result before reporting done; cancel stops new commands, reconcile in-flight.

**Transaction and invariants:** AI never DB/service credential, no direct execution; per run token/time/tool budget, bounded executor, scheduler leases, backend audit; approval one-time consumption.

**Failure and negative/no-user paths:** Prompt injection, hallucination, invalid schema, expired grants, tool timeout→refuse/review; local down use cloud only policy allowlist, otherwise manual deterministic workflows.

**Acceptance:** Model says 'delete all' rejected; approval after price revision stale; auto can draft permitted task but not approve payments; 800 tok/s is R&D target not SLA.

**Trace:** SC118, SC119, SC131, SC34, SC35, SC36, SC37, SC44, SC45, SC46, SC47, SC48, SC49, SC50, SC63, SC64, SC67, SC68, SC84, SC93, SC94, SC99; primary API: AI_RUN_START, AI_RUN_STATUS, AI_TOOL, AI_CANCEL, AI_MODE, STORE_PUBLIC_AI.


### A14 — Corporate memory, ingestion, retrieval and knowledge

Owner: brain_memory/documents; gate: G4.

**Input:** work session/event, document hash, owner, classification, retention policy.  

**Output:** scoped memory/document/version, verified knowledge.

**Ordered procedure:** Capture corporate context with authenticated employee/device and event id; separate memory DB from control and ERP; personal context excluded, capture notice/approved purpose; quarantine attachments, malware scan, sandbox parser limits; preserve source hashes and provenance. Index authorized chunks with ACL/version; retrieval filter in DB before ranking, recheck source and field grants before response; extract fact candidates with evidence/time/confidence, conflicting facts NEEDS_REVIEW; publish only verified rule; update/revoke supersedes and removes index/cache. Retention jobs policy by category, legal hold overrides deletion, backup expiry/reapply tombstones; privileged reading purpose plus audit.

**Transaction and invariants:** No cross-employee direct agent sharing; inbox dedup; deletion/revoke epoch invalidates cached retrieval; encryption in transit/at rest, keys separated.

**Failure and negative/no-user paths:** Missing policy or audit sink→restricted access denied; corrupt doc quarantine; prompt injection is data; cloud restricted deny absent approved lawful boundary.

**Acceptance:** Same document replay one version; revoked source not retrieved; CEO grant does not imply all personal chat; unsupported private WhatsApp not captured.

**Trace:** SC05, SC125, SC126, SC131, SC135, SC42, SC44, SC45, SC46, SC49, SC50, SC53, SC89, SC93; primary API: DOCUMENT_UPLOAD, DOCUMENT_SEARCH, DOCUMENT_REVOKE, SESSION_SYNC, MEMORY_VIEW, KNOWLEDGE_REVIEW, DOCUMENT_STATUS.


### A15 — Task planning, workload and corrective action

Owner: tasks/analytics; gate: G4.

**Input:** eligible staff, capacity/calendar, pending tasks and efforts, deadline, policy weights.  

**Output:** ranked candidate/task proposal, SLA/issue state.

**Ordered procedure:** Filter active role/scope/skill and shift, exclude absent/blocked. Compute available minutes=max(0,shift−leave−approved commitments); projected load=(assigned remaining+new effort)/max(available,1); score=wL*load+wD*deadline risk+wS*skill gap+wH*handover cost, all normalized/revisioned, lower first; stable tie (score, least recent assignment, id), no staff if no capacity threshold. New tasks unique source/rule/time window; mode observe/approval/auto as A13, explicit acceptance rules; submit evidence, independent reviewer verifies, reopen with reason, escalation on due by calendar. Issue record corrective action linked, not personnel sanction; between-dept assistance request limited fields.

**Transaction and invariants:** Lock worker capacity version and task assignment; retry ranking if stale; calendar changes trigger recompute; no recursive auto task creation without rate cap.

**Failure and negative/no-user paths:** Missing effort/capacity/policy→manual queue; unavailable all→CEO escalation; self-review denied; repeated reminder dedup.

**Acceptance:** With equal weights/timing, worker A 60/120 vs B 100/120 with same extra effort choose A; deadline not altered silently; old evidence cannot verify reopened revision.

**Trace:** SC117, SC118, SC119, SC126, SC32, SC34, SC35, SC36, SC48, SC67; primary API: TASK_CREATE, TASK_TRANSITION, TASK_REASSIGN, TASK_LIST, TASK_PROPOSE_ASSIGN, HELP_REQUEST, ISSUE_CREATE, ISSUE_TRANSITION.


### A16 — Dashboard, typed KPI DSL and user customization

Owner: analytics/dashboard; gate: G4.

**Input:** principal, widget config, metric DSL, dataset schema, time range, policy.  

**Output:** filtered aggregate, validated metric revision, saved layout.

**Ordered procedure:** Parse allowlisted AST grammar Metric=Aggregate(field, filter, group, window); expression arithmetic +−×÷ only compatible typed measures; predicates field op typed literal AND/OR/NOT with bounded depth, group cardinality, interval. Resolve registered datasets/views and per-row/field scope, no arbitrary SQL/JS; bind typed params, compile safe query with quotas/time range; division by zero NULL+reason, no misleading zero; label currency, timezone, definition+watermark. Dashboard save layout per user CAS; validate widget references and grants; Clefio proposes same config command; metric DRAFT→VALIDATED→APPROVED→ACTIVE, appeal PENDING with proof; correction new revision, preserve original result.

**Transaction and invariants:** Read-only projection DB account; row/field checks on drilldown; metric cache key scope+epoch+revision+watermark; layout does not grant data access.

**Failure and negative/no-user paths:** Unknown field/function, join/exfiltration, stale rights, mixed currencies, overly broad map view→deny; stale result labeled.

**Acceptance:** Revenue/qty when qty=0 returns NULL; staff drag widget won't gain CEO sales scope; same formula from UI and AI identical canonical hash.

**Trace:** SC106, SC119, SC38, SC39, SC40, SC67, SC92; primary API: METRIC_DRAFT, METRIC_PREVIEW, METRIC_PUBLISH, METRIC_QUERY, LAYOUT_UPDATE, LAYOUT_READ, METRIC_LIST, KPI_APPEAL, KPI_APPEAL_REVIEW.


### A17 — n8n authoring compiler and runtime

Owner: workflows; gate: G5.

**Input:** visual graph / AI proposal / proactive suggestion, typed node catalog and schemas.  

**Output:** canonical workflow version, dry-run evidence, runtime execution.

**Ordered procedure:** All three authoring inputs normalize to typed graph with stable IDs, triggers, predicates and commands; validate nodes/ports/type compatibility, deny cycles unless explicit bounded loop, limits, forbidden raw SQL/Code/HTTP outside allowlist; ensure approval before high risk, ACL and data flow; canonical sorted graph hash; dry-run fixtures incl failures; approver signs exact hash; deploy isolated n8n with scoped service identity. Runtime dedup trigger, persist workflow run and node checkpoint, call Core for every effect with deterministic node/run key; suspend on WAIT_APPROVAL/WAIT_OPERATION, resume only from evidence; pause version prevents new run, cancel stops future nodes and reconciles in-flight.

**Transaction and invariants:** n8n not authority; no DB table access to Core, separate DB, leases and outbox; no arbitrary credential editing by staff.

**Failure and negative/no-user paths:** Malformed graph, forbidden node, stale approval, n8n down→pause/error; retry same key, unknown operation never rerun blindly.

**Acceptance:** Visual/AI/proactive same graph hash; duplicate trigger one run; approval changed after graph edit invalid; license and runtime pin pending.

**Trace:** SC37, SC48, SC56, SC57, SC75, SC85, SC88, SC91, SC92, SC93, SC94; primary API: WORKFLOW_DRAFT, WORKFLOW_VALIDATE, WORKFLOW_DRYRUN, WORKFLOW_PUBLISH, WORKFLOW_PAUSE, WORKFLOW_REPLAY, WORKFLOW_STEP, WORKFLOW_LIST, WORKFLOW_RUN_STATUS.


### A18 — Telegram, notifications and work conversations

Owner: communications; gate: G5.

**Input:** outbox event, recipient binding, class, template, delivery id.  

**Output:** channel status + audit; ingested message.

**Ordered procedure:** Bind Telegram user by authenticated one-time challenge (expire/consume), allow approved chat IDs, check current role on each command. Render public/group minimal redacted result; sensitive detail via authorized link/private session. Dedup event+recipient+template revision; send outside DB with delivery lease; provider confirmed success SENT, ambiguous UNKNOWN reconcile/manual no blind duplicate if unsupported. Incoming voice/docs quarantine, transcribe approved work input with source/time; verify transcript before CRM facts. WhatsApp weekly only work account/export or explicit authorized selected business chats, no unattended personal account scraping; telephony stays pilot until lawful capture/consent and technical integration.

**Transaction and invariants:** Outbox/inbox, bounded provider rate, token secret; bot cannot grant roles/direct SQL.

**Failure and negative/no-user paths:** Unbound chat, group PII, forged webhook denied; bot unavailable durable backlog; transcript uncertain marked review; personal SIM call unavailable→no claim.

**Acceptance:** Telegram group receives task ID/status only, detail link rechecks session; duplicate webhook one event; voice not automatic verified order.

**Trace:** SC113, SC135, SC31, SC51, SC52, SC53, SC54, SC59, SC67; primary API: CHANNEL_BIND, CHANNEL_INTAKE, CHANNEL_UNLINK, DEBT_DRAFT_DECIDE, DEBT_DRAFT_DISPATCH, AUDIO_REVIEW_STAGE, AUDIO_REVIEW_DECIDE.


### A19 — GPS, routes, delivery proof and AI location

Owner: logistics/GIS; gate: G4.

**Input:** approved tracker binding, native seq/boot, event time, ingest time, coords, accuracy.  

**Output:** telemetry record/current location, trip/stop/alert.

**Ordered procedure:** Unknown model capability DISABLED until physical proof (SIM/APN/protocol, credentials, model identity); choose Traccar adapter candidate and map provider independently. Authenticate device binding and normalize coordinates, UTC, accuracy; reject invalid coords/future skew per policy, dedup device+boot+seq or canonical payload hash; persist late/offline replay as history, current position only if newer valid event and freshness threshold; classify stale by age, never show fabricated live. Planner validates addresses/geocode confidence, scoped driver sees own trip; order status separate stop status; geofence+dwell+accuracy only ARRIVAL_CANDIDATE, proof via authenticated driver/customer policy; exception and manual proof workflow; AI gets scoped location/status via Core.

**Transaction and invariants:** One binding active per tracker/vehicle time interval; CAS latest point by event order; alert dedup episode, no direct public GPS map; throttle ingress and separate storage.

**Failure and negative/no-user paths:** Unknown GPS, offline, map API down, geocoder ambiguity, out-of-order, spoof concern→stale/exception/review; manual dispatch allowed, no auto-delivered.

**Acceptance:** Late replay preserved but doesn't overwrite newer; geofence alone never delivered; old tracker after rebind cannot update new vehicle.

**Trace:** SC104, SC130, SC136, SC23, SC58, SC66, SC95, SC96, SC97, SC98, SC99; primary API: FLEET_VEHICLES, FLEET_BIND, FLEET_POSITION_INGEST, FLEET_HISTORY, FLEET_LIVE, DELIVERY_TRIP_CREATE, DELIVERY_ADDRESS_VALIDATE, DELIVERY_TRIP_TRANSITION, DELIVERY_STATUS_READ, DELIVERY_ROUTE_READ, DRIVER_TRIP_READ, DRIVER_TRIP_PROOF.


### A20 — Managed endpoints, VPN, Wi-Fi, blocker, download and DLP

Owner: workplace/network; gate: G6.

**Input:** device certificate, user credentials/MFA, posture, policy revision, file request and classification.  

**Output:** network admission, policy status, approved release/export.

**Ordered procedure:** Inventory hardware, separate guest/corp/server/IoT/mgmt VLAN with deny-by-default rules; VPN via private OpenVPN candidate username/password + MFA/cert, route only authorized platform, no trust from LAN/VPN. Enrollment one-use challenge, managed device cert, install endpoint policy, verify posture before COMPLIANT; signed policy DRAFT→pilot→approve→activate, rollback last safe revision. DNS/content + adblock controlled resolver and managed browser/OS egress, block unauthorized downloads and bypass per approved acceptable-use; file request approve scoped digest/size/user/device/expiry, quarantine+scan, one-time scoped release; allow necessary OS updates separately. Part-number search per authorized SKU fields, shared user/device/agent quotas, no bulk export unless approved; export audit and watermark. Revoke device→deny session/cert/VPN, purge corporate cache where supported; no personal device surveillance.

**Transaction and invariants:** Epoch checked on every request, one-time leases/download token, separate service identities; device compliance TTL; limited exception with expiration.

**Failure and negative/no-user paths:** DNS bypass, unmanaged client, malware, excessive search, lost device→deny/quarantine/incident; no guarantee against screenshots/manual copying or all insider channels.

**Acceptance:** Guest cannot reach DB; revoked device JWT rejected; normal part lookup allowed, bulk enumeration blocked by cross-channel quota; signed policy rollback tested.

**Trace:** SC01, SC02, SC03, SC100, SC101, SC102, SC103, SC104, SC105, SC127, SC129, SC42, SC58, SC60, SC61, SC78, SC79, SC80, SC81, SC82, SC83, SC87, SC95; primary API: DEVICE_LIST, DEVICE_ENROLL, DEVICE_PROOF, DEVICE_APPROVE, DEVICE_POSTURE, DEVICE_RENEW, DEVICE_REVOKE, DEVICE_POLICY_ACK, EXPORT_REQUEST, EXPORT_APPROVE, EXPORT_STATUS, EXPORT_TOKEN, EXPORT_DOWNLOAD, EXPORT_REVOKE, VPN_STATUS, VPN_REVOKE, WEB_EXCEPTION, WEB_EXCEPTION_DECIDE, FILE_INTAKE_REQUEST, FILE_INTAKE_TRANSITION, CATALOG_BULK_EXPORT_REQUEST.


### A21 — Migration, quality, retention and domain cutover

Owner: migration/data; gate: G6.

**Input:** source snapshot+watermark, mapping rev, source file hash, target owner.  

**Output:** staged batch, reconciled report, approved cutover.

**Ordered procedure:** Quarantine source; record hash+schema, immutable staging, map explicit IDs and decimal/UOM; per row validate, duplicates same identity/version no-op, conflicting rows review; dry-run counts/totals by class/currency; approve exact manifest; chunk idempotent import, checkpoint after commit, compare native totals and deltas; protect employee/customer data and exclude unnecessary fields. Domain migration later only with shadow comparison, authority switch documented and rollback; no dual write. Retention approved category/legal hold, deletion tombstone/reindex and restore reapply.

**Transaction and invariants:** One writer per domain; per batch row unique source/version; no import direct cross-domain tables; archive compressed on HDD and encrypted offsite.

**Failure and negative/no-user paths:** Bad mapping, incomplete totals, partial crash→resume from checkpoint or compensating batch; no destructive reset, no fabricated SKU.

**Acceptance:** Restart partial batch no duplicate; 1С retained until qualified migration; restored deleted data re-suppressed before access.

**Trace:** SC06, SC07, SC106, SC108, SC111, SC112, SC124, SC128, SC131, SC42, SC43, SC44, SC65, SC73, SC88, SC89; primary API: IMPORT_STAGE, IMPORT_APPROVE, IMPORT_PREVIEW.


### A22 — HR, work calendar, attendance, regulations, CCTV/audio

Owner: hr/documents; gate: G4.

**Input:** authorized HR evidence, shift, leave request, offline event, regulation/evidence hash.  

**Output:** attendance review, signed regulation/version, limited evidence link.

**Ordered procedure:** Onboard/offboard via A01; calculate scheduled minus approved leave, attendance events bounded offline queue signed/device timestamp, sync idempotent and verify time/device before HR approval, conflicts to review. Regulations RU/KZ version pair, publish with independent approval and acknowledgement tied to hash. Contractor access limited purpose/time. CCTV evidence request limited order/time/authorized camera, approval then encrypted scoped link expiry; audio imported only lawful approved work recordings, transcript review and access restrictions. No AI decisions on employment, discipline or biometric identity.

**Transaction and invariants:** Immutable evidence/source hashes, separate restricted store, policy retention, approver ≠ submitter; access/audit per retrieval.

**Failure and negative/no-user paths:** Unknown schedule/false clock/replay→review; cameras/audio unsupported pilot disabled; no personal monitoring.

**Acceptance:** Offline attendance duplicate one record; expired video link denied; AI flags issue but can't sanction.

**Trace:** SC01, SC03, SC04, SC117, SC118, SC119, SC124, SC125, SC126, SC135, SC32, SC58; primary API: ATTENDANCE_SYNC, ATTENDANCE_REVIEW, VIDEO_EVIDENCE_REQUEST, VIDEO_EVIDENCE_REVIEW, SOP_DRAFT, SOP_PUBLISH, SOP_ACK.


### A23 — Health, backup, incidents, recovery and isolation

Owner: ops/security; gate: G6.

**Input:** dependency health, capacity, backup manifests, signed release/config.  

**Output:** mode, alert, restored verified state.

**Ordered procedure:** Continuously sample timeouts, queue, disk/GPU/RAM; per dependency circuit state; recompute capability status: ERP unavailable blocks binding writes; AI unavailable preserves Core; n8n/Telegram backlog; GPS stale; audit/auth unavailable deny restricted writes. Reserve resource pools for business transactions, AI admission queue capped, lower priority background pause; no unbounded concurrency. Backup each owner DB consistent snapshot/WAL, native 1С supported backup, media and config/keys separate; checksum/encrypt HDD and approved offsite, test restore on clean environment. UPS threshold orderly stop new writes, flush, shutdown. On incident revoke, contain VLAN/device/credentials, preserve evidence, recover and review; restore deny ingress until revocations/tombstones reapplied, reconcile external UNKNOWN and native ledger before enable.

**Transaction and invariants:** Backups not same-disk only; no cross-domain inconsistent restore assumption; record per DB watermark and reconcile; staged config and pinned artifacts.

**Failure and negative/no-user paths:** HDD loss, total PC loss, corrupt backup, compromised key, disk full, clock skew→incident; RTO 5–40 min target not proven, hardware replacement time separate.

**Acceptance:** AI GPU saturated but sale works; restore from offsite on new host; same unknown reserve not repeated; audit loss restricts critical actions.

**Trace:** SC04, SC105, SC106, SC127, SC132, SC133, SC134, SC60, SC61, SC62, SC63, SC64, SC71, SC72, SC73, SC74, SC75, SC77, SC79, SC80, SC81, SC82, SC83, SC84, SC85, SC86, SC87, SC88, SC89, SC90, SC92, SC93, SC94; primary API: INCIDENT_TRIAGE, AUDIT_QUERY, BACKUP_STATUS, HEALTH_STATUS.


### A24 — Release gates, regression and capability JIT activation

Owner: release/quality; gate: G7/G8.

**Input:** pinned artifacts/license/SBOM, test evidence, UAT, policy owner signoff.  

**Output:** release gate decision, capability toggle.

**Ordered procedure:** Validate G1 per component source/pin/license/build/runtime; enforce module boundaries, dependency and migrations dry-run in staging. Run G2–G6 applicable tests, then G7 negative/positive/no-user/mixed load, fault injection, security and payroll/privacy policy approval as needed; evidence includes fixture, actual/expected, logs, version/digest, executor/date. Sign per capability, maintain disabled default for unresolved dependency; deploy G8 maintenance→backup→schema compatibility→canary→health and business smoke→ACTIVE. Rollback compatible application, preserve committed transactions and forward migration/restore plan; irreversible operation never blindly reversed. For future JIT feature register owner, data, roles, contract, threat, tests, dependencies, license, gate and rollback before enable.

**Transaction and invariants:** Change window and deployment lease, versioned config; no schema breaking expand/contract without proof; no gate self-pass by AI.

**Failure and negative/no-user paths:** Any blocker/evidence absent→BLOCKED, can isolate optional scope with explicit owner approval; failed canary pause/rollback; 25 days target only with capacity.

**Acceptance:** All design vectors passing not equivalent runtime; G1 partial blocks live dependent features; release requires real native, security and recovery evidence.

**Trace:** SC106, SC127, SC128, SC129, SC130, SC131, SC132, SC133, SC134, SC69, SC70, SC71, SC72, SC73, SC74, SC75, SC84, SC85, SC86, SC90, SC92; primary API: CAPABILITY_GET, CAPABILITY_ACTIVATE, CAPABILITY_PAUSE, RELEASE_TRANSITION.


### A25 — Model serving, Clefio, priority and fallback

Owner: inference; gate: G4.

**Input:** model/runtime digest, request class, estimated KV/context, policy and queue.  

**Output:** queued response or explicit failure/fallback.

**Ordered procedure:** Qwen candidate 35B A3B exact artifact/quant/runtime pending verification; Core adapter exposes typed chat/tool output, bounded context and per principal/global queue, cap context by measured VRAM/RAM and reserved Core resources; prefill/decode batching only measured safe, cancel/timeout. Local inference preferred; unavailable→Clefio subscription only approved data classes, user choice and auditable corporate path, no restricted context leaking; manual business unaffected. PRC/mixed precision separate R&D verify quality against baseline on agreed tests, throughput aggregate and per stream measured with TTFT/p95, memory/thermal, mixed business load; promote only on signed evidence.

**Transaction and invariants:** Separate process/resource limits, no model direct DB access; bounded queue/admission avoids OOM and protects Core; no assumption 512k/1M context or 800 tok/s.

**Failure and negative/no-user paths:** GPU OOM→cancel/retry smaller authorized context or manual, no automatic data transfer; unknown model license/digest disabled.

**Acceptance:** 10–20 simultaneous users measured not promised; 800 aggregate and ~53/user at 15 streams target; 96% quality target not verified.

**Trace:** SC45, SC46, SC47, SC48, SC49, SC50, SC63, SC64, SC84, SC93, SC94; primary API: internal port / no public endpoint.


## 67. Implementation contracts
# AUTERRA — Implementation contracts v4.3
Normative before implementation; physical DDL, OpenAPI YAML, actual n8n template exports and PRC benchmarks intentionally deferred. This file specifies what must be implemented; no runtime claim.

## 1. Layers, trust and ownership
| Layer | Runtime & integration | Write authority / isolation |
|---|---|---|
| Staff Windows/macOS laptop | Clefio Desktop existing app, managed browser, endpoint agent/policy, VPN client | No DB/ERP admin credentials, local preferences only; authorized work context sync |
| Private network | OpenVPN candidate + cert/password + MFA, corporate/guest/IoT/server/management segments, DNS/ad/content policy | Only platform entry, cross-VLAN explicit allow rules |
| Public internet | Cloudflare Tunnel candidate → reverse proxy → public storefront routes | No private dashboard, IAM admin, n8n, GPS ingest or databases via public route |
| Core | Java/Spring modular monolith, domain ports; selected Operant code only after G1 build/licence/security | Access/settings, sales/CRM, finance, warehouse/procurement, logistics, task/approval modules; dependencies via interfaces/DTO/events |
| Commerce | Medusa service and Store UI; bridge owns checkout protocol | Medusa DB storefront only; Core/1C authoritative commercial instruction and stock |
| Brain | Core brain control + separate process for inference; scoped memory/embedding index | Model output proposals; Core validates and dispatches, no LLM authority |
| Automation | n8n isolated runtime DB; Telegram adapter; connectors per external capability | Workflow nodes invoke Core APIs with scoped machine ID |
| External | 1C native adapter, bank/Kaspi/Ozon/WB, GPS provider, approved cloud backup | 1C authoritative price/reserve/stock/accounting, provider authoritative payment and device facts |
| Data | PostgreSQL separate databases/roles as baseline; pgvector candidate; files HDD/SSD and offsite backup | No direct table reads or writes between owner domains; owner port/read projection only; migrations role separate from online roles |
| Observability | metrics, structured redacted logs, correlation audit and backup manifests | Private admin scope, no raw prompts/credentials/payment info in logs |

One business PC (Ubuntu, 16GB VRAM, 64GB RAM, 2TB SSD, 4TB HDD); no HA claim. Existing 1C host must be surveyed before relocating. Native 1C can remain separately hosted until migration approval. Service limits are measured at G1/G7; reserve CPU/RAM/IO for DB/Core, bounded AI and background queues. Do not install Kubernetes or extra brokers by default; PostgreSQL durable outbox preferred. No network-proxy-only authorization.

## 2. Logical data contracts for physical migration design (not DDL)
Each owner database uses non-reusable UUID, server UTC timestamptz, version monotonic bigint, source revision if supplied. Monetary/qty NUMERIC precision from signed source contract; no floating-point money. Sensitive refs/fields scoped; no cross-DB FK; verified domain ref and reconciliation. Every table below names essential keys/constraints, not complete column definitions; detailed entities inherited v4.2.

| Owner | Logical records and constraints |
|---|---|
| access | principal(unique issuer,sub), employee(identity ref,state,version), grant(subject, action, resource, scope, field_set, purpose, allow/deny, from/until, delegable, issuer, approval_ref, revision), principal_epoch(subject unique); active grant immutable revision; no cyclic delegation |
| settings | policy_revision(domain,key,version unique, payload hash, approvers, effective_at); at most one active policy per scoped key; activation atomic; independent signer for high risk |
| catalog | sku(source, native_guid, variation unique), alias(normalized,sku,kind), price(source_ref,version,price_type,currency,UOM,tax,validity,segment), media(digest,sku,version,review) |
| CRM | contact(source,external_id unique), normalized contact candidate index nonunique, consent(scope,channel,revision), lead/ticket version, assignment and handover event |
| sales | quote(id,version,policy_rev,source rev,hash), order(id,commercial state,quote ref), order_line(order,sku,UOM,qty), preorder, channel external unique ref; terms immutable after acceptance |
| inventory/warehouse | reservation(order,line,native_ref,qty,expires,state,version), movement(native op unique), bin(warehouse,code unique,parent), count_session(watermark), observation(session,scan_id unique), row_item(cycle,row,SKU unique); no local authority to increment stock |
| payments | provider_event(provider,event_id unique), payment(provider,payment_ref unique,amount,currency,status), payment_allocation/payment_ref+obligation+allocation_id, refund_entitlement(original ref, pending/confirmed amounts,version), credit_hold(customer,order,amount,currency,state); confirmed+pending refund<=refundable capture |
| finance | native_document(org,ref,revision unique), obligation and allocations with immutable journal links, period/bucket/currency, debt_draft(obligation,doc rev,template purpose unique), reconciliation_case |
| procurement | offer(supplier,source ref,SKU/pack,currency,tax timestamp), demand_batch(source watermark,policy rev), purchase(native order ref,version), receipt(native doc,line unique) |
| fulfillment/logistics | shipment(order,version), return(original line,qty,version), trip(vehicle,driver,version), stop(trip,sequence unique), address validation/proof hash; quantities returned <= fulfilled minus already approved returns |
| fleet | tracker_binding(device,vehicle,from,to,version), unique active binding per tracker and vehicle per approved equipment rule; point(device,boot,seq unique or fallback digest), latest(vehicle,point ref,event time,version) |
| tasks/approvals | task(source,rule,window,key unique), effort_estimate/unit, assignment, evidence(hash,version); approval(intent hash,action,resource/version,actor,approver,expiry,consumed_at), submitter≠reviewer under independent review policy |
| analytics | metric(definition/version/dataset schema rev/AST hash), metric_run(scope hash,watermark), layout(principal,version), widget(layout,id), appeal(metric_run,evidence,version) |
| brain | ai_run(actor,delegation,epoch,mode,policy rev, budget), proposal(schema rev,intent hash), tool_call(run,step,key unique); session_event(employee,session,event_id unique), memory_chunk(source,source rev,ACL,classification,embedding rev), knowledge fact(source evidence,time,status) |
| workflow | graph_version(hash,schema rev,policy rev), run(trigger,key unique), checkpoint(run,node,iteration unique), connector credential ref without plaintext |
| communications | binding(channel,external user,principal,version), message(source,event_id unique), delivery(event,recipient,template rev unique), transcript(source digest,review status) |
| workplace | device(cert serial unique,principal,state,posture expiry), policy_ack(device,revision unique), file_request(digest/size/purpose), release_token(hash,expiry,consumed_at), export(scope,query hash,approvals) |
| HR/docs | attendance(device,event_id unique), calendar/leave revision, regulation(version,locale,digest), acknowledgement(principal,regulation rev unique), video/audio evidence refs, legal hold |
| all write owners | command_dedup(tenant,actor,action,key unique,request hash,result/status); audit(actor,action,resource,policy rev,correlation,result); outbox(event id unique,aggregate rev,seq,lease epoch,lease until,state,attempt,next retry); inbox(consumer,event id unique); external_operation(op UUID unique,adapter,payload hash,state,remote ref,last evidence) |

Physical migration deliverable G2: actual per-DB migration order; indexes for due jobs/state/next_retry, unique indexes for identities and dedup, checks for numerics/dates, partition/retention where needed, tested role grants, RLS as defense in depth where applicable, expand-contract migration with rollback compatibility. DB schema name not permission boundary by itself; pooled connections set context transaction-locally; avoid leaking RLS context to later requests; migration/backup role never exposed to application. Multi-threading occurs in workers/JVM/DB connections, not by inventing separate PostgreSQL versions. AsyncAPI is event channel schema/specification independent of Python/Java; logical event envelope below. Physical YAML deferred.

## 3. Command/event and async interface
- HTTP command: authenticated subject, resource scope, Idempotency-Key, expected aggregate version (or create-only), typed body, server correlation; caller never chooses namespace/price/actor/grants. Query: scoped pagination cursor, field mask, watermark, no secret in URL. 401 invalid auth; 403 policy deny; 404 scoped non-disclosure; 409 version/hash conflict; 422 schema/business validation; 202 accepted with operation ref when native/async result pending; 503 dependency unavailable before durable acceptance. Once accepted, never return success pretending effect confirmed.
- Event envelope: event_id UUID, event_type, schema_version, producer, aggregate_type/id/version, sequence, occurred_at UTC, correlation_id, causation_id, tenant, classification, data (minimized), source_watermark optional. Topic/stream names registered per event type and consumer; event delivery at least once; ordering only per aggregate+producer; no global ordering; schema changes additive compatible or explicit new version. Internal event delivery must authenticate service principal. 
- Outbound external operation: operation_id, dedup_key, adapter_id, expected source revision, hash, dispatch attempt, lease_epoch, provider receipt/evidence, status. Outbox worker lease is NOT external idempotency; adapter must prove idempotency or reconcile; never dispatch unknown again solely based on lease expiry.
- Approval: intent binds action+body hash+resource version+policy revision+actor/delegation+expiry; consume in same T1 as command, stale if any bound fact changed. Async polling uses current auth and scoped operation ID; streaming rescope/revoke on heartbeat and epoch.
- Trust policy: no public arbitrary tool call. All tool entry points use same authorization and command kernel. LLM text cannot alter action definitions, permission masks or safety policy.
- Contract deltas v4.3: ensure existing operations and FSM use structured grant fields, policy revision, source watermark, idempotency semantic hash, lease_epoch, row/field filters, canonical graph/metric AST hashes, GPS event time and ingestion time, provider payment refs/allocations; confirm credit hold command, lease ACK CAS, native lookup by operation UUID, workflow checkpoint and debt invalidation are internal ports, not invented public endpoints. If existing logical API lacks a field, refine existing operation at G2 freeze; version change only for incompatible behavior.

## 4. Order state axes—dispatch matrix (conditions accumulate)
| Commercial | Reservation | Payment | Fulfillment | Allowed / rejected |
|---|---|---|---|---|
| DRAFT | NOT_REQUESTED | NOT_REQUIRED/PENDING | NOT_READY | Edit quote; no dispatch |
| ACCEPTED | PENDING/UNKNOWN | any | NOT_READY | Reconcile only, no binding stock claim, no shipping |
| ACCEPTED | CONFIRMED/PARTIAL | PENDING | NOT_READY/PICKING | Pick reserved amount if policy allows, unpaid web hold timer, no dispatch without approved payment terms |
| ACCEPTED | CONFIRMED/PARTIAL | PARTIALLY_VERIFIED | NOT_READY/PICKING/PACKED | Hold/reconcile under approved partial policy; no auto-expiry by old unpaid timer |
| ACCEPTED | CONFIRMED | VERIFIED or approved COD/credit terms | PACKED | Dispatch verified allocated quantities, evidence and credit hold where needed |
| ACCEPTED | RELEASE_PENDING | any | any unshipped | Block new fulfillment; wait native release and reconcile payment race |
| ACCEPTED/CANCEL_REQUESTED | RELEASED/EXPIRED | VERIFIED/PARTIALLY_VERIFIED | NOT_READY | Discrepancy, alternative reserve with consent or refund process; no automatic resurrection |
| CANCEL_REQUESTED | confirmed/unknown | any | DISPATCHED/DELIVERED | Stop cancellation shortcut, use return/exception |
| COMPLETED | relevant historical state | VERIFIED or approved settlement terms | DELIVERED | Reconcile accounting outstanding if terms; return separate process |
Transitions not explicitly enabled by state machines and guard are denied. Status summaries are projections, not editable truth. Accounting posted/reversed/unknown independent of payment and fulfillment.

## 5. Deployment configuration specification
G1/G6 deliver pinned locked manifest for OS/packages/images with digests, licence and SBOM; G8 production deploy only from signed release artifact. Separate dev/test/staging/prod configs and secrets. Local-only bind DB, inference, internal APIs; private reverse proxy, explicit allowed origins, TLS and time sync. Separate DB logical roles/databases, no superuser service; credentials provisioned via files/secret store, never Git, rotate with overlap and test revoke. Resource limits/health/readiness/restart policy per service, CPU/RAM/GPU budgets measured under mixed load; disk thresholds and fail closed when durable audit unavailable. SSD active data, HDD local encrypted backup (not independent disaster protection), offsite encrypted backup with restore-tested key escrow. UPS safe shutdown, monitor and maintenance window. G8 cutover checklist: freeze incoming writes where necessary, native/DB backups, migrations, compatibility smoke, canary, verification, rollback or forward recovery; protect committed external transactions. Log redaction, documented allowed outbound domains, TLS/MFA and no broad internet exposure.

## 6. Gate acceptance policy
G2 proves native command/DB/IAM; G3 proves commerce and verified payments; G4 proves Brain, scoped memory, dashboard, GIS simulated/physical as applicable; G5 n8n + Telegram isolated runs; G6 endpoint/network/migration/DR; G7 load/security/UAT; G8 production. Each tests good/bad/no-user plus concurrency and expiry. Mandatory blockers cannot be silently moved to later. Optional features remain visible capability DISABLED or approved manual mode. Real device details, contracts, company legal policies and staffing commitments remain explicit open inputs; unknown is a design state, not an inferred fact.


## 68. Actual G1 verification (historical evidence)
# AUTERRA G1 — фактическая проверка совместимости, дополнение к ТЗ v4.2
Дата: 19.12.2026. Статус **PARTIAL / NO-GO для полного G1**. Никакие production системы, данные или репозитории не изменены. Все испытания в изолированной среде, искусственные данные, временные БД и аккаунты. Не путать успешный лабораторный spike с готовностью feature или G7/UAT.

## 1. Фактический runtime
- Реально получен и запущен PostgreSQL 17.4 из Maven artifact io.zonky.test.postgres:embedded-postgres-binaries-linux-amd64:17.4.0. Linux x86_64; локальный TCP 127.0.0.1, SCRAM, временный кластер; Unix socket в sandbox недоступен. SHA256 скачанного JAR d9d216d3c1c119ad31b8a8de60b3cf2826516f711a04d3745ef4f1913f21a938. Это старая тестовая patch-версия, не production pin. Клиент libpq через ctypes, не заглушка. 
- Реально получен и запущен Keycloak 26.8.3 Maven keycloak-quarkus-dist с Java 21 и PostgreSQL 17.4. SHA256 ZIP 288125e5bcb833cd4fee37deeee4a01ede0d5100d2a024cd50f0955df077b726. Временно start-dev, HTTP на loopback, отдельный тестовый realm, синтетический пользователь, JWT RS256. Password grant только лабораторный тест, в production OIDC Authorization Code + PKCE/BFF, MFA, HTTPS, disabled full-scope, отдельная role/permission policy. Не утверждаем MFA/PKCE/epoch проверены.
- Скачан npm tarball @medusajs/medusa@2.25.0 (SHA256 e7e595f46625663c8142fa8acf29b210adcb83ca2dada9dc684a647abe82a851); manifest Node >=22.22.0 (локальный Node 24.24.0 соответствует). Присутствуют redis event/workflow/locking, PostgreSQL locking, store cart complete route; runtime не запущен. Peer dependencies React DOM ^19.3.1, framework 2.25.0 — проверять отдельно, не смешивать blindly с React 19.2.6 из demo.
- n8n@3.7.4: npm registry metadata и tarball вернули 404. Endpoint latest вернул 2.50.16, Node >=24.0.0; tarball 2.50.16 также скачан и manifest проверен. SHA256 d45c953f8d870af9aff3d213e559b9fe7b1bbc8560294a0ec6c162e6ae09ffaa. это новый кандидат, а не утверждённый production pin. Не считать существование Git tag доказательством доступности release. Требуются runtime, проверка лицензии, exact node types, import/dry-run и workflow replay.
- Operant: Maven 3.9.11 получен, команда targeted tests не дошла до компиляции: Java Maven resolver не разрешил repo.maven.apache.org и Spring Boot 3.3.13 parent. Build BLOCKED, а не source FAIL. Переносить отдельные файлы согласно G1, не запускать весь старый стек.
- 1C-integration: повторный штатный run_all.py в ONEC_MOCK=1, установлен MCP 1.29.0, проект требует >=2.0.0; 3 suites PASS (guard, graph, skills), 2 FAIL (mock tools, protocol), ModuleNotFoundError mcp.server.mcpserver. Не доказан дефект на требуемом MCP 2.x. Нет actual 1C connectivity / reserve.
- Demo AUTERRA: оба upstream checks PASS, direct calls SQLite 68, VM/UI 19 owner routes, 11 departments, 90 screens, 72 dialogs. Прежние отрицательные результаты auth/idempotency v4.1 не отменяются. Не production.
- openpyxl 3.1.5 PASS: номер с ведущими нулями, decimal string, выявление формул; data_only скрывает формулу, не заменяет карантин. Zstandard 0.25.0 PASS: round trip, corruption checksum rejection. Не доказательство backup restore/PRC.

## 2. PG07 + KC04 + локальные проверки
| ID | Тест | Результат | Ограничение |
|---|---|---|---|
| PG01 | два одновременно UPDATE последней единицы с qty>=1 | PASS, один победитель qty=0 | synthetic PG, не 1С |
| PG02 | конкурирующий INSERT одного idempotency key с разными hash | PASS, unique один победитель | сравнение hash и HTTP409 обязан реализовать Core |
| PG03 | rollback outbox; две concurrent claims SKIP LOCKED | PASS | внешний side effect не выполнялся, реальный lease/retry предстоит |
| PG04 | duplicate inbox | PASS, один local effect | транзакционный consumer pattern |
| PG05 | намеренная встречная блокировка | PASS, SQLSTATE 40P01; повтор с одинаковым порядком проходит | no universal deadlock-free guarantee |
| PG06 | отдельная DB и table ACL | PASS, cross DB connect/table read denied | реальные роли/permissions предстоит мигрировать |
| PG07 | RLS row visibility | PASS, чужая запись скрыта | тестовая роль, не backend AuthZ |
| KC01 | Keycloak realm + user + OIDC token | PASS, проверена подпись/issuer/audience и login | lab Direct Grant, не production flow |
| KC02 | неправильный audience | PASS, тестовый verifier отказал | не реальный Core |
| KC03 | неверный пароль | PASS, 400 invalid_grant, токен не выдан | сначала harness ошибочно требовал 401; исправлен assertion и тест повторён |
| KC04 | disabled user | PASS, новый token denied | старый JWT может жить до TTL, нужен epoch/session check в Core |
| XLS01 | openpyxl roundtrip | PASS | parser only |
| ZST01 | zstd roundtrip + damaged frame | PASS | не DR |
| DEMO01/02 | штатный SQL-flow и VM UI | PASS | SQLite/fixture, не реальный API |
| ERP01 | mock tools & MCP protocol | FAIL в доступной версии SDK | adapter port, не весь MCP сервер |
| JAVA01 | Operant targeted tests | BLOCKED до compile | зависимость parent не получена Maven resolver |
| MED01 | опубликованный артефакт и Node engine | PASS artifact only | полный runtime checkout blocked |
| N8N01 | ранее выбранный артефакт | FAIL lookup 404 | новый кандидат 2.50.16, подтвердить и запустить |

## 3. Архитектурные поправки (proposal до согласования G1)
1. Medusa: не включать штатный completeCartWorkflow как единственный checkout. Документация подтверждает создание native reservation при complete cart. Если авторитетный reserve в 1С, Core orchestrates quote/reserve/payment/order projection; public native checkout закрыть или переопределить, тестировать прямой bypass. Medusa native order/fulfillment workflows требуют совместимой reservation semantics; не отключать inventory флаг вслепую. Redis event module рекомендован upstream для production и local EventEmitter не production. Проверить Valkey как candidate Redis-compatible; если несовместимо, выбрать поддержанный Redis при license review; без дополнительной stock authority. 
2. n8n: заменить непроверяемый pin 3.7.4 на candidate 2.50.16 только после smoke и лицензии; никакого latest в deployment. Сохранять runtime целиком; workflow commands через Core, отсутствие прямого SQL/произвольного Code; n8n fair-code, не OSI open source. Отдельная DB и отдельная роль.
3. Keycloak + PG: baseline совместим на проверенных версиях. В production свежий security patch PG17, TLS, PKCE, WebAuthn/TOTP и device enrollment; Core permissions scope+policy epoch, не только realm role; запрет full scope, согласованная audience. 
4. Native 1С: обязательны test clone и документы platform/config/DBMS/extension rights. Никаких записей напрямую SQL. Не использовать legacy MCP server как transactional adapter.
5. Не принимать proof-of-concept local stock за доказательство конкурентного native reserve. Reconcile unknown remote result before retry; тест crash-after-native-commit остаётся.
6. GPS: Traccar REST поддерживается upstream, WebSocket требует session cookie, брокер доступа Core; протокол GPS ingest отдельно от REST. До model/SIM/APN/payload/device proof только simulation; no live tracking claim.

## 4. Вся матрица интеграций OS01–OS38

| ID | Статус | Остаточная проверка |
|---|---|---|
| OS01 | ARTIFACT PASS / RUNTIME PENDING | Medusa npm получен; install, PostgreSQL, cart/reserve, Redis/Valkey и negative bypass |
| OS02 | PIN LOOKUP FAIL | npm 3.7.4 404; candidate 2.50.16; install/import/run/replay/no unauthorized command |
| OS03 | BUILD BLOCKED | Maven DNS/parent dependency; compile selected slice на новой версии Spring и unit tests |
| OS04 | PARTIAL FAIL | MCP mock failures; live 1С unavailable; native transaction proof |
| OS05 | NOT RUN | право/полный checkout, parser/policy reimplementation |
| OS06 | NOT RUN | полный клиент, corporate memory sync/ACL, fallback, Windows/macOS |
| OS07 | PG PASS / EXT PENDING | PG 17.4 7 tests; pgvector, pg_trgm actual pin/bench, PG production patch |
| OS08 | RUNTIME LAB PASS | Keycloak 26.8.3+PG17.4; production TLS, PKCE, MFA, revoke fence, role scope |
| OS09 | NOT RUN | cloudflared account/domain, public only; local outage test |
| OS10 | NOT RUN | AP/EAP/VLAN actual hardware |
| OS11 | NOT RUN | restic/pgBackRest restore including independent backup and native 1C |
| OS12 | NOT RUN | peer deps and dashboard build |
| OS13 | NOT RUN | React Flow build and compiler denial |
| OS14 | PARTIAL PASS | openpyxl only; docling/PaddleOCR quarantine bounded CPU |
| OS15 | NOT RUN | aiogram bot test and Telegram binding; credentials unavailable |
| OS16 | NOT RUN | 1C platform native HTTP/BSL compile and license closure |
| OS17 | NOT RUN | GPU runtime/model artifact/VRAM, 5060 Ti |
| OS18 | NOT RUN R&D | GPU kernels, PRC quality and speed |
| OS19 | LIB PASS | zstd roundtrip + corruption; backup pipeline not tested |
| OS20 | PARTIAL TOOL USE | Maven attempted; custom Python harness; Playwright/Testcontainers/Trivy not run |
| OS21 | EXCLUDED | No whole-suite deploy; decision not runtime test |
| OS22 | NOT RUN | Medusa redis module/Valkey compatibility |
| OS23 | NOT RUN | VPN wireguard on actual network |
| OS24 | NOT RUN | Cloudflare tenant/license/remote access |
| OS25 | NOT RUN | CA lifecycle, EAP and revocation |
| OS26 | NOT RUN | osquery enrolled device proof |
| OS27 | NOT RUN OPTIONAL | Fleet license tier and platform |
| OS28 | NOT RUN | native device enforcement Win/macOS |
| OS29 | NOT RUN | Traccar server/protocol actual device transport |
| OS30 | NOT RUN | MapLibre actual browser/load and tile license |
| OS31 | NOT RUN | PostGIS PG17 build/index |
| OS32 | NOT RUN OPTIONAL | 2GIS contract/API |
| OS33 | NOT RUN | OpenVPN auth, MFA, network and clients |
| OS34 | NOT RUN | AdGuard DNS policy and bypass |
| OS35 | NOT RUN | managed uBlock extension policy |
| OS36 | NOT RUN | ClamAV quarantine test and updates |
| OS37 | NOT RUN OPTIONAL | OSRM regional data and route quality |
| OS38 | DEMO PASS / PROD DENIED | 68 direct calls/VM UI PASS; unacceptable demo auth and idempotency not port |

## 5. Следующие реальные gates
- G1-A artifact lock: exact published checksums/signatures (not just observed SHA), SBOM/license/CVE approvals; testable versions, all required connector artifacts fetched.
- G1-B software lab: compose pinned Medusa + supported cache, n8n + isolated PG, Keycloak PKCE/MFA, Java/Spring build, Medusa bypass, durable workflow execution and cross-service commands; use synthetic ERP adapter, not live company. Run with 64GB budget and measure.
- G1-C 1C clone: source GUID, price/stock/reserve/payment truth, reserve/release race and reconciliation after timeout.
- G1-D hardware lab: actual GPU/wifi/VPN/endpoint/GPS and named test clients; no production activation if missing.
- G1-E evidence acceptance: independent restore, negative tests, reproducible logs, owner signoff. Do not mark full G1 passed until applicable dependency tested; begin independent G2 work while external gates blocked.

Sources (official): https://www.keycloak.org/server/db ; https://docs.medusajs.com/resources/commerce-modules/inventory/reservations-lifecycle ; https://docs.medusajs.com/resources/architectural-modules/event/redis ; https://docs.medusajs.com/resources/architectural-modules/event ; https://docs.n8n.io/ ; https://www.traccar.org/traccar-api/ ; https://www.traccar.org/devices .
Exact registry checks: https://registry.npmjs.org/n8n/3.7.4 and https://registry.npmjs.org/n8n/latest ; https://registry.npmjs.org/@medusajs/medusa/-/medusa-2.25.0.tgz . These are observed responses, not claims that version can never exist.


## 69. DeepSeek disposition
# DeepSeek review → AUTERRA v4.3

Source: https://chat.deepseek.com/share/jnngeja0vx1lllf36z ; reviewer considered partial v4.0, not complete v4.2. Its suggested scenario expansion is not imported as duplicated IDs.

| Finding | Algorithm | Disposition |
|---|---|---|
| AUD01 | A04 | Price tie/rounding: signed native rules, reject ambiguity, preserve source totals |
| AUD02 | A04 | Six types: retail, wholesale, individual B2B, promo, marketplace, purchase restricted |
| AUD03 | A05 | Web 30m baseline; B2B/marketplace explicit terms; release verified before EXPIRED |
| AUD04 | A06 | Partial/overpayment/refund entitlement & race; provider and native separate |
| AUD05 | A01 | Structured grants + scope/epoch/purpose/dual control |
| AUD06 | A16 | Typed AST, safe compiler, no arbitrary SQL |
| AUD07 | A15 | Configurable workload and deterministic tie |
| AUD08 | A17 | Canonical graph hash from all three authoring modes |
| AUD09 | A19 | Late GPS replay kept; current position freshness separate |
| AUD10 | A08 | Warehouse priority/addresses: signed pick policy, native authority |
| AUD11 | A08 | Four rows 10+10, no fabricated items |
| AUD12 | A04 | OEM aliases not identity; native rounding |
| AUD13 | A10 | Calendar, cashflow and recon separate forecast/actual |
| AUD14 | A12 | Capability-level marketplace proofs and fee reconcile |
| AUD15 | A20 | Endpoint lifecycle and revoke |
| AUD16 | A23 | Dependency fault matrix and mode recompute |
| AUD17 | A24 | No-user cases and release gates |
| AUD18 | A24 | Estimate provisional, no silent commitment to 25 days |
| AUD19 | A16 | Existing KPI API enhanced with logical AST/schema/version contracts |
| AUD20 | A02 | Lease epoch fencing; not external exactly-once |

Rejected arbitrary hardcoded TTL outside approved baseline, always integer KZT rounding, discarding all old GPS data, auto-hiring decisions, and any release before native acknowledgement. Hardcoded names/schedules and unsolicited private WhatsApp access are not requirements. All AUD IDs here describe review findings; existing backlog AUD IDs unchanged.


## 70. Policy registry and remaining owner decisions
- POL01 (CEO+accountant): precedence table; eligible price kinds; tie and promo compatibility; currency/UOM/tax/rounding; discount limits — UNSET.
- POL02 (CEO+sales+accountant): web unpaid 30 min baseline; B2B operator bounds; marketplace TTL; partial hold; extension limits; payment-vs-expiry decision — UNSET.
- POL03 (accountant+CEO): allowed payment terms; credit limits overdue; allocation rules; refund thresholds; COD evidence — UNSET.
- POL04 (CEO+trusted admin): delegable scopes and field masks; step-up actions; high-risk dual control; purposes and expiry — UNSET.
- POL05 (CEO+HR): time calendar, effort unit, scoring coefficients, normalized deadline/skill/handover risk, capacity threshold, SLA and escalation — UNSET.
- POL06 (CEO+domain owner): registered datasets, field types, units, query limits, exact KPI definitions, window/calendar — UNSET.
- POL07 (CEO+IT security): device/vehicle mapping, time skew, stale threshold, accuracy, geofence/dwell, provider tile rights, proof — UNSET.
- POL08 (warehouse+accountant): row leads/reviewers, 10+10 eligibility, recount thresholds, location priority and picking policy, adjustment rights — UNSET.
- POL09 (procurement+CEO): sales window, demand target, illiquid thresholds, supplier tax/freight/FX, procurement approval — UNSET.
- POL10 (accountant): local business weeks/months, approved rates, cash plan assumptions, reconciliation tolerances, debt message approval — UNSET.
- POL11 (CEO+security+legal responsible): data classes, purpose, employee notice, access, retention, legal hold, cloud regions/processor transfer — UNSET.
- POL12 (CEO+security): VPN scopes/MFA, posture TTL, deny categories, download/export limits, shared catalog quota, exceptions — UNSET.
- POL13 (CEO+security): mode per use case; allowed actions/data classes/cloud fallback/tool and context budgets, stop rules — UNSET.
- POL14 (technical lead+security): timeouts/pool sizes/leases/retry ceilings, resource limits, disk threshold, backup cadence/RPO/RTO, incident escalation — UNSET.
- POL15 (CEO+domain owner): marketplace/payment provider proof, scopes and manual fallback, group redaction, consent and templates — UNSET.
- POL16 (HR+CEO): shift, offline TTL, leave approval, evidence, regulation locale/version, CCTV/audio permission — UNSET.
- POL17 (technical lead+CEO): signed scope and capacity, acceptance thresholds, deployment and rollback evidence, capability exclusions — UNSET.