# AUTERRA v4.4.0 — Decision Pack POL01–POL17 (D0.1)

**Статус:** DRAFT / PROPOSED. Значения ниже — рекомендации для утверждения владельцами, а не подписанная политика. До `SIGNED` политика действует только в режиме fail-closed. Обязательны к утверждению для production-ready ТЗ: POL01, POL02, POL03, POL04, POL10, POL11, POL12, POL13, POL14, POL15, POL17. Остальные могут быть явно выключены (`DISABLED_UNVERIFIED`) на первый production-контур.

Подписанты указаны в исходном реестре. После утверждения значение переносится в `AUTERRA_Policy_Values_v4.4.0.json` с типом, значением, версией, effective_at/expiry, подписью и checksum. Неподписанное значение не действует.

## POL01 — Цены, скидки, НДС и округление

- **Домен:** price
- **Подписанты:** CEO+accountant
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** precedence table; eligible price kinds; tie and promo compatibility; currency/UOM/tax/rounding; discount limits

**Предложение:** Иерархия источников: утверждённая индивидуальная/договорная цена → активная промо/прайс-лист → базовая каталожная цена. Равный приоритет с разными суммами = конфликт, продажа блокируется до ручного решения. Валюта по умолчанию KZT; отрицательные цены запрещены. B2C-цена и НДС показываются включёнными, ставка НДС берётся из подписанного справочника. Денежные суммы в целых минорных единицах; округление line-level HALF_UP до 0.01, итог = сумма уже округлённых строк. Ручная скидка ≤10% — менеджер, >10% — второе согласование; промо не суммируются без явного правила.

**Если не утверждено:** Любая продажа с неразрешённой ценой/скидкой блокируется (fail-closed).

## POL02 — Резерв, TTL, продление и частичный резерв

- **Домен:** reservation
- **Подписанты:** CEO+sales+accountant
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** web unpaid 30 min baseline; B2B operator bounds; marketplace TTL; partial hold; extension limits; payment-vs-expiry decision

**Предложение:** Розничный неоплаченный резерв 30 минут с момента принятия котировки; не более одного продления +15 минут до истечения и только если нет платёжного UNKNOWN. Платёж, подтверждённый до истечения, защищает резерв от авто-истечения. После истечения новый резерв запрещён до reconciliation. Частичный резерв: клиент принимает точное доступное количество и новую цену в пределах TTL, иначе остаток освобождается. B2B и marketplace TTL задаются отдельными подписанными параметрами, а не этим значением.

**Если не утверждено:** Не подтверждать резерв/продление; read-only наличие.

## POL03 — Оплата, кредит, возвраты и COD

- **Домен:** payment/credit
- **Подписанты:** accountant+CEO
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** allowed payment terms; credit limits overdue; allocation rules; refund thresholds; COD evidence

**Предложение:** Новый B2B-клиент: кредитный лимит 0 до утверждения лимита. Просрочка блокирует новые кредитные заказы. Аванс/полная оплата обязательны для B2C. Возвраты: подтверждённая переплата возвращается автоматически после сверки; возврат сверх подтверждённого объёма запрещён. Chargeback — отдельная reversal-запись. COD подтверждается только после сверки полученных денег. Числовые лимиты, сроки отсрочки, пороги ручного согласования и допустимые способы оплаты — отдельные подписанные параметры.

**Если не утверждено:** Кредитные/COD/постоплатные операции запрещены; разрешена только ранее подтверждённая полная предоплата.

## POL04 — Права, делегирование, step-up и dual control

- **Домен:** grant
- **Подписанты:** CEO+trusted admin
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** delegable scopes and field masks; step-up actions; high-risk dual control; purposes and expiry

**Предложение:** Default deny. Делегируются только явно перечисленные scopes/field masks с expiry и original actor. Step-up обязателен для refund сверх порога, изменения кредитного лимита, выдачи прав администратора, массового экспорта, изменения workflow/прав, отключения безопасности. Для этих же действий — независимое второе подтверждение (4-eyes), если инициатор не равен approver. Отзыв прав немедленно увеличивает epoch; токены со старым epoch отклоняются.

**Если не утверждено:** Привилегированные операции и делегирование выключены; действует default deny.

## POL05 — Загрузка сотрудников, календарь и SLA

- **Домен:** workload
- **Подписанты:** CEO+HR
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** time calendar, effort unit, scoring coefficients, normalized deadline/skill/handover risk, capacity threshold, SLA and escalation

**Предложение:** Первый production-контур не включает автоматическое распределение нагрузки и HR-скоринг без утверждения HR/CEO. Предлагается ручное назначение и SLA по рабочим дням; конкретные часы, коэффициенты и эскалации — подписанные параметры.

**Если не утверждено:** Автораспределение и HR-скоринг DISABLED_UNVERIFIED; задачи назначаются вручную.

## POL06 — KPI definitions

- **Домен:** KPI
- **Подписанты:** CEO+domain owner
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** registered datasets, field types, units, query limits, exact KPI definitions, window/calendar

**Предложение:** Разрешить только зарегистрированные datasets/metrics из закрытого typed AST; никакого SQL/expression из текста. В первый релиз включить только KPI с подписанным определением (например, выручка по подтверждённым оплатам, число новых заказов, средний чек); окна — рабочий день Asia/Almaty. Остальные KPI выключены до утверждения владельцем домена.

**Если не утверждено:** KPI и дашборд-метрики DISABLED_UNVERIFIED.

## POL07 — GPS/GIS политика

- **Домен:** GPS
- **Подписанты:** CEO+IT security
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** device/vehicle mapping, time skew, stale threshold, accuracy, geofence/dwell, provider tile rights, proof

**Предложение:** До реального тестирования трекеров: ingest выключен; допускается только read-only симулятор. При включении: привязка device↔vehicle по подписанному реестру, server received_at, отбрасывание future/skew вне порога, stale threshold, accuracy limit и geofence/dwell — подписанные параметры. Адрес виден только назначенной доставке и аудируется.

**Если не утверждено:** GPS ingest, live-карта и адресные раскрытия DISABLED_UNVERIFIED.

## POL08 — Склад и инвентаризация

- **Домен:** warehouse
- **Подписанты:** warehouse+accountant
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** row leads/reviewers, 10+10 eligibility, recount thresholds, location priority and picking policy, adjustment rights

**Предложение:** В первый production-контур включить только базовые приход/расход/перемещение и ручную инвентаризацию с двойным подтверждением расхождений. Политики location priority, picking, циклов пересчёта, 10+10 eligibility — подписанные параметры склада; до утверждения эти автоматизации выключены.

**Если не утверждено:** Автоматические рекомендации склада DISABLED_UNVERIFIED; ручные операции с аудитом.

## POL09 — Закупки и прогноз спроса

- **Домен:** procurement
- **Подписанты:** procurement+CEO
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** sales window, demand target, illiquid thresholds, supplier tax/freight/FX, procurement approval

**Предложение:** Автозакупки/автозаказы выключены до утверждения procurement/CEO окон продаж, target, illiquid, налогов, доставки, FX и порогов согласования. Включён только ручной заказ поставщику с approval по сумме.

**Если не утверждено:** Автоматическое прогнозирование/закупка DISABLED_UNVERIFIED.

## POL10 — Финансовый календарь, ставки и сверка

- **Домен:** finance
- **Подписанты:** accountant
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** local business weeks/months, approved rates, cash plan assumptions, reconciliation tolerances, debt message approval

**Предложение:** Рабочий календарь и валюта KZT; фактические налоговые ставки, курсы, cash-plan assumptions, tolerance сверки и шаблоны debt-сообщений — только подписанные accountant/CEO. До этого financial dashboards read-only и без автоматических списаний/начислений.

**Если не утверждено:** Финансовые автоматизации и debt messaging DISABLED_UNVERIFIED; ledger только для подтверждённых операций.

## POL11 — Приватность, хранение и legal hold

- **Домен:** privacy
- **Подписанты:** CEO+security+legal responsible
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** data classes, purpose, employee notice, access, retention, legal hold, cloud regions/processor transfer

**Предложение:** Минимальный сбор; рабочие данные только для заявленной цели; доступ по роли/назначению; retention и legal hold — версионируемая политика. Без утверждения юридического ответственного нельзя включать AI-обработку личных/коммуникационных данных и трансграничную передачу. Согласие на рекламные рассылки — явное, отдельно от сервисных сообщений.

**Если не утверждено:** Обработка новых категорий персональных данных, AI-анализ переписки и маркетинговые коммуникации DISABLED_UNVERIFIED.

## POL12 — Endpoint, VPN и DLP

- **Домен:** endpoint
- **Подписанты:** CEO+security
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** VPN scopes/MFA, posture TTL, deny categories, download/export limits, shared catalog quota, exceptions

**Предложение:** Удалённый доступ сотрудников: только managed device + VPN с MFA и устройств. сертификатом. Без соответствия posture — доступ только к публичному storefront. Экспорт: только одноразовая короткоживущая ссылка после проверки прав, с аудитом и лимитом объёма; скачивание контактов/персональных данных — отдельное право. Конкретные TTL, лимиты и deny-категории — подписанные параметры.

**Если не утверждено:** Удалённый доступ к внутренним системам и экспорт ПДн DISABLED_UNVERIFIED.

## POL13 — AI-режимы, инструменты и бюджеты

- **Домен:** AI
- **Подписанты:** CEO+security
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** mode per use case; allowed actions/data classes/cloud fallback/tool and context budgets, stop rules

**Предложение:** Default: только suggest/manual. Auto разрешён только для узкого allowlist действий с низким риском и подписанным mode policy. Высокий риск (деньги, права, удаление, изменение 1С, экспорт) — всегда независимое approval. Бюджеты токенов/инструментов/времени/глубины — подписанные лимиты. Внешние модели/облако и произвольные MCP выключены до отдельного согласия.

**Если не утверждено:** AI-агенты не имеют права исполнять действия; доступен только текст без доступа к защищённым данным.

## POL14 — Эксплуатационные лимиты, backup/RPO/RTO

- **Домен:** operations
- **Подписанты:** technical lead+security
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** timeouts/pool sizes/leases/retry ceilings, resource limits, disk threshold, backup cadence/RPO/RTO, incident escalation

**Предложение:** Утвердить числовые значения после нагрузочного профиля: DB pool per service, lock_timeout, statement_timeout, outbox/inbox lease, max retries с jitter, disk thresholds, backup cadence, RPO/RTO, incident escalation. Базовый безопасный проект: lease 30с, 3 retry с экспоненциальной задержкой, DB timeout 5с, резервное копирование ежедневно + WAL/архив, но эти числа действуют только после подписи technical lead+security.

**Если не утверждено:** Не открывать production traffic; limits действуют только в локальной среде.

## POL15 — Каналы, marketplace, платёжные провайдеры

- **Домен:** channel
- **Подписанты:** CEO+domain owner
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** marketplace/payment provider proof, scopes and manual fallback, group redaction, consent and templates

**Предложение:** Включать каждый платёжный/маркетплейс/Telegram-канал только после подтверждения провайдера, scopes, подписанных шаблонов и проверки доставки. До этого каналы DISABLED_UNVERIFIED. Telegram-группы: минимальная сводка без PII, с маппингом получателя и возможностью отзыва. Ручной fallback: оператор отправляет/подтверждает после проверки.

**Если не утверждено:** Новые внешние каналы и платёжные методы остаются выключенными.

## POL16 — Посещаемость, смены, биометрия/CCTV

- **Домен:** attendance
- **Подписанты:** HR+CEO
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** нет; можно явно выключить
- **Поля для утверждения:** shift, offline TTL, leave approval, evidence, regulation locale/version, CCTV/audio permission

**Предложение:** Первый production-контур не включает автоматическую посещаемость, биометрию и аудио/видеоконтроль. Только ручная отметка/leave workflow без наблюдения. Включение любых CCTV/биометрических функций требует отдельного юридического заключения HR+CEO и локальной правовой экспертизы.

**Если не утверждено:** Attendance/биометрия/CCTV DISABLED_UNVERIFIED.

## POL17 — Release, capacity и acceptance thresholds

- **Домен:** release
- **Подписанты:** technical lead+CEO
- **Статус:** PROPOSED (ждёт подписи)
- **Обязательно для production-ready scope:** да
- **Поля для утверждения:** signed scope and capacity, acceptance thresholds, deployment and rollback evidence, capability exclusions

**Предложение:** Production release только после G1–G8 exit evidence, подписанного scope/capacity, отсутствия unresolved critical/high, пройденной restore-репетиции и rollback rehearsal. Feature flags default off; каждый release имеет owner, release manifest, rollback plan и канареечную долю. Числовые пороги нагрузки/доступности и список исключений подписывает technical lead+CEO.

**Если не утверждено:** Production deployment и включение новых возможностей запрещены.

## Форма решения владельца

Для каждого POL выберите одно: `APPROVE_PROPOSAL` (перенести в SIGNED), `APPROVE_WITH_CHANGES` (указать точные значения), `DISABLE_UNVERIFIED` (выключить возможность и записать условие активации). До получения решений статус остаётся PROPOSED/OPEN_AWAITING_OWNER.
