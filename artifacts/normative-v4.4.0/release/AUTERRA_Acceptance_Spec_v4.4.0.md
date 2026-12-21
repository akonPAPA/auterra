# AUTERRA Acceptance Spec v4.4.0 (D0.6 READY FOR IMPLEMENTATION)

Статус: **D0_ACCEPTANCE_READY**. Всего acceptance cases: **4370**. Это спецификация для имплементации: reference-оракулы PASS, продуктовые/RAdAC/унаследованные векторы остаются NOT_EXECUTED до появления кода; runtime acceptance не заявляется.

| Suite | Cases |
|---|---:|
| reference_oracle | 26 |
| state_transition | 2455 |
| api_contract | 1778 |
| fault_recovery | 62 |
| freeze_oracle | 37 |
| radac_adaptive_safety | 12 |

| Execution status | Cases |
|---|---:|
| REFERENCE_ORACLE_PASS | 26 |
| NOT_EXECUTED_IMPLEMENTATION_REQUIRED | 4332 |
| NOT_EXECUTED_PENDING_RADAC_IMPLEMENTATION | 12 |

Машиночитаемые кейсы находятся в `cases` JSON. Наследственные state-векторы нормализованы в `given/when/then`; API/fault/freeze/RAdAC кейсы имеют suite и executionStatus. Reference-оракулы проверяют только таблицы решений и не являются продуктом.
