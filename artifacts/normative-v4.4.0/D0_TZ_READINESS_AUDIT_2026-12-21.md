# AUTERRA — аудит готовности ТЗ и бизнес-логики к началу разработки

Дата: 2026-12-21. Ветка: `goal/auterra-g1-b37-closure`, PR #2. Последний коммит на момент аудита: `7958537`.

> **POST-AUDIT UPDATE (2026-12-21):** после этого аудита пользователь утвердил `ADAPTIVE_SAFE_AUTONOMY` с изменениями: POL01–POL17 приняты как fail-closed минимум (`signedValues: 17`, все возможности IN_SCOPE), адаптивное расширение TTL/лимитов/step-up разрешено только после реализации RAdAC скоринга и мгновенного rollback. См. `release/AUTERRA_Launch_Profile_v4.4.0.md`. Дополнительно все 331 перехода FSM привязаны к правилам/политикам (`RULE_BOUND_V1`), acceptance spec консолидирована (4370 кейсов), все 210 задач получили spec refs, data model покрывает 53 агрегата на 63 таблицах с 49 RLS. Валидатор теперь показывает **12/16 PASS, 4 блокирующих FAIL** (было 4/15 и 11). Разделы ниже про 17 OPEN_AWAITING_OWNER и неподписанные политики сохранены как состояние на момент первичного аудита; актуальный статус — в `release/D0_STATUS.md` и `release/AUTERRA_Validation_v4.4.0.json`. Остальные документы/контракты по-прежнему не завершены.

## 1. Вердикт

**ТЗ ещё не готово как единый implementation-ready документ.** Уже есть полный нормативный baseline **v4.3.2** (из проверенного архива v4.3.1), доменная модель, каталог правил/решений и черновики технических контрактов v4.4.0, но:

- **17 из 17 политик не утверждены** (`OPEN_AWAITING_OWNER`, `signedPolicies: 0`);
- валидатор D0: **`D0_NOT_READY`**, **4/15 PASS**, **11 блокирующих проверок**;
- итоговая редакция `AUTERRA_TZ_v4.4.0.md`, подписанный `Policy_Values`, финальный manifest/`SHA256SUMS` и независимый аудит ещё не выпущены;
- начинать продуктовую разработку, скачивание и интеграцию новых open-source компонентов по плану D0 нельзя до закрытия этих ворот. Прототип `apps/core` и локальные лабораторные проверки существуют, но это не замена D0 и не production acceptance.

## 2. Что уже решено и выпущено (не переделывать)

### Нормативная база

- v4.3.2 — полный выпуск, сборка из предоставленного `v4.3.1`: **83/83 SHA-256 записей**, исходный архив сохранён.
- В v4.3.2: **37 findings, 173 сценария, 210 задач, 25 алгоритмов, 53 FSM, 331 переход, 2455 state vectors, 201 API-операция, 1778 API vectors, 62 fault scenarios, 37 freeze vectors, 31 workflow-шаблон, 38 интеграционных групп**; механические счётчики совпали.
- B37 dependency gate закрыт **в лаборатории**; G1 остаётся `PARTIAL_NOT_ACCEPTED`, G2/G3 — `IN_PROGRESS`, G4–G8 — `NOT_STARTED`. Production acceptance и security signoff отсутствуют.
- D0 plan approved: сначала implementation-ready v4.4.0, продуктовый код не меняется до его выпуска.

### Что уже есть в v4.4.0 (D0)

| Артефакт | Текущее состояние |
|---|---|
| Baseline v4.4.0 | v4.3.2 release/manifest/zip заморожены в `source-v4.3.2/`, SHA-256 зафиксированы |
| Decision Pack | 17 политик с предложениями; **все 17 — PROPOSED/OPEN_AWAITING_OWNER** |
| Policy Values | пусто: `NO_SIGNED_VALUES_YET` |
| Domain Model | 47 групп-владельцев, 53 агрегата, 25 алгоритмов, value objects, инварианты |
| Business Rules | **37**: 13 PROPOSED, 12 derived, 1 disabled, 11 algorithm-contract; покрыты все 25 алгоритмов |
| Decision Tables | **21**, покрывают POL01–POL17; часть PROPOSED, часть DISABLED_UNVERIFIED |
| FSM | **53** автомата, **331** переход, привязка к policy IDs; все guard-проверки ещё нетим­изированы |
| Event Contracts | **240** уникальных событий + общий envelope; payload-схемы отсутствуют |
| Error Catalog | **55** кодов из правил; HTTP mapping требует подтверждения D0.5 |
| Data Model / DDL | **30** reference-таблиц в 3 файлах + **16 FORCE RLS** политик; PostgreSQL 18.4 test PASS; `coverageComplete:false` |
| OpenAPI 3.1 | **201** операция, 194 пути, 69 component schemas; `valid:false` |
| Acceptance Spec | **26 reference-oracle кейсов PASS**; 4332 унаследованных design-вектора NOT_EXECUTED |
| Traceability | 353 blocking gaps |
| Validator | `D0_NOT_READY`: PASS 4/15, FAIL 11 blocking |

## 3. Что осталось РЕШИТЬ (нужны ваши ответы/подписи владельцев)

### 3.1. Политики POL01–POL17

Выберите по каждой: `APPROVE_PROPOSAL`, `APPROVE_WITH_CHANGES` с точными значениями, либо `DISABLE_UNVERIFIED`. Полные предложения — в `release/Decision_Pack_v4.4.0.md`.

| ID | Что утвердить | Подписанты | Обязательно для active scope |
|---|---|---|---|
| POL01 | Цены: иерархия источников, промо, валюта KZT, НДС/округление, лимиты скидок | CEO+accountant | да |
| POL02 | Резерв: TTL 30 мин web, одно продление +15, частичный резерв, гонка с платежом | CEO+sales+accountant | да |
| POL03 | Оплата/кредит: новый B2B лимит 0, просрочка, возвраты, chargeback, COD | accountant+CEO | да |
| POL04 | Права: default deny, делегирование, step-up, 4-eyes, epoch revocation | CEO+trusted admin | да |
| POL05 | Нагрузка/HR-скоринг/SLA — предложено выключить на первый контур | CEO+HR | нет |
| POL06 | KPI definitions — предложено выключить до утверждения метрик | CEO+domain owner | нет |
| POL07 | GPS/GIS — live ingest выключен до утверждения и оборудования | CEO+IT security | нет |
| POL08 | Склад — ручные операции, авто-рекомендации выключены | warehouse+accountant | нет |
| POL09 | Закупки/прогноз — автоматизация выключена | procurement+CEO | нет |
| POL10 | Финансы: календарь, ставки, сверка, debt messaging; авто-начисления выключены | accountant | да |
| POL11 | Приватность: цели, retention, legal hold, AI-обработка переписки и cross-border выключены | CEO+security+legal | да |
| POL12 | Endpoint/VPN/DLP: managed device+MFA, one-time экспорт, PII export ограничен | CEO+security | да |
| POL13 | AI: suggest-only default, auto только allowlist низкого риска, high-risk approval, внешние модели выключены | CEO+security | да |
| POL14 | Ops: лимиты, таймауты, retry, lease, backup/RPO/RTO, degraded/recovery | technical lead+security | да |
| POL15 | Каналы/провайдеры: включать только после verified provider/scopes/templates | CEO+domain owner | да |
| POL16 | Посещаемость/биометрия/CCTV — выключено без HR/CEO и legal review | HR+CEO | нет |
| POL17 | Release: gates, capacity, rollback/restore, feature flags default off | technical lead+CEO | да |

**Для production-ready active scope обязательны 11:** POL01, POL02, POL03, POL04, POL10, POL11, POL12, POL13, POL14, POL15, POL17. Остальные 6 можно явно выключить.

### 3.2. Адаптивный запуск (новое предложение из чата, пока НЕ утверждено)

Предложен профиль **`ADAPTIVE_SAFE_AUTONOMY`**: minimal risk — жёсткая граница, autonomy — разрешённые действия внутри неё, adaptive — автоматическое сужение/расширение в заранее подписанном коридоре. Нужно решить и зафиксировать:

- подтвердить сам профиль и стартовый уровень (рекомендуется `L0 Safe Start`);
- какие классы действий относятся к A0/A1/A2/A3;
- разрешён ли автоматический подъём уровня, до какого максимума и на каких условиях;
- триггеры автоматического снижения: платёжный UNKNOWN/расхождение, отрицательный остаток, security-инцидент, рост ошибок/задержек, отказ approval;
- числовые пороги, окно стабилизации, срок действия, кто подписывает и как откатывать;
- что автономность никогда не отменяет step-up/4-eyes и не включает `DISABLED_UNVERIFIED`.

Это нужно оформить в новых артефактах `Launch Profile`, `AI risk matrix` и `degradation triggers`, связать с POL04/POL13/POL14/POL17. Без явного подтверждения профиль остаётся предложением.

### 3.3. Границы scope и внешние решения

- Зафиксировать перечень фич первого production-контура и что явно отложено.
- Для активных внешних интеграций нужны: тестовая 1С и её правила резерва/документов, платёжный sandbox, Clefio, GPS/сетевое оборудование, официальный Linux-хост для Valkey/Redis. Если возможность откладывается — записать `DISABLED_UNVERIFIED` + условие активации; это не блокирует ТЗ, но блокирует production-ворот.
- Точный утраченный n8n lock из песочницы ChatGPT не восстановить; для v4.4.0 нужно решить, принимается ли заново собранный проверенный кандидат как официальный pinned lock (или остаётся только лабораторным).

## 4. Что осталось ДОПИСАТЬ и ДОБАВИТЬ до конца ТЗ

### 4.1. Критические документы, которых пока нет

- **`AUTERRA_TZ_v4.4.0.md`** — единое итоговое ТЗ, консолидирующее v4.3.2 + D0-решения и ссылки на все приложения. Сейчас есть только baseline v4.3.2 и отдельные артефакты v4.4.0.
- **`AUTERRA_Policy_Values_v4.4.0.json`** с типизированными SIGNED/DISABLED значениями и подписями. Сейчас пуст.
- **`AUTERRA_Launch_Profile_v4.4.0.json/.md`** — после вашего решения по adaptive launch.
- **`AUTERRA_Audit_v4.4.0.json`** — независимый аудит с `openHighMedium:0`.
- **Финальные `README_v4.4.0.md`, `AUTERRA_v4.4.0_release_manifest.json`, `SHA256SUMS`, release zip/package** — после закрытия всех блокеров.
- **`AUTERRA_Event_Contracts_v4.4.0.json`** должен перейти от списка имён к полным payload-схемам и AsyncAPI.

### 4.2. Бизнес-правила и таблицы решений

Текущее состояние: 37 правил и 21 таблица — достаточный каркас, но не полная типизированная логика.

- 13 правил и 21 таблица зависят от неподписанных политик → после решений перевести в ACTIVE/SIGNED либо DISABLED.
- 11 добавленных правил `BR-ALG-A07/A09/A10/A11/A12/A14/A15/A16/A17/A18/A22` — **сводные algorithm-contract правила**, у них стоит `complete_typed_rule_pending:true`. Нужно развернуть их в типизированные таблицы решений по доменам: CRM/lead/handover, procurement/demand, finance/debt/reconciliation, storefront checkout, marketplace onboarding, memory/retrieval, tasks/workload, dashboard/KPI DSL, workflows/n8n, communications/Telegram, HR/documents/attendance.
- Дописать граничные случаи: нулевые/максимальные количества и суммы, округление НДС/строк, частичные возвраты и chargeback, повторные/параллельные вызовы, stale version/epoch, истечение policy, UNKNOWN внешних систем, недостаток прав/аудит-ошибки.
- Для каждой таблицы: явный hit policy, приоритеты, входные типы, все outcomes, error code, ссылка на source rule/policy/algorithm. Сейчас 21 таблица покрывает политики, но не заменяет полную матрицу по всем 25 алгоритмам.

### 4.3. FSM, команды, события

- У 53 агрегатов сейчас `v4_4_guard_review: PENDING_TYPED_GUARD_BINDING`; у 331 перехода guard остаётся текстом из v4.3.2. Нужно для каждого перехода добавить: `rule_refs`, `policy_refs`, permission/scope, version/epoch/step-up/approval requirement, transaction boundary, error codes, retry/reconciliation behavior.
- 240 событий имеют только общий envelope; каждому нужна типизированная payload-схема, producer/consumer, dedup/idempotency keys, versioning.
- AsyncAPI-документ отсутствует; нужно выпустить `contracts/asyncapi/*` и связать события с API-операциями.

### 4.4. API/DTO

- OpenAPI 201 операций уже сгенерирован, но `valid:false`.
- **73 операции** с неразобранной прозой input/output.
- **92 операции** содержат placeholder-логические DTO.
- **66 неразрешённых имён типов** (часть — артефакты парсинга, например `uuid?`, `string?`, `RowItem[20]`, но их всё равно нужно нормализовать).
- Нужно: определить JSON Schema для всех DTO/команд/ошибок, нормализовать все path/query/body и response statuses (200/201/202), security scopes, idempotency headers, примеры и их валидацию; выпустить AsyncAPI и итоговый `AUTERRA_API_Contracts_v4.4.0.json` с `valid:true`.

### 4.5. Data Model

- Есть 30 таблиц и 16 RLS-политик, PostgreSQL validation PASS; `coverageComplete:false`.
- Нужно добавить typed column dictionary (полные колонки/типы/ограничения, а не только список таблиц), явное соответствие **53 агрегатов → таблицы** (сейчас таблиц меньше, чем агрегатов), ownership для tenant-global таблиц (approval, grants, outbox/inbox, idempotency, audit, policy_value, price_rule, stock_item и др.), недостающие RLS/изоляция и финальные migration/rollback правила.
- Зафиксировать расхождение: reference DDL использует `BIGINT` minor units, прототип `apps/core` — `NUMERIC`; конвертация должна стать частью плана имплементации, а не скрытым изменением контракта.

### 4.6. Acceptance-векторы

- 26/26 reference-oracle проверок PASS — это проверка детерминированных таблиц на модели, не продукта.
- 4332 унаследованных вектора (2455 state, 1778 API, 62 fault, 37 freeze) всё ещё `NOT_EXECUTED`; их надо преобразовать в исполнимые acceptance cases с fixtures/expected state/event/error.
- Добавить негативные/конкурентные/безопасность/восстановление/UNKNOWN/boundary-тесты, а также тесты для нового adaptive launch profile (классы A0–A3, downshift/upshift, запрет повышения сверх коридора).
- Внешние зависимости оформить как `BLOCKED_EXTERNAL` с условиями активации.

### 4.7. Трассировка и автоматический валидатор

Текущие 353 блокирующих разрыва:

- **40 задач** из 210 без `specification_refs` (170/210 заполнены);
- **240 событий** без payload-схем;
- **73 API-операции** с неразобранной прозой;
- `algorithmGaps: 0` — 25/25 алгоритмов теперь имеют правила.

Нужно довести блокирующие разрывы до нуля и расширить трассировку `function → scenario → rule → decision table → policy → FSM transition → API/event → task → acceptance vector`. Валидатор `tools/validate-d0.cjs` должен перейти из `D0_NOT_READY` в `D0_VALIDATION_PASS` (сейчас PASS 4/15, FAIL 11 blocking).

### 4.8. Независимый аудит и финальный выпуск

После предыдущих пунктов:
- независимый ревьюер проверяет противоречия, неоднозначности, impossible guarantees, race conditions, double sources of truth;
- исправляются все high/medium findings; low — с owner в backlog;
- выпускается v4.4.0 с итоговым ТЗ, manifest, SHA256SUMS, changelog;
- только после этого снимается запрет на продуктовую разработку.

## 5. Внешние ограничения (не путать с недостающими документами ТЗ)

Для **production acceptance G1–G8** всё ещё нет: тестовой 1С и её правил, платёжного sandbox, корпоративного Clefio, GPS/сетевого оборудования, официального Linux-хоста для production Valkey/Redis, независимого security signoff; точный потерянный n8n lock не восстановлен. В ТЗ эти возможности должны быть либо явно `DISABLED_UNVERIFIED` с условием активации, либо требовать реальных входов. Написание ТЗ может завершиться с такими явными исключениями; production-ворота — нет.

## 6. Условие старта разработки и интеграции open-source

Считать ТЗ готовым можно только когда одновременно выполнено:

1. **17/17 политик** имеют SIGNED значение или `DISABLED_UNVERIFIED`; 11 production-required подписаны владельцами.
2. Утверждён/отклонён `ADAPTIVE_SAFE_AUTONOMY` и его пороги.
3. Валидатор D0 — `D0_VALIDATION_PASS`, blocking gaps = 0: API `valid:true`, все DTO/события/guard типизированы, data coverage complete, acceptance spec готов, трассировка без разрывов.
4. Независимый аудит: high/medium = 0.
5. Выпущен и подписан v4.4.0 с `AUTERRA_TZ_v4.4.0.md`, `Policy_Values`, manifest и SHA256SUMS.

После этого можно начинать имплементацию и **контролируемое** подключение open-source:
- каждый новый компонент/фича оформляется через feature intake: owner, цель, требования, риск-класс, данные/приватность, лицензия/SBOM, pinned версия, security‑проверка, интеграционный контракт, acceptance-векторы;
- изменения сверх замороженного v4.4.0 не вносятся «по ходу кода» — только через change request в реестр решений;
- приоритет реализации: G2-A Core (уже есть прототип 20 integration + 3 ArchUnit PASS, но без OIDC/MFA и полной приёмки) → G2-B 1С → G3 Commerce → далее G4–G8.

## 7. Что требуется от пользователя прямо сейчас

1. Дать решения по POL01–POL17 (можно кратко: `APPROVE_PROPOSAL` / `APPROVE_WITH_CHANGES` / `DISABLE_UNVERIFIED`).
2. Подтвердить или скорректировать профиль `ADAPTIVE_SAFE_AUTONOMY`: стартовый уровень, классы A0–A3, разрешён ли автоматический upshift, пороги downshift.
3. Определить, какие внешние интеграции входят в первый production-контур, а какие явно откладываются как `DISABLED_UNVERIFIED`.

До получения этих решений автономная работа по D0 остановлена корректно: созданные черновики и валидатор честно показывают реальный статус, не выдавая желаемое за готовое ТЗ.
