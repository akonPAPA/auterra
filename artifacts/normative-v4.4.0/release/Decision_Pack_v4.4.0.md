# AUTERRA v4.4.0 — Decision Pack POL01–POL17: APPROVED WITH CHANGES

**Статус:** APPROVED_WITH_CHANGES, 2026-12-21. Базовые значения приняты как fail-closed минимум. Все 17 политик и все возможности — IN_SCOPE, ничего не откладывается. Адаптивное расширение TTL/лимитов/step_up разрешено только после реализации и приёмки RAdAC контекстного скоринга и мгновенного отката. До этого действует baseline.

**Полномочие:** прямое решение пользователя в сессии. Формальные подписи других ролей не подделываются; записано `APPROVED_BASELINE_BY_USER_DIRECTIVE`.

См. [AUTERRA_Launch_Profile_v4.4.0.md](AUTERRA_Launch_Profile_v4.4.0.md) и [Policy_Values](AUTERRA_Policy_Values_v4.4.0.json).

## POL01 — Цены, скидки, НДС и округление

- **Домен:** price
- **Подписанты-роли:** CEO+accountant
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Иерархия источников: утверждённая индивидуальная/договорная цена → активная промо/прайс-лист → базовая каталожная цена. Равный приоритет с разными суммами = конфликт, продажа блокируется до ручного решения. Валюта по умолчанию KZT; отрицательные цены запрещены. B2C-цена и НДС показываются включёнными, ставка НДС берётся из подписанного справочника. Денежные суммы в целых минорных единицах; округление line-level HALF_UP до 0.01, итог = сумма уже округлённых строк. Ручная скидка ≤10% — менеджер, >10% — второе согласование; промо не суммируются без явного правила.
- **Ограничение baseline:** Любая продажа с неразрешённой ценой/скидкой блокируется (fail-closed).
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL02 — Резерв, TTL, продление и частичный резерв

- **Домен:** reservation
- **Подписанты-роли:** CEO+sales+accountant
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Розничный неоплаченный резерв 30 минут с момента принятия котировки; не более одного продления +15 минут до истечения и только если нет платёжного UNKNOWN. Платёж, подтверждённый до истечения, защищает резерв от авто-истечения. После истечения новый резерв запрещён до reconciliation. Частичный резерв: клиент принимает точное доступное количество и новую цену в пределах TTL, иначе остаток освобождается. B2B и marketplace TTL задаются отдельными подписанными параметрами, а не этим значением.
- **Ограничение baseline:** Не подтверждать резерв/продление; read-only наличие.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL03 — Оплата, кредит, возвраты и COD

- **Домен:** payment/credit
- **Подписанты-роли:** accountant+CEO
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Новый B2B-клиент: кредитный лимит 0 до утверждения лимита. Просрочка блокирует новые кредитные заказы. Аванс/полная оплата обязательны для B2C. Возвраты: подтверждённая переплата возвращается автоматически после сверки; возврат сверх подтверждённого объёма запрещён. Chargeback — отдельная reversal-запись. COD подтверждается только после сверки полученных денег. Числовые лимиты, сроки отсрочки, пороги ручного согласования и допустимые способы оплаты — отдельные подписанные параметры.
- **Ограничение baseline:** Кредитные/COD/постоплатные операции запрещены; разрешена только ранее подтверждённая полная предоплата.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL04 — Права, делегирование, step-up и dual control

- **Домен:** grant
- **Подписанты-роли:** CEO+trusted admin
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Default deny. Делегируются только явно перечисленные scopes/field masks с expiry и original actor. Step-up обязателен для refund сверх порога, изменения кредитного лимита, выдачи прав администратора, массового экспорта, изменения workflow/прав, отключения безопасности. Для этих же действий — независимое второе подтверждение (4-eyes), если инициатор не равен approver. Отзыв прав немедленно увеличивает epoch; токены со старым epoch отклоняются.
- **Ограничение baseline:** Привилегированные операции и делегирование выключены; действует default deny.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL05 — Загрузка сотрудников, календарь и SLA

- **Домен:** workload
- **Подписанты-роли:** CEO+HR
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Первый production-контур не включает автоматическое распределение нагрузки и HR-скоринг без утверждения HR/CEO. Предлагается ручное назначение и SLA по рабочим дням; конкретные часы, коэффициенты и эскалации — подписанные параметры.
- **Ограничение baseline:** Автораспределение и HR-скоринг DISABLED_UNVERIFIED; задачи назначаются вручную.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL06 — KPI definitions

- **Домен:** KPI
- **Подписанты-роли:** CEO+domain owner
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Разрешить только зарегистрированные datasets/metrics из закрытого typed AST; никакого SQL/expression из текста. В первый релиз включить только KPI с подписанным определением (например, выручка по подтверждённым оплатам, число новых заказов, средний чек); окна — рабочий день Asia/Almaty. Остальные KPI выключены до утверждения владельцем домена.
- **Ограничение baseline:** KPI и дашборд-метрики DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL07 — GPS/GIS политика

- **Домен:** GPS
- **Подписанты-роли:** CEO+IT security
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** До реального тестирования трекеров: ingest выключен; допускается только read-only симулятор. При включении: привязка device↔vehicle по подписанному реестру, server received_at, отбрасывание future/skew вне порога, stale threshold, accuracy limit и geofence/dwell — подписанные параметры. Адрес виден только назначенной доставке и аудируется.
- **Ограничение baseline:** GPS ingest, live-карта и адресные раскрытия DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL08 — Склад и инвентаризация

- **Домен:** warehouse
- **Подписанты-роли:** warehouse+accountant
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** В первый production-контур включить только базовые приход/расход/перемещение и ручную инвентаризацию с двойным подтверждением расхождений. Политики location priority, picking, циклов пересчёта, 10+10 eligibility — подписанные параметры склада; до утверждения эти автоматизации выключены.
- **Ограничение baseline:** Автоматические рекомендации склада DISABLED_UNVERIFIED; ручные операции с аудитом.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL09 — Закупки и прогноз спроса

- **Домен:** procurement
- **Подписанты-роли:** procurement+CEO
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Автозакупки/автозаказы выключены до утверждения procurement/CEO окон продаж, target, illiquid, налогов, доставки, FX и порогов согласования. Включён только ручной заказ поставщику с approval по сумме.
- **Ограничение baseline:** Автоматическое прогнозирование/закупка DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL10 — Финансовый календарь, ставки и сверка

- **Домен:** finance
- **Подписанты-роли:** accountant
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Рабочий календарь и валюта KZT; фактические налоговые ставки, курсы, cash-plan assumptions, tolerance сверки и шаблоны debt-сообщений — только подписанные accountant/CEO. До этого financial dashboards read-only и без автоматических списаний/начислений.
- **Ограничение baseline:** Финансовые автоматизации и debt messaging DISABLED_UNVERIFIED; ledger только для подтверждённых операций.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL11 — Приватность, хранение и legal hold

- **Домен:** privacy
- **Подписанты-роли:** CEO+security+legal responsible
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Минимальный сбор; рабочие данные только для заявленной цели; доступ по роли/назначению; retention и legal hold — версионируемая политика. Без утверждения юридического ответственного нельзя включать AI-обработку личных/коммуникационных данных и трансграничную передачу. Согласие на рекламные рассылки — явное, отдельно от сервисных сообщений.
- **Ограничение baseline:** Обработка новых категорий персональных данных, AI-анализ переписки и маркетинговые коммуникации DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL12 — Endpoint, VPN и DLP

- **Домен:** endpoint
- **Подписанты-роли:** CEO+security
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Удалённый доступ сотрудников: только managed device + VPN с MFA и устройств. сертификатом. Без соответствия posture — доступ только к публичному storefront. Экспорт: только одноразовая короткоживущая ссылка после проверки прав, с аудитом и лимитом объёма; скачивание контактов/персональных данных — отдельное право. Конкретные TTL, лимиты и deny-категории — подписанные параметры.
- **Ограничение baseline:** Удалённый доступ к внутренним системам и экспорт ПДн DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL13 — AI-режимы, инструменты и бюджеты

- **Домен:** AI
- **Подписанты-роли:** CEO+security
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Default: только suggest/manual. Auto разрешён только для узкого allowlist действий с низким риском и подписанным mode policy. Высокий риск (деньги, права, удаление, изменение 1С, экспорт) — всегда независимое approval. Бюджеты токенов/инструментов/времени/глубины — подписанные лимиты. Внешние модели/облако и произвольные MCP выключены до отдельного согласия.
- **Ограничение baseline:** AI-агенты не имеют права исполнять действия; доступен только текст без доступа к защищённым данным.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL14 — Эксплуатационные лимиты, backup/RPO/RTO

- **Домен:** operations
- **Подписанты-роли:** technical lead+security
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Утвердить числовые значения после нагрузочного профиля: DB pool per service, lock_timeout, statement_timeout, outbox/inbox lease, max retries с jitter, disk thresholds, backup cadence, RPO/RTO, incident escalation. Базовый безопасный проект: lease 30с, 3 retry с экспоненциальной задержкой, DB timeout 5с, резервное копирование ежедневно + WAL/архив, но эти числа действуют только после подписи technical lead+security.
- **Ограничение baseline:** Не открывать production traffic; limits действуют только в локальной среде.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL15 — Каналы, marketplace, платёжные провайдеры

- **Домен:** channel
- **Подписанты-роли:** CEO+domain owner
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Включать каждый платёжный/маркетплейс/Telegram-канал только после подтверждения провайдера, scopes, подписанных шаблонов и проверки доставки. До этого каналы DISABLED_UNVERIFIED. Telegram-группы: минимальная сводка без PII, с маппингом получателя и возможностью отзыва. Ручной fallback: оператор отправляет/подтверждает после проверки.
- **Ограничение baseline:** Новые внешние каналы и платёжные методы остаются выключенными.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL16 — Посещаемость, смены, биометрия/CCTV

- **Домен:** attendance
- **Подписанты-роли:** HR+CEO
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Первый production-контур не включает автоматическую посещаемость, биометрию и аудио/видеоконтроль. Только ручная отметка/leave workflow без наблюдения. Включение любых CCTV/биометрических функций требует отдельного юридического заключения HR+CEO и локальной правовой экспертизы.
- **Ограничение baseline:** Attendance/биометрия/CCTV DISABLED_UNVERIFIED.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

## POL17 — Release, capacity и acceptance thresholds

- **Домен:** release
- **Подписанты-роли:** technical lead+CEO
- **Статус:** APPROVED_BASELINE_FAIL_CLOSED_MINIMUM_IN_SCOPE
- **Scope:** IN_SCOPE, без откладывания
- **Утверждённый fail-closed baseline:** Production release только после G1–G8 exit evidence, подписанного scope/capacity, отсутствия unresolved critical/high, пройденной restore-репетиции и rollback rehearsal. Feature flags default off; каждый release имеет owner, release manifest, rollback plan и канареечную долю. Числовые пороги нагрузки/доступности и список исключений подписывает technical lead+CEO.
- **Ограничение baseline:** Production deployment и включение новых возможностей запрещены.
- **Адаптивное расширение:** только TTL/limits/step_up в подписанных пределах после RAdAC + мгновенного rollback; без hard ceiling расширения нет.

