# AUTERRA v4.3.1 — Formal Business Logic & Architecture Freeze

Выпустил обновлённое ТЗ, переработал архитектурные контракты, разобрал все 37 замечаний предыдущего аудита и провёл дополнительные практические проверки PostgreSQL, Medusa и n8n.

**Архитектуру можно использовать как основу для начала G2-A.** Однако полного закрытия G1 пока нет: n8n не прошёл проверку совместимости зависимостей после их обновления, несмотря на успешное исполнение тестового workflow.

## 1. Финальные документы

<card gap={3}>
  <row align="center">
    <icon name="archive" size="3xl" color="secondary"/>
    <box flex={1}>
      **Полный пакет AUTERRA v4.3.1**

      <caption>ТЗ, архитектура, бизнес-логика, алгоритмы, API, FSM, backlog, исходники проверок, lockfiles и результаты тестирования.</caption>
    </box>
  </row>
  <button block onClick={()=>GenUI.openUrl("https://drive.google.com/file/d/1Mnzz-CZ4V8qmcn0DSjBJ7grPY9LUz9GB/view?usp=drivesdk")}>Открыть ZIP-архив</button>
</card>

| Документ | Назначение |
|---|---|
| [AUTERRA_TZ_v4.3.1.md](https://chatgpt.com/library?file_id=libfile_6791cbb5015c8191bcd8a1ddd7bffd7b&account_id=personal) | Полное объединённое ТЗ |
| [AUTERRA_Architecture_Freeze_v4.3.1.md](https://chatgpt.com/library?file_id=libfile_73e95c83990481919d741ffd9c0a3768&account_id=personal) | Нормативная архитектура |
| [AUTERRA_resolution_registry_v4.3.1.json](https://chatgpt.com/library?file_id=libfile_a5b62a5134f0819196ff84ed0f56902b&account_id=personal) | Решения по всем 37 замечаниям |
| [AUTERRA_G1_Remediation_Report_v4.3.1.md](https://chatgpt.com/library?file_id=libfile_754d7b2665fc81918bd67c2a434a7a03&account_id=personal) | Фактические результаты тестирования |
| [AUTERRA_backlog_v4.3.1.json](https://chatgpt.com/library?file_id=libfile_24e9c559e3d881919c20b7d55bfc6f32&account_id=personal) | Обновлённые технические задачи |
| [AUTERRA_design_validation_v4.3.1.json](https://chatgpt.com/library?file_id=libfile_d755cf1479b881919eefa96fffc11ffa&account_id=personal) | Результаты структурной валидации ТЗ |
| [AUTERRA_Design_and_G1_Remediation_v4.3.1.zip](https://chatgpt.com/library?file_id=libfile_582e9958713881919d2d21e88511f928&account_id=personal) | Полный пакет с доказательствами |

Новая версия также загружена в [папку проекта Google Drive](https://drive.google.com/drive/u/1/folders/1ySyAtzNoW6DL420qhE5TJfQTPzg0oCTm). Контрольные суммы SHA-256 загруженных файлов совпадают с оригиналами. Предыдущие версии сохранены.

---

## 2. Объём изменений v4.3.1

<grid columns={3}>
  <grid-item>
    <card gap={1}>
      <caption>Замечания аудита</caption>
      <title size="2xl" color="success" tabularNums={true}>37/37</title>
      <caption>Получили конкретное решение</caption>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>Бизнес-сценарии</caption>
      <title size="2xl" tabularNums={true}>173</title>
      <caption>+37 новых сценариев</caption>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>Технические задачи</caption>
      <title size="2xl" tabularNums={true}>210</title>
      <caption>Дополнены критериями приёмки</caption>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>Формальные алгоритмы</caption>
      <title size="2xl">25</title>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>API-контракты</caption>
      <title size="2xl">201</title>
    </card>
  </grid-item>
  <grid-item>
    <card gap={1}>
      <caption>Интеграционные группы</caption>
      <title size="2xl">38</title>
    </card>
  </grid-item>
</grid>

| Компонент ТЗ | v4.3 | v4.3.1 |
|---|---:|---:|
| Бизнес-сценарии | 136 | 173 |
| API-операции | 198 | 201 |
| Конечные автоматы состояний | 49 | 53 |
| Правила переходов состояний | 311 | 331 |
| Тестовые векторы FSM | 2 286 | 2 455 |
| Тестовые векторы API | 1 760 | 1 778 |
| Сценарии отказов | 62 | 62 |
| Спецификации n8n workflows | 31 | 31 |
| Формальные алгоритмы | 25 | 25 |
| Технические задачи | 210 | 210 |
| Контролируемые отложенные возможности | 29 | 29 |

Тестовые векторы — это спецификации будущих тестов, а не отчёт об их успешном исполнении.

---

## 3. Исправление уязвимостей Medusa и n8n

Проверки проводились на реально установленных npm-пакетах с использованием PostgreSQL 17.4.

<card gap={3}>
  <title>Результаты сканирования зависимостей</title>
  <caption>Количество записей об уязвимых npm-пакетах</caption>
  <text weight="medium">Medusa</text>
  <row>
    <caption>До</caption>
    <box flex={1}><box background="#dc6060" height={22} radius="sm" width="100%"/></box>
    **6**
  </row>
  <row>
    <caption>После</caption>
    <box flex={1}/>
    <text color="success" weight="medium">0</text>
  </row>
  <divider/>
  <text weight="medium">n8n</text>
  <row>
    <caption>До</caption>
    <box flex={1}><box background="#dc6060" height={22} radius="sm" width="100%"/></box>
    **123**
  </row>
  <row>
    <caption>После</caption>
    <box flex={1}/>
    <text color="success" weight="medium">0</text>
  </row>
</card>

### Фактическое тестирование

| Проверка | Medusa 2.25.0 | n8n 2.50.16 |
|---|---|---|
| Критические записи после исправления | <badge color="success">0</badge> | <badge color="success">0</badge> |
| High severity после исправления | <badge color="success">0</badge> | <badge color="success">0</badge> |
| npm audit | <badge color="success">PASS</badge> | <badge color="success">PASS</badge> |
| Установка зависимостей | <badge color="success">PASS</badge> | <badge color="success">PASS</badge> |
| Совместимость дерева зависимостей | <badge color="success">PASS</badge> | <badge color="danger">FAIL</badge> |
| Генерация SBOM | <badge color="success">PASS</badge> | <badge color="danger">FAIL</badge> |
| Подключение PostgreSQL | <badge color="success">PASS</badge> | <badge color="success">PASS</badge> |
| Миграции БД | <badge color="success">PASS</badge> | <badge color="success">PASS</badge> |
| Исполнение тестовой операции | <badge color="success">PASS</badge> | <badge color="success">PASS</badge> |
| Production acceptance | <badge color="warning">Pending</badge> | <badge color="danger">Blocked</badge> |

### Medusa

Зафиксированы следующие версии зависимостей:

- AJV 8.20.0;
- Semver 7.8.6;
- TAR 8.1.10;
- TypeScript 6.0.3 для инструментов сборки.

Medusa успешно прошла миграции и запустила сервер с рабочим health-check.

Остаётся проверить исправленную сборку совместно с Valkey и собственным AUTERRA Bridge, включая запрет обхода Core через нативный checkout.

### n8n

Обновлены транзитивные зависимости посредством 22 правил `overrides`.

Реальный тестовый workflow был импортирован, сохранён в PostgreSQL и успешно исполнен с результатом `42`.

Но обнаружились несовместимые peer-зависимости, связанные с LangChain, OpenAI, OpenTelemetry, Sentry и рядом других библиотек.

**Поэтому B37 пока нельзя обозначить полностью закрытым.** Нулевой результат npm audit не является достаточным доказательством безопасности и стабильности всей системы.

Чтобы n8n не блокировал разработку компании, необходимые критические автоматизации будут иметь собственный путь исполнения через Core Outbox Workers.

---

# 4. Окончательная архитектура AUTERRA

```mermaid
flowchart TD
    CEO[CEO Dashboard]
    STAFF[Staff Dashboard]
    CLEFIO[Clefio Desktop]
    WEB[Public Store]
    VPN[Private VPN]
    CF[Cloudflare Tunnel]

    CEO --> VPN
    STAFF --> VPN
    CLEFIO --> VPN
    WEB --> CF

    VPN --> IAM[Keycloak IAM]
    IAM --> CORE[AUTERRA Business Core]
    CF --> MEDUSA[Medusa Commerce]
    MEDUSA --> CORE

    CORE --> AUTHZ[RBAC / ABAC / Policy Engine]
    CORE --> ERP[1C ERP Adapter]
    CORE --> BRAIN[Corporate Brain]
    CORE --> OUTBOX[Transactional Outbox]
    CORE --> CRM[CRM and Business Modules]

    ERP --> ONEC[(1C Database)]
    CORE --> PG[(Transactional Core PostgreSQL)]
    BRAIN --> MEMORY[(AI Memory Database)]
    BRAIN --> QWEN[Local Qwen Inference]

    OUTBOX --> WORKER[Core Workers]
    OUTBOX --> N8N[n8n Workflow Engine]
    WORKER --> TG[Telegram]
    WORKER --> GPS[Traccar GIS]
    GPS --> TRACKERS[GPS Trackers]

    MEDUSA --> MDB[(Medusa DB)]
    IAM --> IDB[(IAM DB)]
    N8N --> NDB[(Workflow DB)]
```

## Основные архитектурные решения

| Уровень | Решение |
|---|---|
| Business Core | Java/Spring, модульный монолит |
| ERP | Существующая 1С и собственный адаптер |
| Интернет-магазин | Medusa v2 + AUTERRA Bridge |
| IAM | Keycloak + собственная бизнес-авторизация |
| AI orchestration | Собственный Corporate Brain |
| AI memory | Изолированная PostgreSQL + pgvector |
| Inference | Отдельный локальный процесс |
| Автоматизации | Core Workers + n8n |
| GIS | Traccar + собственная интеграция в Dashboard |
| Сеть | Private VPN, VLAN, Zero Trust |
| Публичный доступ | Cloudflare Tunnel |
| Рабочие агенты | Clefio Desktop |
| Инфраструктура | Один Ubuntu-сервер с изолированными сервисами |

Принципиально важно: **Corporate Brain не управляет backend напрямую. Backend управляет Corporate Brain, его полномочиями и разрешёнными инструментами.**

---

# 5. Утверждённые границы СУБД

Решено не создавать отдельную физическую базу для каждого внутреннего бизнес-модуля. Это усложнило бы атомарные транзакции, consistency и контроль доступа.

Вместо этого используется отдельная транзакционная БД Core с изолированными схемами.

| Физическая БД | Владелец | Назначение |
|---|---|---|
| `auterra_core` | Business Core | CRM, продажи, финансы, approvals, задачи, RBAC, outbox |
| `auterra_memory` | Corporate Brain | Документы, память, разговоры, embeddings |
| `auterra_iam` | Keycloak | Identity, аутентификация, сессии |
| `auterra_commerce` | Medusa | Каталог, корзины, commerce projections |
| `auterra_workflows` | n8n | Workflow definitions и executions |
| `auterra_gis` | Traccar | GPS-телеметрия |
| Существующая БД 1С | 1С | Авторитетные остатки, резервы, ERP-документы |

Внутри `auterra_core`:

```text
auterra_core
├── access
├── crm
├── catalog
├── sales
├── inventory
├── payments
├── finance
├── procurement
├── warehouse
├── logistics
├── tasks
├── approvals
├── integration
├── analytics
└── audit
```

Каждый модуль владеет своими таблицами и репозиториями. Прямой доступ к репозиторию другого модуля запрещён архитектурными тестами.

---

## 6. Транзакционная модель

Утверждены пять этапов обработки операций.

| Этап | Ответственность |
|---|---|
| T0 | AuthN, проверка устройства и идентификация пользователя |
| T1 | AuthZ, потребление approval, локальная транзакция, запись intent и outbox |
| T2 | Асинхронная доставка события и durable inbox |
| T3 | Авторизация внешнего вызова, фиксация разрешения и выполнение I/O |
| T4 | Reconciliation, подтверждение результата и обновление бизнес-состояния |

```mermaid
flowchart TD
    A[Command Received] --> B[AuthN / AuthZ]
    B --> C[Begin PostgreSQL Transaction]
    C --> D[Lock Epoch and Business Resources]
    D --> E[Consume Approval]
    E --> F[Persist Command / Intent / Outbox]
    F --> G[Commit]
    G --> H[Worker Claims Intent]
    H --> I[Recheck Permission]
    I --> J[Persist IN_FLIGHT]
    J --> K[External API Call]
    K --> L{Authoritative Result?}
    L -->|Confirmed| M[Commit Confirmed State]
    L -->|Rejected| N[Definitive Rejection]
    L -->|Timeout| O[UNKNOWN]
    O --> P[Reconciliation]
    P --> L
```

### Конкурентность и защита от deadlock

Зафиксированы:

- Детерминированный порядок получения блокировок.
- Optimistic locking и проверка версии агрегатов.
- Row-level locks для финансовых и складских инвариантов.
- Ограниченное повторение транзакций при deadlock и serialization failure.
- `SKIP LOCKED` только для обработки очередей.
- Idempotency keys для команд.
- Transactional Outbox и Inbox.
- Fencing tokens.
- Lease management.
- Reconciliation при неопределённых результатах.
- Раздельные connection pools.
- Запрет сетевых запросов внутри длительных DB-транзакций.
- Запрет распределённых XA-транзакций между сервисами.

### Реально исполненные проверки PostgreSQL

<card gap={2}>
  {#each [
    "Rollback возвращает approval в неиспользованное состояние.",
    "Два конкурентных запроса не могут использовать один approval.",
    "Два заказа по 70 не превышают кредитный лимит 100.",
    "Устаревший authorization epoch блокирует изменение."
  ] as test}
    <row align="start">
      <icon name="check-circle-filled" color="success"/>
      <box flex={1}>{test}</box>
      <badge color="success">PASS</badge>
    </row>
  {/each}
</card>

Эти четыре проверки выполнены на реальном PostgreSQL с синтетическими данными и таблицами. Дополнительно исполнен 31 тест формальных reference-алгоритмов.

Это ещё не заменяет integration testing будущего Business Core.

---

# 7. Решения по всем 37 замечаниям

## Транзакции, ERP и финансы

| ID | Исправление | Статус проекта |
|---|---|---|
| B01 | Обработка неизвестного результата внешней операции | <badge color="success">Определено</badge> |
| B02 | Атомарное потребление approval и создание intent | <badge color="success">Проверено в БД</badge> |
| B03 | Отзыв полномочий и authorization fencing | <badge color="success">Частично проверено</badge> |
| B04 | Изолированные idempotency keys | <badge color="success">Определено</badge> |
| B05 | Event sequencing и восстановление пропущенных событий | <badge color="success">Определено</badge> |
| B06 | Версионирование и восстановление источника 1С | <badge color="success">Определено</badge> |
| B07 | Неопределённые состояния резерва | <badge color="success">Определено</badge> |
| B08 | Отмена оплаченных заказов | <badge color="success">Определено</badge> |
| B09 | Разделение исполнения заказа и финансового закрытия | <badge color="success">Определено</badge> |
| B10 | Частичный резерв и согласие клиента | <badge color="success">Определено</badge> |
| B11 | Независимые платежи, возвраты и chargebacks | <badge color="success">Определено</badge> |
| B12 | Конкурентный контроль кредитных лимитов | <badge color="success">Проверено в БД</badge> |
| B13 | Финансовые allocations и возвраты | <badge color="success">Определено</badge> |
| B14 | Приоритеты цен, скидок, налогов и округлений | <badge color="success">Определено</badge> |
| B15 | Складская инвентаризация и движения | <badge color="success">Определено</badge> |
| B16 | Прогнозирование спроса и закупки | <badge color="success">Определено</badge> |

## AI, память и автоматизации

| ID | Исправление | Статус проекта |
|---|---|---|
| B17 | AI Tool Authorization, budgets и защита от циклов | <badge color="success">Определено</badge> |
| B18 | ACL для векторного поиска и AI memory | <badge color="success">Определено</badge> |
| B19 | Clefio BYOK и обязательная синхронизация рабочих сессий | <badge color="success">Определено</badge> |
| B20 | Безопасный типизированный KPI DSL | <badge color="success">Определено</badge> |
| B21 | Контроль n8n workflows и сетевых полномочий | <badge color="success">Определено</badge> |
| B22 | Telegram dispatch и проверка получателей | <badge color="success">Определено</badge> |

## Безопасность, инфраструктура и интеграции

| ID | Исправление | Статус проекта |
|---|---|---|
| B23 | GPS sequencing, идентификация и проверка времени | <badge color="success">Определено</badge> |
| B24 | VPN, Zero Trust, Cloudflare и сетевая изоляция | <badge color="success">Определено</badge> |
| B25 | DLP, одноразовые экспортные токены и ограничения выгрузки | <badge color="success">Определено</badge> |
| B26 | Миграция 1С и переключение источника данных | <badge color="success">Определено</badge> |
| B27 | Backup, Restore и Disaster Recovery | <badge color="success">Определено</badge> |
| B28 | Capability Activation Gates | <badge color="success">Определено</badge> |
| B29 | Изоляция inference от бизнес-процессов | <badge color="success">Определено</badge> |
| B30 | Конфиденциальность рабочих коммуникаций | <badge color="success">Определено</badge> |
| B31 | Физические границы СУБД | <badge color="success">Определено</badge> |
| B32 | SBOM, лицензирование и воспроизводимые сборки | <badge color="success">Определено</badge> |
| B33 | Исключение обхода Core через Medusa | <badge color="success">Определено</badge> |
| B34 | Traccar sessions и GIS Authorization | <badge color="success">Определено</badge> |
| B35 | Webhook signatures и API/event contracts | <badge color="success">Определено</badge> |
| B36 | Управление ноутбуками и endpoint security | <badge color="success">Определено</badge> |
| B37 | Уязвимости и совместимость зависимостей | <badge color="warning">Частично устранено</badge> |

Для каждого замечания в реестре заданы соответствующие алгоритмы, сценарии, API, технические задачи и критерии приёмки.

---

# 8. Можно ли начинать G2?

<card gap={3}>
  <row>
    <box flex={1}>
      **G2-A — разработка фундаментальной архитектуры**

      <caption>Core, IAM, AuthZ, PostgreSQL, транзакции, CRM, Outbox, синтетический ERP-адаптер.</caption>
    </box>
    <badge color="success">GO</badge>
  </row>
  <divider/>
  <row>
    <box flex={1}>
      **G2-B — реальные транзакции 1С**

      <caption>Создание резервов, складские движения и реальные финансовые документы.</caption>
    </box>
    <badge color="danger">NO-GO</badge>
  </row>
  <divider/>
  <row>
    <box flex={1}>
      **G3 — Production Commerce**
    </box>
    <badge color="warning">Conditional</badge>
  </row>
  <divider/>
  <row>
    <box flex={1}>
      **G5 — Production n8n**
    </box>
    <badge color="danger">Blocked</badge>
  </row>
</card>

Оставшиеся ограничения относятся прежде всего к фактическим внешним проверкам:

1. Тестовая копия настоящей 1С.
2. Совместимая и полностью проверенная сборка n8n.
3. Целевое сетевое оборудование и рабочие ноутбуки.
4. Реальные GPS-трекеры.
5. Проверка корпоративного режима Clefio.
6. Платёжные интеграции.
7. Подтверждение значений коммерческих и финансовых политик.

SQL-миграции, OpenAPI YAML, исполняемые production workflows и PRC benchmark suite оставлены для этапов реализации, как было ранее согласовано.

## Итог

**AUTERRA v4.3.1 — это зафиксированная проектная основа для разработки, но не акт production-приёмки.**

Известные архитектурные конфликты получили конкретные решения. Неизвестные внешние возможности оформлены как контролируемые блокировки с условиями активации, а не как неявные предположения разработчиков.

Следующий рациональный шаг — **начало G2-A: реализация Business Core, IAM, СУБД, транзакционного двигателя и синтетического ERP-адаптера строго по v4.3.1**, параллельно с окончательным закрытием оставшихся интеграционных проверок G1.