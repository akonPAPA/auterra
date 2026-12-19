# AUTERRA G2-A — статус на 19.12.2026

**Статус: IN_PROGRESS / PARTIAL FOUNDATION.** Это не акт приёмки G2. Цель `goal-abbfa8da-483b-43ca-9841-a27148bf5580`
активна и продолжает добавлять локально исполнимые инварианты; оставшиеся обязательные результаты G2–G8 и полный
нормативный v4.3.2 требуют внешних входов и сред, которых нет в этой сессии (см. блокеры ниже).

## Что фактически реализовано и проверено

Модуль: `apps/core` — Java 21, Spring Boot 3.5.15, PostgreSQL JDBC. Отдельная тестовая БД `auterra_core_test` на PostgreSQL 18.4.
**20 интеграционных тестов + 3 правила ArchUnit, 0 failures, 0 errors.**

| Инвариант / требование G2 | Реализация | Доказательство |
|---|---|---|
| Атомарное потребление approval, откат возвращает approval | `ApprovalService` | 2 теста PASS |
| Конкурентный контроль кредитного лимита (70+70 при лимите 100) | `CreditService` row lock | PASS, used=70, один заказ |
| Идемпотентные заказы и transactional outbox | `CreditService`, `core_order`, `core_outbox` | PASS, replay без второго списания |
| Outbox claims и fencing между worker-ами | `OutboxService`, `FOR UPDATE SKIP LOCKED` | 2 worker-а получают разные строки, чужой ack отклонён |
| Durable inbox / одна обработка повтора | `InboxService.processOnce` | PASS |
| Изолированные idempotency keys, conflict по request hash | `IdempotencyService`, `core_idempotency` | 3 теста PASS (replay, conflict, concurrent same-key) |
| Синтетический ERP adapter: unknown result/retry без дубля | `SyntheticErpAdapter`, `synthetic_erp_reservation` | 2 теста PASS; **не реальная 1С** |
| Два покупателя последней единицы | `InventoryService` row lock | PASS, один победитель, on_hand=0 |
| Устаревший authorization epoch | `CreditService` | PASS, операция отклонена |
| Core business grants: grant/revoke/epoch/step-up | `AuthorizationService`, `core_grant` | 3 теста PASS; это политика Core, не OIDC-логин |
| ArchUnit boundary baseline | `ArchitectureGuardTest` (ArchUnit 1.4.1) | 3 правила PASS: запрет ORM/JPA, web/servlet и Node-пакетов в Core |

## Чего в G2 ещё нет

- Полный OIDC/MFA-логин и привязка к Keycloak, отдельные DB roles и полная схема миграций с downgrade strategy.
- Полные ArchUnit-границы всех бизнес-модулей (сейчас только базовый guard), DTO/event schemas, полный CRM/order/reservation/fulfillment/ERP contract.
- Реальный тестовый endpoint 1С и транзакционный ERP adapter; неизвестные правила 1С блокируют live stock writes.
- Crash-after-outbox-commit и reconciliation после commit внешней стороны проверены только на уровне локальных/синтетических инвариантов.

## Постоянные внешние блокеры (8 раундов цели)

1. Приватные исходники v4.3.1 (`AUTERRA_TZ_v4.3.1.md`, Architecture Freeze, registry, backlog, remediation report,
   validation) и ZIP v4.3.1 не находятся в рабочей папке; Google Drive/ChatGPT Library требуют входа.
   Присланные файлы — только v4.0 и v4.2. Без них полный v4.3.2 не выпустить без выдумывания содержания.
2. Тестовая копия 1С и правила резерва/документов 1С недоступны; реальные транзакционные тесты G2-B/G3 и
   native ERP adapter выполнить нельзя.
3. Нет целевого сетевого оборудования/Wi-Fi клиентов, GPS-трекеров, корпоративного Clefio, платёжных credentials,
   Linux-хоста для официального production Valkey/Redis.
4. Точный исходный lock n8n из остановленной песочницы ChatGPT потерян; предоставленный кандидат — заново
   собранный и проверенный, но не побайтно тот же.
5. Полный объём G2–G8 (Business Core, Brain, автоматизации, миграция, сеть, обучение, production acceptance)
   не может быть реализован и принят в одной Windows-сессии без внешних систем и владельцев приёмки.

## Где доказательства

- `artifacts/g2a/core-foundation/` — surefire XML/TXT и Maven log, 20/20 integration + 3 ArchUnit rules PASS.
- `docs/AUTERRA_B37_Closure_Report_v4.3.2.md` (редакция 3) — B37 closure.
- `artifacts/g1/AUTERRA_B37_Closure_Evidence_v4.3.2.zip` — 54 файла доказательств.
- `artifacts/normative-v4.3.2/README.md` и release manifest — честный статус реконструкции.
- PR: https://github.com/akonPAPA/auterra/pull/2 (последний коммит этого среза — `c3835df`).
