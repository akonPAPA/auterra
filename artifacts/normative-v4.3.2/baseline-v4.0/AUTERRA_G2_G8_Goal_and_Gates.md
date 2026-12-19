# AUTERRA G2–G8 — цель и acceptance gates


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


Full normative spec: AUTERRA_TZ_v4.0.md.
