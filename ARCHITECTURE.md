# Архитектура MoloFlow

Документ объясняет простым языком, как устроен проект **MoloFlow**, где что лежит и как проходят данные от интерфейса до базы и оффлайн-кэша.

---

## 1. Общая картина

MoloFlow — это мульти-арендная система управления предприятием на базе **Nuxt 4 + Vue 3 + Pinia + MongoDB**, которая умеет работать как:
- веб-приложение;
- десктоп-приложение (**Electron**);
- оффлайн-клиент (**Dexie / IndexedDB** с автоматической досинхронизацией изменений).

Ключевая идея: **каждое предприятие изолировано в своей отдельной базе MongoDB** вида `molo_ent_<enterpriseId>`.

---

## 2. Структура проекта

| Папка | За что отвечает |
| --- | --- |
| `stores/` | Pinia-сторы (единый кэш данных приложения в памяти клиента) |
| `app/layouts/` | Основные окна и экраны интерфейса (`Directory.vue`, `Workspace.vue`, `Modules.vue`, `MoloDBStudio.vue` и т.д.) |
| `app/components/` | Переиспользуемые компоненты UI (`CommandPalette.vue`, `MoloDocument.vue`, `MoloTable.vue`, `DirectorySuggestDropdown.vue`) |
| `app/composables/` | Бизнес-логика и хуки (`useMoloDb.ts`, `useDirectoryInterpolator.ts`, компилятор динамических модулей, оконный менеджер) |
| `app/utils/` | Чистые хелперы без Vue-реактивности (`directory/helpers.ts`, `plugins/templates.ts`, `offline/*`) |
| `app/plugins/` | Клиентские плагины Nuxt: перехват `$fetch` для оффлайна (`api.client.ts`), фоновая синхронизация (`offlineSync.client.ts`), проброс композаблов в динамические модули (`moduleComposables.client.ts`) |
| `server/api/` | HTTP API эндпоинты (авторизация, MoloDB, модули, файлы пространства, публикация в Gateway) |
| `server/utils/` | Серверная логика: работа с БД предприятия (`tenant/*`), движок MoloDB (`moloDb/*`), синхронизация справочников (`moloDb/directorySync.ts`), интеграция со шлюзом (`integrations/moloFlowGateway.ts`) |

---

## 3. Pinia-сторы (`stores/`)

Все окна и компоненты работают через общие сторы, чтобы не грузить одни и те же данные по 5 раз:

1. **`stores/appStore.ts`** — текущая сессия: выбранное предприятие (`enterpriseId`, `enterpriseData`), текущий пользователь (`currentUser`), его роль и права (`currentUserPermissions`, `hasPermission`), обновление доступа через `/api/enterprises/:id/me`.
2. **`stores/directoryStore.ts`** — единый стор справочников, отделов и сотрудников:
   - Хранит `departments`, `definitions`, `itemsBySlug` и время последней загрузки `loadedAt`.
   - Делает дедупликацию запросов (`inflight`) и кэширование (TTL 30 сек): при повторном открытии окна справочников или `Ctrl+K` данные показываются мгновенно, а устаревшие тихо обновляются в фоне.
   - Автоматически сбрасывает кэш при смене предприятия.
   - Предоставляет готовые вычисляемые свойства (`employees`, `allDepartments`, `departmentOptions`, `allConfigs`, `directoryTypes`, `allSlugs`) и CRUD-методы (`saveItem`, `deleteItem`, `saveDepartment`, `deleteDepartment`, `saveDefinition`), чтобы обновления сразу были видны во всём интерфейсе (`Directory.vue`, `CommandPalette.vue`, `useDirectoryInterpolator.ts`).
3. **`stores/workspaceStore.ts`** — дерево папок и документов, открытые вкладки, очередь автосохранения и оффлайн-черновиков в Dexie.
4. **`stores/modulesStore.ts`** — список динамических модулей предприятия, файлы выбранного модуля и маркетплейс публичных модулей.
5. **`stores/pluginsStore.ts`** — плагины, встраиваемые в слоты окон (`top-bar`, `floating-bottom-right` и др.). Шаблоны плагинов вынесены отдельно в `app/utils/plugins/templates.ts`.
6. **`stores/menuStore.ts`** — боковое меню и локации навигации с учётом роли.

---

## 4. Справочники и как они работают

### Где что хранится
- **Схемы справочников** (`directory_definitions`): какие поля есть у справочника, заголовки, алиасы и варианты для `select`-полей.
- **Отделы** (`directory_departments`): системный ключ (`key`, например `web_razrabotka`) и отображаемое название (`name`, например `Web-Разработка`).
- **Записи справочников** (`directory_items`): универсальные карточки для `departments` (сотрудники), `counterparties`, `bank_accounts`, `nomenclature`, `glossary` и любых пользовательских справочников. Плоские корневые поля: `title`, `code`, `description`, `directorySlug`, `departmentKey`; остальные поля лежат в `attributes` (например `attributes.birthDate`, `attributes.role`, `attributes.department`).

### Как устроена синхронизация
- Вся UI-логика разделена на:
  - `app/utils/directory/helpers.ts` — типы, `BASE_DIRECTORY_CONFIG`, транслитерация ключей (`normalizeKey`), форматирование дат/ссылок/картинок (`formatDate`, `getAttrValue`, `getItemImage`, `displayValue`).
  - `stores/directoryStore.ts` — загрузка, кэш и CRUD.
  - `app/layouts/company/enterprise/Directory.vue` — только интерфейс: таблица, фильтры, карточка просмотра и модальные окна.
- В документах (`MoloDocument.vue`, `MoloPrimaryDoc.vue`, `MoloTable.vue`, `Workspace.vue`) работает `useDirectoryInterpolator.ts` — он не ходит в базу отдельно, а читает из того же `directoryStore`.
- В быстром поиске по `Ctrl+K` (`CommandPalette.vue`) поиск по записям справочников тоже идёт через `directoryStore`.
- На сервере `server/utils/moloDb/directorySync.ts` при чтении/записи следит, чтобы `department` и `departmentKey` всегда совпадали, удаляет устаревшие дубли вроде `attributes.attributes`, и с TTL 60с подтягивает новые отделы и должности, добавленные через Telegram/Discord-бота.

---

## 5. Как работает MoloDB

`useMoloDb('<dbName>')` на фронтенде — единый клиент-прокси для работы с любой базой предприятия:
```text
useMoloDb('directories').departments.find(...)
  └─> POST /api/enterprises/:id/moloDb/directories/departments
        └─> server/utils/moloDb/store.ts -> runDbOp()
              ├─ системные БД ('directories', 'workspace', 'company')
              │    -> прямая маршрутизация в коллекции Mongoose (DirectoryItem, Department, WorkspaceDocument, ...)
              └─ пользовательские БД (например 'bot_db')
                   -> универсальная коллекция molo_records (данные лежат в поле data)
```

Если сервер шлюза (**MoloFlow Gateway**) или Python-бот обращается к БД:
- В **Pyodide** вызовы `db('directories').departments.afind(...)` идут напрямую в `executeGatewayMoloDbOp(...)` в памяти Node.js — даже без HTTP-запросов.
- В **нативном Python 3** клиент `moloflow_db.py` отправляет подписанный POST-запрос на шлюз `/api/v1/internal/molodb/:ent/:db/:col` (с заголовком `x-molo-db-token`).
- Так как и MoloFlow, и MoloFlow Gateway смотрят в одну и ту же MongoDB (`MONGODB_URI`), изменения из бота и из интерфейса MoloFlow работают с одними и теми же документами.

---

## 6. Оффлайн-режим (Dexie)

В `app/plugins/api.client.ts` глобальный `$fetch` обёрнут в `executeWithOfflineSupport()` (`app/utils/offline/offlineFetchHandler.ts`):
1. Когда сеть есть, запросы на чтение кэшируются в IndexedDB (`app/utils/offline/localMoloDb.ts` и `offlineDb.ts`).
2. Если сети нет или сервер недоступен:
   - Чтение отдаётся из локального IndexedDB.
   - Изменения (`insert`, `update`, `delete`, сохранение документов) складываются в очередь `outboxManager.ts`.
3. Когда связь появляется, `syncEngine.ts` отправляет накопленные операции на сервер (`/api/enterprises/:id/offline-sync` и обычные роуты) и рассылает событие `moloflow:offline-synced`.

---

## 7. Динамические модули, плагины и публикация в шлюз

- Пользователь пишет Vue / JS / TS / Python-модули в разделе разработки.
- Фронтенд компилирует `.vue`/`.ts` модули в `app/composables/compiler/useModuleCompiler.ts` (через `@vue/compiler-sfc`, с глобальными композаблами из `moduleComposables.client.ts`).
- Серверные эндпоинты и боты публикуются через `/api/enterprises/:id/moloEndpoints/.../publish` на внешний **MoloFlow Gateway** (развёрнут на Render: `https://moloflow-gateway.onrender.com`), URL которого задаётся в `MOLOFLOW_GATEWAY_URL`.
