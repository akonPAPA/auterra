# AUTERRA — рабочая реконструкция нормативного пакета v4.3.2

**Статус: INCOMPLETE / reconstructed working package.** Это не полный перевыпуск ТЗ v4.3.1.
Причина: документы `AUTERRA_TZ_v4.3.1.md`, `AUTERRA_Architecture_Freeze_v4.3.1.md`,
`AUTERRA_resolution_registry_v4.3.1.json`, `AUTERRA_backlog_v4.3.1.json`,
`AUTERRA_G1_Remediation_Report_v4.3.1.md`, `AUTERRA_design_validation_v4.3.1.json`
и исходный ZIP v4.3.1 находятся в приватном Google Drive/ChatGPT Library и в этой
среде недоступны. Присланные пользователем архивы — это v4.0 и v4.2, не v4.3.1.

Манифест `AUTERRA_v4.3.2_release_manifest.json` явно перечисляет отсутствующие входы,
статусы ворот G1–G8 и контрольные суммы всех приложенных файлов. Полный ТЗ и backlog
не подменяются выдуманной реконструкцией: ниже собраны только реально доступные
источники и подтверждённые дополнения.

## Содержимое

| Путь | Что это | Статус |
|---|---|---|
| `recovered/AUTERRA_v4.3_Report_from_chat.md` | опубликованный отчёт v4.3 из общего чата | восстановлено дословно из публичного share |
| `recovered/AUTERRA_v4.3_Final_Audit_from_chat.md` | финальный аудит G1 перед G2 (v4.3) | восстановлено дословно |
| `recovered/AUTERRA_v4.3.1_Final_Report_from_chat.md` | финальный отчёт v4.3.1: архитектура, 37 решений, статусы B01–B37 | восстановлено дословно (без приватных tool-output) |
| `baseline-v4.0/` | распакованный предоставленный `AUTERRA_Design_Package_v4.0.zip`: ТЗ, backlog, scenarios, state machines, API contracts, test vectors, release gates, G1 audit, G2–G8 gates | доступная нормативная база; **не** заменяет v4.3.1 |
| `AUTERRA_resolution_registry_v4.3.2.json` | 37 записей B01–B37: id, область, название, статус v4.3.1 и v4.3.2; B37 содержит ссылки на фактические доказательства | реконструкция оглавления/статусов, не детальные контракты |
| `AUTERRA_v4.3.2_release_manifest.json` | машинно-читаемый статус, отсутствующие входы, SHA-256, состояние ворот G1–G8, ветка/PR | создано |
| `../g1/AUTERRA_B37_Closure_Evidence_v4.3.2.zip` | 54 файла доказательств B37 v4.3.2, редакция 3 | создано |
| `../../docs/AUTERRA_B37_Closure_Report_v4.3.2.md` | отчёт B37, редакция 3 | создано |

## Ворота

- **G1:** PARTIAL. B37 dependency gate закрыт в лаборатории; внешние блокеры (тестовая 1С,
  сетевое оборудование, GPS, Clefio corporate, платежи, официальный production Valkey/Redis
  на Linux) не закрыты. Production acceptance не заявляется.
- **G2–G8:** не приняты. Текущий локальный commerce-выпуск — только частичная база для G3,
  не закрытие G3 и не замена Business Core (G2).
- Текущий PR: https://github.com/akonPAPA/auterra/pull/2

## Что нужно, чтобы дописать полный v4.3.2

Положить в рабочую папку или `Downloads` исходный `AUTERRA_Design_and_G1_Remediation_v4.3.1.zip`
либо перечисленные выше шесть файлов v4.3.1. После этого можно механически перенести
173 сценария, 201 API-контракт, 210 задач, 53 FSM, 2455/1778 тестовых векторов и
37 реестровых решений в единый выпуск v4.3.2 и обновить манифест до `COMPLETE`.
