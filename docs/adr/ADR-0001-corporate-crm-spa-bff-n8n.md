# ADR-0001 · AUTERRA Corporate CRM: SPA + BFF, n8n Studio, новые scopes и состояния чата

Статус: ACCEPTED (решение пользователя 2026-12-22: «SPA+BFF», «n8n через прокси, ребрендинг обязателен»).
Канон: `artifacts/normative-v4.3.2/release/AUTERRA_Architecture_Freeze_v4.3.2.md` (далее Freeze),
`artifacts/normative-v4.4.0/release/*` (D0 не выпущен, FINDINGS_OPEN — используется как CO-GOVERNING).

## Классификация источников

| Источник | Класс |
|---|---|
| Freeze v4.3.2 | CANONICAL |
| normative-v4.4.0 (Domain/State Machines/Launch Profile) | CO-GOVERNING (D0 не выпущен) |
| `docs/AUTERRA_FULL_INTEGRATION_PREFLIGHT_STATUS.md` | CURRENT_EXECUTION_STATE |
| `apps/brain`, `apps/corporate-portal` | CURRENT_CODE_FACT |
| `AUTERRA_OS_2026-12-18/*` (демо, роли не разграничивают доступ) | HISTORICAL (UX-образец, не требования) |
| Корневой AGENTS.md, Operant Constitution, active source register | ОТСУТСТВУЮТ в репозитории |

## Решение 1. Фронтенд `apps/corporate-web` + портал как BFF

- SPA (React + Vite + TS) собирается в статические файлы и отдаётся порталом same-origin под `/app/`.
- Браузер никогда не получает access token Keycloak. Портал хранит его в server-side сессии и проксирует
  только allowlist маршрутов `/api/v1/*` → Brain с `Authorization: Bearer` из сессии.
- Мутации требуют CSRF double-submit (`auterra_csrf` cookie + `X-CSRF-Token`), сравнение constant-time.
- CSP разводится по путям: `/app` — `script-src 'self'`; старые HTML-страницы — прежний `script-src 'none'`.
- Freeze §22 «Dashboard configurable layouts per user, server field mask and scoped query» реализуется на
  стороне Brain; SPA только отображает.

## Решение 2. n8n Studio: полный экран, same-origin прокси, ребрендинг

- Freeze §23: «n8n internal organizational use only within license; upstream intact». Ребрендинг делается
  **только** на уровне прокси (подмена `<title>`, favicon, подключение `auterra.css`), исходники/пакет n8n
  не модифицируются и не форкаются → upstream intact. Использование — только внутреннее (Sustainable Use
  License). Передача CRM третьим лицам с ребрендингом n8n требует отдельной лицензии n8n Embed и нового ADR.
- n8n запускается с `N8N_PATH=/studio/`; портал проксирует `/studio/*` (HTTP, SSE; WebSocket push
  переводится в SSE-режим `N8N_PUSH_BACKEND=sse`), доступ только при портальной сессии и scope
  `automation.studio`.
- Freeze §23 «versioned template hash installed by admin, dry-run and approve; no Code/SSH/arbitrary
  HTTP/SQL; unauthorized edit/hash mismatch quarantines workflow»: шаблоны воркфлоу хранятся в
  `infra/n8n/workflows/`, проверяются линтером (запрещены Code/SSH/ExecuteCommand/произвольный HTTP кроме
  фасада Brain), регистрируются в Brain с SHA-256; расхождение хеша → статус QUARANTINED в центре автоматизации.
- n8n не получает учётных данных БД Brain/Core; ходит только в подписанный HMAC фасад
  `/v1/integrations/n8n/webhook`.

## Решение 3. Новые scopes (аддитивно к `roles.py`)

| Scope | Роли | Назначение |
|---|---|---|
| `roles.read` | TRUSTED_ADMIN, CEO, SECURITY, DEPARTMENT_HEAD, HR | Просмотр матрицы и назначений |
| `roles.manage` | TRUSTED_ADMIN | Назначение/снятие роли (step-up обязателен, нельзя себе, нельзя снять последнего TRUSTED_ADMIN) |
| `dashboards.manage` | TRUSTED_ADMIN, CEO | Редактирование шаблонов дашбордов ролей |
| `automation.studio` | TRUSTED_ADMIN, CEO, AI_OPERATOR | Вход в n8n Studio |
| `automation.manage` | TRUSTED_ADMIN, AI_OPERATOR | Активация/запуск воркфлоу (step-up для активации) |
| `integrations.manage` | TRUSTED_ADMIN | Проверка связи/включение адаптеров |

Каталог ролей не редактируется из UI (Freeze: high-risk grant требует независимого approval); UI меняет
только назначения пользователей, и только через Keycloak Admin.

## Решение 4. Состояние паузы чата агента

- Таблица `conversations` не меняет CHECK: добавляется nullable колонка `paused_at`.
  Производное состояние: `OPEN` + `paused_at IS NULL` → активен; `OPEN` + `paused_at` → PAUSED; `ARCHIVED` → остановлен.
- Переходы: OPEN→PAUSED, PAUSED→OPEN, OPEN|PAUSED→ARCHIVED; ARCHIVED терминальное. Отправка сообщения
  в PAUSED/ARCHIVED → 409.

## Пробелы реализации (явно, не переопределяем цель)

- Freeze относит tasks/approvals/crm к Java Core; фактически задачи и согласования живут в Brain (Python).
  Новые срезы расширяют существующего владельца (Brain), миграция в Core — отдельная задача G2.
- Freeze запрещает живые записи в 1С и внешние мутации до G1-C/G2-B: адаптеры интеграций поставляются
  с capability-флагом OFF и mock-контрактными тестами; реальная проверка — BLOCKED до учётных данных и sandbox.
