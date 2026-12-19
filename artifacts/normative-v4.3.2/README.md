# AUTERRA v4.3.2 — полный нормативный выпуск

**Статус: COMPLETE_NORMATIVE_RELEASE_WITH_EXPLICIT_LIMITS.** Выпуск собран из предоставленного пользователем
`AUTERRA_Design_and_G1_Remediation_v4.3.1.zip`: проверены все **83 записи SHA256SUMS**, расхождений 0.
Исходный архив не изменялся и вложен в `release/source-v4.3.1/`.

- Готовый комплект: [`release/`](release/README_v4.3.2.md)
- Машиночитаемый манифест: [`AUTERRA_v4.3.2_release_manifest.json`](AUTERRA_v4.3.2_release_manifest.json)
- Полный архив: [`AUTERRA_v4.3.2_full.zip`](AUTERRA_v4.3.2_full.zip) (создан рядом)

## Что обновлено относительно v4.3.1

| Документ | Изменение v4.3.2 |
|---|---|
| `AUTERRA_TZ_v4.3.2.md` | шапка/статус, раздел B37, встроенный G1 remediation report; весь унаследованный текст сохранён |
| `AUTERRA_Architecture_Freeze_v4.3.2.md` | §§71–75 сохранены, добавлен §76 «Обновление статуса v4.3.2» |
| `AUTERRA_resolution_registry_v4.3.2.json` | 37 записей; B37 → `REMEDIATED_IN_LAB_PENDING_PRODUCTION_ACCEPTANCE` + closure evidence |
| `AUTERRA_G1_Compatibility_Matrix_v4.3.2.json` | OS01 и OS02 → `LAB_PASS`; production_accepted остаётся false; counts пересчитаны |
| `AUTERRA_release_gates_v4.3.2.json` | G2 и G3 → `IN_PROGRESS`; G1 остаётся `PARTIAL_NOT_ACCEPTED`; G4–G8 `NOT_STARTED` |
| `AUTERRA_backlog_v4.3.2.json` | все 210 задач сохранены; добавлены статус B37 и фактический partial G2-A foundation; ни одна задача не помечена DONE без доказательств |
| `AUTERRA_design_validation_v4.3.2.json` | версия 4.3.2; все 13 контрольных количеств пересчитаны и совпадают; runtime-доказательства учитываются отдельно |
| `AUTERRA_G1_Remediation_Report_v4.3.2.md` | полностью обновлён: фактические результаты B37, аудита репозитория, native addons, G2-A |
| `AUTERRA_B37_Closure_Report_v4.3.2.md` | редакция 4, включён в выпуск |
| `AUTERRA_B37_Closure_Evidence_v4.3.2.zip` | 54 файла доказательств, обновлённый SHA-256 `63b574df3f73860078f936555b6d3e9544df33b13392080fe2df06e84fddc856` |
| `evidence-v4.3.1/` | исходные доказательства v4.3.1 сохранены для трассировки |
| `evidence-v4.3.2/` | распакованная копия новых доказательств |

Пересчитанная механическая валидация: findings 37, scenarios 173, tasks 210, algorithms 25, state_machines 53,
state_transitions 331, state_vectors 2455, api_operations 201, api_vectors 1778, fault_scenarios 62,
freeze_vectors 37, workflow_templates 31, integration_groups 38 — см. `release/VALIDATION_v4.3.2.txt`.
`release/SHA256SUMS` покрывает все 142 файла комплекта (сам файл контрольных сумм не хешируется).

## Фактически подтверждено в v4.3.2

- **B37 dependency gate закрыт в лаборатории.** n8n 2.50.16: строгий lock, `npm audit` 0, `npm ls --all` 0 проблем,
  CycloneDX SBOM 1639 компонентов/1640 связей, PostgreSQL 18.4: 388 миграций/194 таблицы, workflow `{"result":42}`
  со статусом success в БД. Medusa 2.25.0: audit 0, npm ls/SBOM/health PASS; репозиторий: audit 10→0,
  typecheck, 25/25 unit, 5/5 integration, нативный checkout 409.
- **Native addons:** sqlite3 (реальный SQL-запрос), isolated-vm (код вернул 42), @parcel/watcher, msgpackr-extract,
  оба Sentry native, oracledb, protobufjs, ssh2 и @confluentinc/kafka-javascript (официальный prebuilt, проверена
  загрузка). Опциональный cpu-features явно запрещён; подключение к Kafka-брокеру не проверялось.
- **G2-A foundation:** `apps/core` Java 21 / Spring Boot 3.5.15 / PostgreSQL 18.4, **19/19 интеграционных тестов PASS**.

## Что НЕ заявляется

- **G1 остаётся `PARTIAL_NOT_ACCEPTED`**, production acceptance не выдана.
- **G2 не принят полностью**, G3–G8 не приняты. G2-A — только частичный foundation; G3 — локальная регрессия.
- Нет тестовой 1С, сетевого оборудования/Wi-Fi/GPS, корпоративного Clefio, платёжных credentials и официального
  Linux-хоста для production Valkey/Redis. Эти внешние блокеры не обойдены.
- Точный исходный n8n lock из остановленной песочницы ChatGPT потерян; в v4.3.2 проверен заново собранный
  кандидат, а исходный падавший v4.3.1 lock сохранён в `evidence-v4.3.1/`.
- `npm audit` — точечный скан на 19.12.2026, не гарантия безопасности; независимый security signoff не проводился.
- Временный Valkey 8.0.14 — сторонняя Windows-сборка только для лаборатории, не production pin.

## Происхождение

`recovered/` и `baseline-v4.0/` — ранее восстановленные из публичного чата отчёты и baseline v4.0, оставлены как
вспомогательная трассировка. Нормативным источником v4.3.2 является полный проверенный архив v4.3.1 в `release/source-v4.3.1/`.
