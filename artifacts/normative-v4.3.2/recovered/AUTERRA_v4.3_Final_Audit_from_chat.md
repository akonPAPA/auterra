# AUTERRA v4.3 — финальный аудит G1 перед G2

Провёл практические проверки интеграций, повторную проверку целостности ТЗ, аудит зависимостей на уязвимости и аудит конфликтующих бизнес-логик.

**Обнаружено 37 замечаний, из которых 29 имеют приоритет P0 и 8 — P1.** Некоторые из них требуют изменения архитектурных контрактов до начала реализации соответствующих модулей.

При этом удалось реально запустить Medusa, n8n, Traccar, Valkey, проверить PostgreSQL, Keycloak, pgvector, PostGIS и восстановление базы через restic.

## 1. Итоговые документы

Все результаты сохранены. Исходное ТЗ v4.3 не перезаписано.

| Документ | Содержание |
|---|---|
| [AUTERRA_G1_Final_Audit_Package_v4.3.zip](https://drive.google.com/file/d/1815rvhililwRrKB1GOuiWNoQJlQhuk25/view) | Полный архив: отчёты, исходные журналы тестов, lock-файлы, SBOM и результаты security-аудита |
| [AUTERRA_v4.3_PreG2_Final_Audit.md](https://chatgpt.com/library?file_id=libfile_60684d035b808191b6d3302d52fb99ee&account_id=personal) | 37 найденных проблем, предлагаемые исправления и критерии приёмки |
| [AUTERRA_G1_Runtime_Final_v4.3.md](https://chatgpt.com/library?file_id=libfile_27149395d3bc8191b30ce652360de7e4&account_id=personal) | Фактические результаты runtime-тестирования |
| [AUTERRA_G1_Compatibility_Matrix_v4.3.json](https://chatgpt.com/library?file_id=libfile_f141fc58fb0c8191b92f65e947e81e96&account_id=personal) | Матрица совместимости всех 38 групп интеграций |
| [AUTERRA_v4.3_PreG2_Findings.json](https://chatgpt.com/library?file_id=libfile_55e62ecf5ddc8191999990557526a7e0&account_id=personal) | Машиночитаемый список замечаний для AI-агентов разработки |
| [AUTERRA_G1_SCA_Summary.json](https://chatgpt.com/library?file_id=libfile_87c6f32042248191aa8f5e69d7756a31&account_id=personal) | Результаты Software Composition Analysis |

Контрольные суммы архива и отчёта, загруженных в Google Drive, проверены.

## 2. Итоговое состояние G1

<card>
  <grid columns={3}>
    <grid-item>
      <caption>Группы интеграций</caption>
      <title size="2xl" tabularNums={true}>38</title>
    </grid-item>
    <grid-item>
      <caption>Лабораторные тесты пройдены</caption>
      <title size="2xl" color="success" tabularNums={true}>14</title>
    </grid-item>
    <grid-item>
      <caption>Замечания к ТЗ</caption>
      <title size="2xl" color="warning" tabularNums={true}>37</title>
    </grid-item>
  </grid>
  <divider/>
  {#each [{n:14,label:"Лабораторная проверка пройдена",c:"#16a34a"},{n:2,label:"Частичная проверка пройдена",c:"#84cc16"},{n:2,label:"Частичная проверка с ошибками",c:"#dc2626"},{n:12,label:"Заблокированы, включая R&D",c:"#f59e0b"},{n:2,label:"Не запускались",c:"#94a3b8"},{n:1,label:"Проверен только артефакт",c:"#60a5fa"},{n:4,label:"Опциональные, отключены",c:"#64748b"},{n:1,label:"Исключены из архитектуры",c:"#475569"}] as item}
    <row align="center">
      <box width="12px" height="12px" background={item.c} radius="sm"/>
      <box flex={1}><text size="sm">{item.label}</text></box>
      <text weight="medium" tabularNums={true}>{item.n}</text>
    </row>
    <box height={6} background="surface-tertiary" radius="full" clip={true}>
      <box width={`${item.n/38*100}%`} height="100%" background={item.c} radius="full"/>
    </box>
  {/each}
  <divider/>
  <row>
    <text weight="medium">Статус G1</text>
    <spacer/>
    <badge color="warning">PARTIAL — NOT ACCEPTED</badge>
  </row>
</card>

Лабораторная проверка означает успешное выполнение конкретного теста компонента, а не подтверждение его полной готовности к production.

## 3. Что удалось проверить на практике

| Компонент | Фактический результат | Статус |
|---|---|---|
| PostgreSQL 17.4 | 17 транзакционных тестов | <badge color="success">PASS</badge> |
| Keycloak 26.8.3 | 9 тестов авторизации | <badge color="success">PASS</badge> |
| Medusa 2.25.0 | Реальные миграции, PostgreSQL, Valkey, health check | <badge color="success">Runtime PASS</badge> |
| n8n 2.50.16 | Миграции, импорт и исполнение workflow | <badge color="success">Runtime PASS</badge> |
| Valkey 8.1.0 | Сборка исходного кода и выполнение задания BullMQ | <badge color="success">PASS</badge> |
| pgvector 0.8.0 | Установка расширения, HNSW-индекс, векторный поиск | <badge color="success">PASS</badge> |
| PostGIS 3.5.2 | Пространственный запрос `ST_DWithin` | <badge color="success">PASS</badge> |
| Traccar 6.9.0 | REST API и приём синтетической GPS-позиции | <badge color="success">PASS</badge> |
| restic 0.18.0 | Шифрованное резервирование и полное восстановление тестового PostgreSQL | <badge color="success">PASS</badge> |
| aiogram 3.22.0 | Обработка сообщения через Dispatcher с тестовым транспортом | <badge color="success">PASS</badge> |
| AdGuard Home | Запуск DNS-сервера и обработка запроса | <badge color="success">PASS</badge> |
| React Grid Layout | Сборка совместно с другими UI-библиотеками | <badge color="success">Build PASS</badge> |
| React Flow | Сборка общего frontend | <badge color="success">Build PASS</badge> |
| MapLibre GL JS | Сборка GIS-интерфейса | <badge color="success">Build PASS</badge> |
| Operant | Maven получил часть зависимостей, полная сборка не завершилась | <badge color="warning">BLOCKED</badge> |
| Нативная 1С | Синтетический адаптер проверен, реальной тестовой копии нет | <badge color="warning">BLOCKED</badge> |

### PostgreSQL — проверка конкурентной бизнес-логики

Особое внимание уделил операциям, которые могут приводить к финансовым потерям и повреждению данных.

| Тест | Результат |
|---|---|
| Два одновременных покупателя последнего товара | Один получает резерв |
| Конкурентные idempotency-запросы | Один сохраняет результат |
| Откат транзакции с Outbox | Событие не публикуется |
| Конкурентные Outbox workers | Получают разные задания |
| Повторная доставка Inbox | Один бизнес-эффект |
| Обнаружение deadlock | Получен PostgreSQL `40P01` |
| Упорядоченное получение блокировок | Тест пройден |
| Изоляция ролей и баз данных | Несанкционированный доступ отклонён |
| PostgreSQL RLS | Чужие записи недоступны |
| Устаревший worker lease | Fencing отклоняет операцию |
| Конкурентные возвраты денег | Лимит возврата не превышен |
| Конкурентные продажи в кредит | Кредитный лимит не превышен |
| Оплата раньше истечения резерва | Резерв защищён |
| Истечение раньше оплаты | Запускается reconciliation |
| Потеря ответа после синтетического native commit | Повторная мутация не происходит |
| Пропуск события в последовательности | Обработка откладывается до восстановления |
| Повторное использование pooled connection | Контекст RLS не передаётся другому пользователю |

Это проверки на реальном PostgreSQL с тестовыми данными. Они подтверждают применимость выбранных транзакционных механизмов, но ещё не подтверждают реализацию AUTERRA или нативное резервирование 1С.

PostgreSQL поддерживает необходимые для этой архитектуры row-level locks и `SKIP LOCKED`, однако последний предназначен для обработки очередей, а не для получения согласованного представления бизнес-данных. citeturn776099494search0turn776099494search3

---

## 4. Критическая находка: безопасность open-source зависимостей

Несмотря на успешные runtime-тесты, **Medusa и n8n пока нельзя утверждать для production на проверенных lock-файлах**.

Я запустил реальный `npm audit` по установленным зависимостям.

<card gap={3}>
  <title>Результаты Software Composition Analysis</title>
  <caption>Записи уязвимостей пакетов по данным npm audit</caption>
  <Chart content={{"chartType":"bar","xKey":"component","series":[{"dataKey":"critical","label":"Critical","color":"#b91c1c"},{"dataKey":"high","label":"High","color":"#ea580c"},{"dataKey":"moderate","label":"Moderate","color":"#eab308"},{"dataKey":"low","label":"Low","color":"#64748b"}],"data":[{"component":"n8n","critical":36,"high":28,"moderate":57,"low":2},{"component":"Medusa","critical":0,"high":1,"moderate":5,"low":0},{"component":"UI — до","critical":2,"high":0,"moderate":1,"low":0},{"component":"UI — после","critical":0,"high":0,"moderate":0,"low":0}]}}/>
  <table>
    <table-row>
      <table-cell>**Компонент**</table-cell>
      <table-cell>**Всего**</table-cell>
      <table-cell>**Статус**</table-cell>
    </table-row>
    <table-row>
      <table-cell>n8n</table-cell>
      <table-cell>123</table-cell>
      <table-cell><badge color="danger">BLOCKED</badge></table-cell>
    </table-row>
    <table-row>
      <table-cell>Medusa</table-cell>
      <table-cell>6</table-cell>
      <table-cell><badge color="danger">BLOCKED</badge></table-cell>
    </table-row>
    <table-row>
      <table-cell>Первоначальный UI</table-cell>
      <table-cell>3</table-cell>
      <table-cell><badge color="warning">Заменён кандидат</badge></table-cell>
    </table-row>
    <table-row>
      <table-cell>Обновлённый UI</table-cell>
      <table-cell>0</table-cell>
      <table-cell><badge color="success">Audit PASS</badge></table-cell>
    </table-row>
  </table>
  <caption>Количество записей пакетов, включая транзитивные зависимости. Это не количество уникальных CVE или доказанных эксплойтов AUTERRA.</caption>
</card>

### Что уже исправлено

| Библиотека | Первоначальная версия | Новый кандидат |
|---|---:|---:|
| ECharts | 6.0.0 | 6.1.0 |
| MapLibre GL JS | 5.10.0 | 5.24.2 |
| Vite | 7.2.2 | 7.3.8 |

После обновления:

- Установка зависимостей — **PASS**.
- Сборка frontend — **PASS**.
- Генерация CycloneDX SBOM — **PASS**.
- Повторный полный npm audit — **0 записей уязвимостей**.

Новый lock-файл включён в архив. Проверки браузерной безопасности и функциональности ещё понадобятся.

Для Medusa и n8n генерация полного SBOM также обнаружила несовместимые peer dependencies. Поэтому их исправление должно включать не только обновление пакетов, но и повторную проверку всей dependency tree.

---

# 5. Финальный аудит бизнес-логики v4.3

<grid columns={2}>
  <grid-item>
    <card gap={1}>
      <caption>P0 — критические замечания</caption>
      <title size="2xl" color="danger">29</title>
      <caption>Требуют закрытия перед утверждением зависимых технических контрактов</caption>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>P1 — функциональные замечания</caption>
      <title size="2xl" color="warning">8</title>
      <caption>Требуют закрытия перед активацией функций</caption>
    </card>
  </grid-item>
</grid>

Ниже наиболее существенные архитектурные конфликты.

## 5.1. Раздельные СУБД против атомарных транзакций

**Проблема:** если согласование операции находится в одной базе данных, а бизнес-команда выполняется в другой, невозможно гарантировать их атомарность обычной PostgreSQL-транзакцией.

Например, approval уже использован, но создание заказа завершилось ошибкой.

### Предлагаемое исправление

Сохранить раздельные базы для независимых систем, но критические транзакционные сущности Business Core разместить в одной Core DB с изолированными доменными схемами.

```mermaid
flowchart TD
    CORE[Spring Business Core]
    CORE --> TX[Transactional Boundary]

    subgraph DB[Core PostgreSQL Database]
        TX --> IAM[Authorization Fence]
        TX --> APR[Approvals]
        TX --> SALES[Sales and Orders]
        TX --> FIN[Financial Intents]
        TX --> OUT[Transactional Outbox]
        TX --> AUDIT[Audit]
    end

    CORE --> MEM[(AI Memory DB)]
    CORE --> ERP[1С ERP Database]
    CORE --> MED[(Medusa DB)]
    CORE --> N8N[(n8n DB)]
    CORE --> KC[(Keycloak DB)]
```

Раздельные базы остаются архитектурным принципом, но границы транзакций определяются бизнес-инвариантами, а не количеством модулей.

Это решение требует твоего утверждения, поскольку уточняет ранее согласованную схему разделения БД.

## 5.2. Outbox не гарантирует однократность внешней операции

**Проблема:** worker отправляет запрос в 1С. 1С успешно создаёт резерв, но соединение прерывается до получения ответа.

Повторный запрос без нативной идемпотентности может создать второй резерв.

```mermaid
flowchart TD
    A[Durable Command] --> B[External Operation READY]
    B --> C[IN_FLIGHT]
    C --> D[Native 1С Transaction]
    D --> E{Ответ получен?}
    E -->|Да| F[CONFIRMED]
    E -->|Нет| G[UNKNOWN]
    G --> H[RECONCILING by Operation UUID]
    H --> I{Результат подтверждён?}
    I -->|Выполнено| F
    I -->|Не выполнено| J[Safe Retry]
    I -->|Неизвестно| K[MANUAL_REVIEW]
```

Исправление предусматривает нативный журнал operation UUID, reconciliation, fencing и запрет слепого повторения экономически значимых операций.

## 5.3. Конфликт отмены оплаченного заказа

В v4.3 предусмотрены:

- Запрет автоматического освобождения оплаченного резерва.
- Возможность отмены оплаченного заказа.

Но без разделения оснований освобождения резерва эти правила конфликтуют.

Предлагается разделить:

| Операция | Правило |
|---|---|
| Автоматическое истечение | Не освобождает оплаченный или защищённый резерв |
| Отмена сотрудником | Проверка полномочий и основания |
| Отмена оплаченного заказа | Отдельный согласованный процесс возврата |
| Освобождение товара | Только подтверждённое действие 1С |
| Возврат денег | Отдельная финансовая операция |
| Неизвестный результат | Reconciliation |

---

## 5.4. Статус платежа недостаточно описывать одним enum

Пример:

Клиент частично оплатил заказ, затем оформил частичный возврат, после чего внёс дополнительную оплату.

Одновременно существуют несколько финансовых процессов. Один статус заказа не может корректно описывать все состояния.

Предлагается разделение:

- Payment attempts.
- Verified captures.
- Payment allocations.
- Pending refunds.
- Confirmed refunds.
- Chargebacks.
- Credit holds.
- Accounting postings.

Общий статус оплаты вычисляется из подтверждённых записей, а не изменяется произвольно.

## 5.5. Увольнение сотрудника против уже выполняющихся AI-команд

Недостаточно отозвать JWT-токен, VPN-сессию или запретить новый вход.

Если агент сотрудника уже запустил операцию, она может находиться в очереди.

Поэтому авторизация проверяется:

1. При получении запроса.
2. Перед сохранением бизнес-команды.
3. При выдаче разрешения на исполнение.
4. Перед отправкой внешней операции.
5. При возобновлении workflow.
6. При получении конфиденциального результата.

Отзыв полномочий должен блокировать новые разрешения на исполнение. Уже переданные внешней системе операции требуют отдельной сверки.

## 5.6. Clefio и обязательное сохранение корпоративной памяти

Обнаружился конфликт между двумя требованиями:

- Сотрудник свободно использует собственный Clefio и BYOK.
- Компания гарантированно контролирует корпоративные операции и сохраняет рабочую историю.

Для решения нужна явная граница:

| Режим Clefio | Доступ к AUTERRA | Политика |
|---|---|---|
| Personal | Нет | Личный контекст |
| Corporate Local | Да | Core управляет доступом и аудитом |
| Corporate Cloud | Условно | Только разрешённые категории данных |
| Corporate Agent | Да | Строгие tool permissions и RBAC |

Если текущий Clefio не способен гарантировать корпоративную синхронизацию и ограничения передачи данных, соответствующая возможность должна оставаться отключённой до интеграции.

## 5.7. Medusa против нативного резерва 1С

Проверка установленного исходного кода Medusa подтвердило, что штатный endpoint завершения корзины вызывает собственный `completeCartWorkflowId`.

Medusa автоматически создаёт reservations для купленных товаров. citeturn838330190search3

Поэтому требуется не просто интегрировать штатный checkout, а закрыть возможность его прямого вызова в обход AUTERRA Core.

```mermaid
flowchart LR
    CLIENT[Storefront] --> GATE[Core Checkout API]
    GATE --> ERP[1С Native Reserve]
    ERP --> GATE
    GATE --> PAY[Payment Adapter]
    GATE --> MED[Medusa Projection]
    CLIENT -. Запрещено .-> NATIVE[Native Medusa Checkout]
```

Негативный тест с отсутствующим API-ключом прошёл. Но обязательный тест обхода с действительным publishable key и готовым Core bridge ещё предстоит выполнить.

## 5.8. n8n: архитектура, лицензия и границы полномочий

n8n фактически запустился и выполнил workflow. Однако необходимо сохранить следующие ограничения:

- n8n не управляет бизнес-состояниями.
- n8n не имеет доступа к таблицам Core.
- n8n не выдаёт полномочия.
- n8n не получает произвольные команды от ИИ.
- Все защищённые действия вызываются через Core API.
- Пользовательские и AI-generated workflows проходят одинаковую валидацию.

Для внутренней автоматизации одной компании подходит модель self-hosted Community Edition. Но предоставление сторонним клиентам возможности самостоятельно конфигурировать workflows требует отдельной проверки коммерческой лицензии, даже если редактор скрыт за собственным UI или ИИ. citeturn326945774search0

---

## 6. Другие слепые зоны и необходимые исправления

Полное описание всех 37 замечаний находится в аудите. К ним также относятся:

| Область | Необходимое уточнение |
|---|---|
| Event ordering | Корректная последовательность событий для разных подписчиков |
| Idempotency | Разделение гостевых, пользовательских и системных идентификаторов |
| Цены | Точные правила приоритетов, акций, округления и согласования |
| Склад | Частичное резервирование и компенсационные операции |
| Инвентаризация | Одновременное перемещение и пересчёт товара |
| Кредитные лимиты | Учёт ещё не проведённых, но подтверждённых обязательств |
| KPI DSL | Строгая типизация, валюты, единицы измерения и ACL |
| Memory | Инвалидация векторного индекса при отзыве доступа |
| Backup | Согласованность восстановления независимых БД |
| GPS | Проверка источника, времени, привязки устройства и поздних событий |
| DLP | Повторная выдача разрешения после прерванного скачивания |
| Inference | Изоляция GPU OOM от транзакционной системы |
| Capability Registry | Запрет активации функции без проверенных зависимостей |
| Production Security | SBOM, vulnerability scanning, лицензии и точные версии |

## 7. Проверка целостности ТЗ

Дополнительно повторно проверил машиночитаемые спецификации v4.3.

| Проверка | Результат |
|---|---|
| 136 бизнес-сценариев | <badge color="success">PASS</badge> |
| 210 задач и их зависимости | <badge color="success">PASS</badge> |
| 198 API-контрактов | <badge color="success">PASS</badge> |
| 49 автоматов состояний | <badge color="success">PASS</badge> |
| 2 286 комбинаций состояний и действий | <badge color="success">Структурная проверка PASS</badge> |
| 1 760 API test vectors | <badge color="success">Ссылочная проверка PASS</badge> |
| 31 n8n workflow specification | <badge color="success">PASS</badge> |
| 25 формальных алгоритмов | <badge color="success">PASS</badge> |
| 29 исполняемых эталонных проверок | <badge color="success">29/29</badge> |
| 17 бизнес-политик | <badge color="warning">Требуют утверждения</badge> |
| Семантические конфликты | <badge color="danger">37 замечаний</badge> |

Структурная целостность документации подтверждена. Но структурная проверка и семантическая корректность — разные вещи.

---

## 8. Что объективно невозможно закрыть до получения доступа

С учётом твоих ответов сейчас отсутствует возможность выполнить следующие тесты.

| Компонент | Что необходимо |
|---|---|
| 1С ERP | Отдельная тестовая копия, конфигурация, административные права и разрешение на разработку расширения |
| RTX 5060 Ti / Qwen | Доступ к целевому GPU, точный model artifact и inference runtime |
| PRC | Реализация кодека и согласованные benchmark datasets |
| VPN / Wi-Fi / VLAN | Модели маршрутизатора, коммутатора и AP |
| Endpoint Security | Реальные корпоративные ноутбуки Windows/macOS |
| GPS | Модели трекеров, SIM, протокол передачи |
| Kaspi / Ozon / WB | Merchant API, разрешения, тестовые аккаунты |
| Telegram | Тестовый бот и выделенная группа |
| Clefio | Исходный код актуального приложения и тест корпоративного профиля |

Также остаются программные проверки, не требующие оборудования, но ещё не завершённые: сборка Operant, актуальные версии части зависимостей, Docling/PaddleOCR, ClamAV, pgBackRest и полный регрессионный аудит безопасности.

Их нельзя считать закрытыми.

# 9. Решение о переходе к G2

<card gap={3}>
  <row>
    <box flex={1}>
      <title>G2-A — Независимая разработка</title>
      <caption>Java/Spring skeleton, domain models, typed ports, synthetic adapters, транзакционный kernel</caption>
    </box>
    <badge color="success">Допустимо</badge>
  </row>
  <divider/>
  <row>
    <box flex={1}>
      <title>G2-B — Реальные ERP-операции</title>
      <caption>Резервирование, проведение документов и нативные транзакции 1С</caption>
    </box>
    <badge color="danger">Заблокировано</badge>
  </row>
  <divider/>
  <row>
    <box flex={1}>
      <title>Production Integration</title>
      <caption>Medusa, n8n, оборудование, внешние API и security acceptance</caption>
    </box>
    <badge color="danger">Не утверждено</badge>
  </row>
</card>

### Моя рекомендация

Перед полноценной реализацией G2 необходимо выпустить **AUTERRA v4.3.1 — Architecture & Business Logic Freeze**, в котором:

1. Устранить 37 замечаний текущего аудита.
2. Утвердить точные границы транзакций и владения БД.
3. Согласовать обновлённые автоматы состояний.
4. Закрепить проверенные и исправленные зависимости.
5. Формально утвердить условия активации каждой интеграции.
6. Разделить задачи, которые можно реализовывать независимо, и задачи, ожидающие внешних проверок.

Самостоятельно менять утверждённое ТЗ v4.3 я не стал: существенные архитектурные исправления оформлены отдельным предлагаемым дополнением.

**Итог: теперь у нас есть гораздо более надёжная доказательная база для разработки, но считать G1 полностью закрытым было бы технически неправильным. Особенно с учётом фактически обнаруженных проблем безопасности n8n и Medusa и отсутствия тестовой 1С.**