# AUTERRA v4.3.2

Редакция 19.12.2026. Наследует полный v4.3.1 (ТЗ, 37 решений, 173 сценария, 210 задач, 53 FSM, 201 API-контракт, 31 workflow-шаблон, 38 интеграционных групп).

Изменения v4.3.2:
- B37 dependency gate закрыт в лаборатории: n8n 2.50.16 strict lock, npm audit 0, npm ls 0 проблем, CycloneDX SBOM, PostgreSQL 18.4 migrations/runtime result 42; Medusa 2.25.0 LAB_PASS; рабочий репозиторий audit 0; native addons проверены с явными оговорками.
- G2-A foundation: Java 21/Spring Boot 3.5.15/PostgreSQL 18.4 модуль apps/core, 20/20 интеграционных тестов PASS; полная приёмка G2 не заявляется.
- Статусы B01–B37, compatibility matrix, release gates, backlog metadata, design validation обновлены; доказательства — AUTERRA_B37_Closure_Report_v4.3.2.md и AUTERRA_B37_Closure_Evidence_v4.3.2.zip.

Порядок чтения: AUTERRA_TZ_v4.3.2.md; AUTERRA_Architecture_Freeze_v4.3.2.md; AUTERRA_resolution_registry_v4.3.2.json; AUTERRA_G1_Remediation_Report_v4.3.2.md; остальные JSON контракты. SHA256SUMS проверяет содержимое. G1 PARTIAL_NOT_ACCEPTED; production use не разрешён.
