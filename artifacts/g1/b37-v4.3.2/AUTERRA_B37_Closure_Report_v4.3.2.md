# AUTERRA — B37 Closure Report v4.3.2

**Дата:** 19.12.2026 · **Редакция 4** · **Основание:** продолжение работы агента из публичного чата «Branch · Оценка архитектуры AUTERRA OS» ([share](https://chatgpt.com/share/6b2639db-c354-83eb-8ded-76186566b865)), остановившегося на закрытии B37 после выпуска v4.3.1.

**Статус:** B37 — **CLOSED для лабораторного dependency gate G1** (по данным `npm audit` и фактических runtime-проверок на 19.12.2026). Полный нормативный выпуск **v4.3.2** собран из предоставленного исходного архива v4.3.1: [artifacts/normative-v4.3.2/release](../artifacts/normative-v4.3.2/release/README_v4.3.2.md). G1 в целом и production acceptance не объявляются завершёнными; внешние блокеры из v4.3.1 не менялись. Условие v4.3.1 для перехода к **G2-A** в части зависимостей снято; сам G2-A начат частичным foundation (20/20 тестов).

> Пользователь предоставил исходный архив `AUTERRA_Design_and_G1_Remediation_v4.3.1.zip`; проверены все 83 записи SHA256SUMS (0 расхождений). На его основе выпущен v4.3.2 с обновлёнными ТЗ, Architecture Freeze, registry, backlog, compatibility matrix, release gates, validation и remediation report. Этот отчёт фиксирует фактическое закрытие B37 и границы доказательств. Пакет доказательств: [AUTERRA_B37_Closure_Evidence_v4.3.2.zip](../artifacts/g1/AUTERRA_B37_Closure_Evidence_v4.3.2.zip).

## 1. Итог

| Проверка B37 | Результат |
|---|---|
| n8n 2.50.16: строгая установка без `--force` и `--legacy-peer-deps` | **PASS** |
| n8n: `npm ls --all` — совместимость установленного дерева | **PASS**, 0 проблем |
| n8n: `npm audit` — известные уязвимости | **PASS**, 0 записей (было 123) |
| n8n: CycloneDX SBOM | **PASS**, 1639 компонентов / 1640 связей |
| n8n: PostgreSQL 18.4, миграции | **PASS**, 388 миграций, 194 таблицы |
| n8n: импорт и реальное исполнение workflow | **PASS**, `status=success`, `storedAt=db`, результат `{"result":42}` |
| Medusa 2.25.0: текущий локальный checkout — typecheck | **PASS**, оба приложения |
| Medusa: unit-тесты репозитория | **PASS**, 25 из 25 |
| Medusa: интеграционные тесты с живыми Medusa + BFF | **PASS**, 5 из 5 |
| Medusa: свежая БД, миграции схемы | **PASS**, 152 таблицы |
| Medusa + внешние Redis-модули (Valkey-совместимый сервер) | **PASS**, health 200 OK, 4 модуля подключены |
| Рабочий checkout репозитория: `npm audit` и `npm ls ajv semver` | **PASS**, 0 уязвимостей (было 10 moderate), invalid-копий нет; typecheck, 25 unit, 5 integration повторно PASS |
| n8n: одобренные npm 12 install-скрипты и нативные модули | **PASS**: `sqlite3`, `isolated-vm`, `@parcel/watcher`, Sentry native, `oracledb`, `protobufjs`, `msgpackr-extract`, `ssh2`, `@confluentinc/kafka-javascript`; опциональный `cpu-features` явно запрещён — см. §5 |
| Production acceptance / полный G1–G8 | Не заявляются; см. §5 |

## 2. Что было не так и что изменено

### 2.1. Исходное состояние n8n

До исправлений строгая установка `n8n@2.50.16` дала:

- `npm audit`: **123** записи — 36 critical, 28 high, 57 moderate, 2 low;
- `npm ls --all`: **103** проблемы — 93 extraneous и 10 invalid (несовместимые peer-зависимости).

Причина: n8n требует OpenAI SDK 6.x, а обязательная транзитивная `@browserbasehq/stagehand@1.14.0` — OpenAI SDK 4.x; также конфликтовали `ts-ics`/`zod`, `@getzep/zep-cloud`/ LangChain, `@mistralai/mistralai`/OpenTelemetry, `@n8n/typeorm`/Sentry, `@aws-sdk/credential-provider-node`/OpenAI, `ioredis` в `@langchain/community` и другие optional peers. Простое повышение только «листовых» уязвимых пакетов оставляло дерево невалидным.

### 2.2. Финальный `overrides` (35 правил)

**22 правила безопасности** — закрывают все уязвимые leaf-пакеты из исходного `npm audit`:

| Пакет | Версия | Пакет | Версия |
|---|---:|---|---:|
| `@azure/msal-node` | 7.2.5 | `@tootallnate/once` | 2.0.1 |
| `@hono/node-server` | 2.1.13 | `adm-zip` | 0.6.1 |
| `@opentelemetry/instrumentation-http` | 0.223.3 | `ajv` | 8.20.0 |
| `css-what` | 8.1.0 | `fast-xml-parser` | 5.12.1 |
| `form-data` | 4.0.7 | `glob` | 15.0.9 |
| `langsmith` | 0.16.1 | `linkify-it` | 6.1.2 |
| `minimatch` | 11.0.19 | `mongodb` | 7.10.1 |
| `nodemailer` | 10.6.8 | `qs` | 6.17.2 |
| `tar` | 8.1.10 | `toml` | 5.0.1 |
| `undici` | 7.30.5 | `uuid` | 11.1.1 |
| `ws` | 8.23.4 | `zod` | 4.6.7 |

**13 правил совместимости peer-дерева:**

| Пакет | Версия | Что устраняет |
|---|---:|---|
| `@browserbasehq/stagehand` | 4.5.0 | удалён конфликт OpenAI SDK 4.x против 6.x |
| `ts-ics` | 2.4.10 | снято требование `zod ^3` |
| `@getzep/zep-cloud` | 4.2.0 | снят старый `@langchain/core ~0.1`, `langchain ~0.1` |
| `@langchain/community` | 1.1.29 | согласованы актуальные optional peers |
| `@n8n/typeorm` | 0.15.1 | убрана вложенная 0.3.20-16 с `@sentry/node ^10` |
| `@mistralai/mistralai` | 2.2.1 | убран дубль 2.7.0 с требованием OTel exporter `^0.220.0` |
| `@aws-sdk/credential-provider-node` | 3.973.2 | удовлетворён peer OpenAI `>=3.972.0 <4` |
| `@azure/search-documents` | 12.2.0 | optional peer `@langchain/community` |
| `@huggingface/inference` | 4.14.3 | optional peer `@langchain/community` |
| `@xata.io/client` | 0.30.1 | optional peer `@langchain/community` |
| `cheerio` | 1.2.0 | optional peer `@langchain/community` |
| `d3-dsv` | 3.0.2 | optional peer `@langchain/community` |
| `ignore` | 7.0.18 | optional peer `@langchain/community` |

Дополнительно в `dependencies` лаборатории явно указан `ioredis@5.11.1` — как совместимый optional-peer provider для копий `@langchain/community`. Это **не** понижение зависимости n8n: сам `n8n` и `@n8n/backend-services` получают вложенный `ioredis@6.0.0`; `@opentelemetry/exporter-trace-otlp-http` остаётся 0.221.0. Итоговые [`package.json`](../artifacts/g1/b37-v4.3.2/n8n/package.json) и [`package-lock.json`](../artifacts/g1/b37-v4.3.2/n8n/package-lock.json) приложены.

### 2.3. Команды финальной проверки n8n

```powershell
npm ci --no-audit --no-fund          # exit 0; strict, без --force/--legacy-peer-deps
npm ls --all                          # exit 0; problems: 0
npm audit --json                      # exit 0; critical/high/moderate/low = 0
npm sbom --sbom-format cyclonedx --json > sbom.cdx.json
```

Окружение: Windows 11 x64, Node **v24.17.0**, npm **12.0.1**, PostgreSQL **18.4** (изолированный кластер `127.0.0.1:55433`).

## 3. Фактическое исполнение n8n

1. Импортирован [`auterra-test-workflow-42.json`](../artifacts/g1/b37-v4.3.2/n8n/auterra-test-workflow-42.json) (`Manual Trigger` → `Set result 42`) в отдельную БД `auterra_workflows`: `Successfully imported 1 workflow`.
2. При импорте применены **388** миграций; в схеме `public` — **194** таблицы.
3. `n8n execute --id=XNErkSZDkNTlYREx --rawOutput` (с разрешённым локальным task-runner) завершился exit 0.
4. В PostgreSQL: `workflow_entity.id = XNErkSZDkNTlYREx`, `execution_entity.id = 1`, `status = success`, `mode = cli`, `startedAt = 2026-12-19T09:19:04.380Z`, `stoppedAt = 2026-12-19T09:19:04.434Z`.
5. `lastNodeExecuted = "Set result 42"`, фактический JSON на выходе: **`{"result":42}`**.

Сырые доказательства: [`execute42.out`](../artifacts/g1/b37-v4.3.2/n8n/execute42.out), [`import.log`](../artifacts/g1/b37-v4.3.2/n8n/import.log), [`npm-ls.json`](../artifacts/g1/b37-v4.3.2/n8n/npm-ls.json), [`npm-audit.json`](../artifacts/g1/b37-v4.3.2/n8n/npm-audit.json), [`sbom.cdx.json`](../artifacts/g1/b37-v4.3.2/n8n/sbom.cdx.json), сводка [`SUMMARY.json`](../artifacts/g1/b37-v4.3.2/SUMMARY.json).

## 4. Повторная проверка Medusa и моста AUTERRA

Проверялся фактический локальный checkout AUTERRA (Medusa 2.25.0 + PostgreSQL + Next.js BFF) на уже запущенных loopback-сервисах `127.0.0.1:3000` и `127.0.0.1:9000`:

| Проверка | Команда/условие | Результат |
|---|---|---|
| TypeScript обоих приложений | `npm run typecheck` | exit 0 |
| Unit-тесты | `npm test` | **25 pass, 0 fail** |
| Интеграция с реальной Medusa | `npm run test:integration` | **5 pass, 0 fail** |

Интеграционные сценарии: `catalog → Medusa cart → durable quote, replay and owner isolation`; `manager updates are atomic and catalog imports preview, commit and deduplicate`; подсказки поиска и границы запроса; VIN/FRAME-заявки с идемпотентностью и изоляцией владельца; параллельные записи корзины. Тест также проверяет, что нативный `POST /store/carts/:id/complete` возвращает **409** (обход Core запрещён), а неавторизованный `/admin/sales-requests` — **401**.

Дополнительно на **свежей** БД `auterra_medusa_test` выполнены миграции схемы Medusa (`npx medusa db:migrate --skip-scripts --skip-search`, exit 0; **152** таблицы). Затем Medusa 2.25.0 запущена с внешними Redis-модулями и отдельным Valkey-совместимым сервером на loopback:

- `Valkey version=8.0.14` (временный Windows x64 build из `hostdb@0.52.0`, только для лаборатории);
- `PING → PONG`;
- в логе Medusa подтверждены соединения: `event-bus-redis`, `cache-redis`, `workflow-engine-redis` (Redis + PubSub), `locking-redis`; `Locking module: Using "locking-redis" as default`;
- `Server is ready on port: 9101`, `GET /health → 200 OK`;
- в Valkey создано 14 ключей очередей (`BullMQ`: `medusa-workflows`, `workflows-cleaner`, `RedisEventBusService:events-queue`).

Это подтверждает совместимость Medusa 2.25.0 с внешним Redis-совместимым контуром в лабораторных условиях; production-сертификация Valkey/Redis этим не заявляется. Логи и конфиг стенда: [`medusa-redis-lab.log`](../artifacts/g1/b37-v4.3.2/medusa/medusa-redis-lab.log), [`medusa-redis-probe.json`](../artifacts/g1/b37-v4.3.2/medusa/medusa-redis-probe.json), [`valkey-run.out.log`](../artifacts/g1/b37-v4.3.2/medusa/valkey-run.out.log), [`lab-app-medusa-config.ts`](../artifacts/g1/b37-v4.3.2/medusa/lab-app-medusa-config.ts).

## 5. Честные границы и что не заявляется

1. **Полный G1 не закрыт.** Тестовая копия 1С, целевое оборудование, GPS-устройства, корпоративный режим Clefio, платёжные интеграции и коммерческие политики остаются внешними блокерами v4.3.1. Production acceptance n8n/Medusa — отдельный следующий gate.
2. **npm 12 install-scripts policy и нативные addon-модули.** При `npm ci` npm 12.0.1 сначала заблокировал 14 install/postinstall-скриптов — см. [`npm-install-scripts-blocked.txt`](../artifacts/g1/b37-v4.3.2/n8n/npm-install-scripts-blocked.txt). Затем закреплённые записи `allowScripts` были одобрены в изолированной лаборатории, и скрипты выполнены. `sqlite3` установил prebuilt N-API бинарник и реально выполнил SQL-запрос (`id=42, v=ok`); `isolated-vm` собрался и выполнил изолированный скрипт `40+2 → 42`; загрузились `@parcel/watcher`, `msgpackr-extract`, `@sentry/node-cpu-profiler`, `@sentry/node-native-stacktrace`, `oracledb`, `protobufjs`, `ssh2`, `@confluentinc/kafka-javascript`; `@scarf/scarf` и `agent-browser` также завершили install-скрипты с кодом 0. `@confluentinc/kafka-javascript` не смог установиться через `node-pre-gyp` из-за несовместимости с безопасным `tar@8.1.10`, но официальный prebuilt `confluent-kafka-javascript-v1.9.1-node-v137-win32-unknown-x64.tar.gz` (SHA-256 `9e5cf9f02b0502f1d0b804c1b1ef34f547594b239ff4cf9fccde589819c729b5`) был вручную распакован в `build/Release`, после чего модуль успешно загрузился. Проверена загрузка addon и его API, но **не** подключение к реальному Kafka-брокеру. `cpu-features@0.0.10` — опциональный ускоритель `ssh2`; он не находит компилятор C++ для `node-gyp`, поэтому явно запрещён (`allowScripts: false`), а `ssh2` работает без него. См. [`native-smoke.json`](../artifacts/g1/b37-v4.3.2/native/native-smoke.json) и [`kafka-prebuild-source.txt`](../artifacts/g1/b37-v4.3.2/native/kafka-prebuild-source.txt).
3. **Lock рабочего checkout репозитория исправлен.** Исходный `npm audit` давал 10 moderate (0 high/critical). В корневой `package.json` добавлены overrides `ajv=8.20.0`, `semver=7.8.6`, `glob=14.0.9`; устаревшие копии `ajv@8.13.0` и `semver@7.5.4`, которые npm оставил после первого прохода, заменены/удалены и `package-lock.json` синхронизирован. Результат: **`npm audit` — 0**, `npm ls ajv semver --all` — exit 0, затем повторно прошли `typecheck`, **25 unit** и **5 integration** тестов ([`repo-audit-after3.json`](../artifacts/g1/b37-v4.3.2/repository/repo-audit-after3.json), [`repo-regression-after-audit.log`](../artifacts/g1/b37-v4.3.2/repository/repo-regression-after-audit.log)). Это скан и локальные тесты, не заменяющие независимый security review. Исходный v4.3.1 архив получен и проверен (83/83 SHA-256), его Medusa patched-lock/audit/SBOM подтверждают нулевые записи; текущий рабочий checkout того же Medusa 2.25.0 также имеет audit 0.
4. **Временные Windows-сборки.** Valkey 8.0.14 получен из сторонней сборки `hostdb` (лицензия пакета PolyForm Noncommercial) исключительно для локального теста; в production-pin он не предлагается. Официальный Valkey 8.1.x — Linux-цель, как и в v4.3.1.
5. Исходный архив v4.3.1 не изменялся и сохранён как источник; на его основе выпущена отдельная редакция [v4.3.2](../artifacts/normative-v4.3.2/release/README_v4.3.2.md) с обновлёнными статусами B37, compatibility matrix, release gates, backlog, validation, ТЗ и Architecture Freeze. Этот отчёт входит в v4.3.2.

## 6. Решение и следующий шаг

**B37 закрыт по критериям G1 dependency gate:** в проверенном кандидате n8n дерево peer-зависимостей валидно, известные уязвимости по `npm audit` отсутствуют, SBOM строится, PostgreSQL-миграции и реальный workflow исполняются; Medusa 2.25.0 и мост проходят повторные проверки, включая запрет нативного checkout и внешний Redis-контур. Ранее подтверждённые v4.3.1 проверки Medusa (install/tree/SBOM/audit/migrations/health) не отменяются.

Следующий шаг — продолжение **G2-A**. Начатый foundation: `apps/core` (Java 21, Spring Boot 3.5.15, PostgreSQL 18.4), **20/20 интеграционных тестов PASS** по approval, credit lock, idempotent order/outbox, inbox, idempotency, synthetic ERP, last-unit stock и authorization grants. Полная приёмка G2 ещё не выполнена. Не начинать реальные транзакции 1С до прохождения G1-C и не считать этот отчёт production-приёмкой.

## 7. Состав доказательного пакета

```
AUTERRA_B37_Closure_Evidence_v4.3.2.zip
├── SUMMARY.json                              машинно-читаемая сводка всех фактов и хешей
├── SHA256SUMS                                контрольные суммы файлов
├── AUTERRA_B37_Closure_Report_v4.3.2.md      этот отчёт
├── n8n/
│   ├── package.json, package-lock.json       финальный strict lock кандидата
│   ├── npm-ls.json, npm-audit.json, sbom.cdx.json
│   ├── auterra-test-workflow-42.json
│   ├── execute42.out, import.log, ci.err, npm-install-scripts-blocked.txt
├── medusa/
│   ├── repo-typecheck.log, repo-tests-elevated.log, repo-audit.json
│   ├── medusa-migrate-noscripts.log
│   ├── lab-app-medusa-config.ts, lab-app-package.json, lab-app-tsconfig.json
│   ├── medusa-redis-lab.log, medusa-redis-probe.json
│   ├── valkey-run.out.log, valkey-run.err.log, medusa-redis-lab.err.log
└── scripts/
    ├── run-medusa-redis-probe.ps1
    ├── redis-probe.mjs, build-summary.cjs, lab-query.cjs
```

Контрольные суммы ключевых файлов приведены в [`SHA256SUMS`](../artifacts/g1/b37-v4.3.2/SHA256SUMS) и в `SUMMARY.json`.
