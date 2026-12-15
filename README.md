<div align="center">

<img src="./public/logo.ico" alt="MoloFlow Logo" width="128" height="128" />

# MoloFlow

**Современный аналог 1С:Предприятие на базе Vue, TypeScript и Python**
*Учёт, первичка, справочники, свой Конфигуратор и базы данных — в браузере и на десктопе*

[![Version](https://img.shields.io/badge/version-2.0.5-0ea5e9?style=flat-square)](./package.json)
[![Nuxt](https://img.shields.io/badge/Nuxt-4.4-00DC82?style=flat-square&logo=nuxt.js&logoColor=white)](https://nuxt.com)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D?style=flat-square&logo=vue.js&logoColor=white)](https://vuejs.org)
[![Electron](https://img.shields.io/badge/Electron-39-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org)
[![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=flat-square&logo=mongodb&logoColor=white)](https://www.mongodb.com)
[![Tests](https://img.shields.io/badge/Security_Tests-Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white)](./tests/security.test.ts)

[Что такое MoloFlow](#что-такое-moloflow) · [Возможности](#-возможности-платформы) · [Безопасность](#-безопасность-и-доступ) · [Архитектура](#-как-всё-устроено) · [Запуск](#-быстрый-старт)
</div>

---

## Что такое MoloFlow

**MoloFlow** — это платформа автоматизации бизнеса и учёта, созданная как современная альтернатива **1С:Предприятие**.

Вместо закрытого проприетарного стека, тяжеловесных форм и встроенного языка 1С здесь используется привычный веб-стек (**Vue 3, TypeScript, JavaScript, Python**) и быстрый оконный интерфейс с поиском по `Ctrl + K`.

- **Для бухгалтера и управляющего** — готовые справочники, первичные документы (`ТОРГ-12`, `ТОРГ-2`, `ТОРГ-16`, счета, акты), встроенные редакторы таблиц и документов, работа в вебе, десктопе (Windows) и даже без интернета.
- **Для разработчика / внедренца** — встроенный **Конфигуратор** (Monaco Editor), визуальный конструктор баз данных **MoloDB Studio**, система расширений (плагинов) и публикация внешних API / Telegram-ботов.
- **Для бизнеса** — каждая организация хранится в отдельной изолированной базе MongoDB (`molo_ent_<id>`), данные компаний не пересекаются.

---

## ✨ Возможности платформы

<table>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="./app/assets/icons/word.svg" width="22" align="absmiddle" /> <img src="./app/assets/icons/excel.svg" width="22" align="absmiddle" /> Первичка, документы и таблицы</h3>
      <ul>
        <li><b>Первичные документы</b>: Счёт на оплату, Акт оказания услуг, ТОРГ-2, ТОРГ-12, ТОРГ-16 с автоподстановкой реквизитов из справочников.</li>
        <li><b>Встроенный Excel</b> (Univer Sheets): формулы, импорт из внешних API/CSV, синхронизация с Google Sheets.</li>
        <li><b>Встроенный Word</b> (TipTap) и просмотр PDF, импорт/экспорт <code>.docx</code>.</li>
        <li><b>Рабочее пространство</b>: папки по отраслевым шаблонам (торговля, стройка, производство, услуги, IT) и история версий документов.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3><img src="./public/default-module.png" width="22" align="absmiddle" /> Справочники и управление компанией</h3>
      <ul>
        <li><b>Базовые справочники</b>: Сотрудники, Отделы, Контрагенты, Номенклатура, Глоссарий.</li>
        <li><b>Конструктор справочников</b>: создание любых своих справочников с нужными полями прямо из интерфейса.</li>
        <li><b>MoloDB Studio</b>: конструктор собственных баз и коллекций предприятия (аналог регистров и таблиц конфигурации).</li>
        <li><b>Быстрый поиск (<code>Ctrl + K</code>)</b>: мгновенный переход к любому документу, сотруднику, контрагенту или модулю.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>
        <img src="./public/vue.png" width="20" align="absmiddle" />
        <img src="./public/ts.png" width="20" align="absmiddle" />
        <img src="./public/js.png" width="20" align="absmiddle" />
        <img src="./public/py.svg" width="20" align="absmiddle" />
        Конфигуратор: модули, расширения и боты
      </h3>
      <ul>
        <li><b>Встроенная IDE (Monaco Editor)</b> — пишите свои модули учёта на <code>Vue</code>, <code>TS</code>, <code>JS</code> или <code>Python</code> и привязывайте их к меню.</li>
        <li><b>Плагины (расширения)</b> — дорабатывайте стандартные окна (добавляйте кнопки, панели, обработчики) без правки ядра платформы.</li>
        <li><b>Python в браузере (Pyodide) и на сервере</b> — скрипты и боты напрямую работают с базой компании через <code>db('...').collection(...)</code>.</li>
        <li><b>MoloFlow Gateway</b> — публикация HTTP-эндпоинтов и Telegram/Discord-ботов предприятия в один клик.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3><img src="./public/lock.svg" width="22" align="absmiddle" /> Оффлайн, права и резервные копии</h3>
      <ul>
        <li><b>Работа без интернета</b>: данные кэшируются в IndexedDB (Dexie), изменения копятся в очереди и сами улетают на сервер при появлении сети.</li>
        <li><b>Роли сотрудников</b>: Администратор, Управляющий, Бухгалтер, Программист, Сотрудник, Наблюдатель.</li>
        <li><b>Выгрузка базы предприятия</b>: полный экспорт организации в ZIP-архив (реквизиты, справочники, модули, документы).</li>
        <li><b>Десктоп-клиент</b>: сборка под Windows на Electron с автообновлением.</li>
      </ul>
    </td>
  </tr>
</table>

---

## 🔒 Безопасность и доступ

| Уровень | Как защищено |
| --- | --- |
| **Вход и 2FA** | Пароль (`bcrypt`) + обязательный Google Authenticator (TOTP с коррекцией часов по MongoDB) + подписанный challenge-токен между шагами входа + защита от перебора (rate limit). |
| **Сессии и JWT** | Система сама генерирует 512-битный мастер-ключ в MongoDB (`molo_settings`), выводит отдельные ключи через HKDF-SHA256 под каждый тип токена и ведёт серверный журнал сессий (`user_sessions`) с мгновенным отзывом при выходе. |
| **Глобальный контроль API** | Middleware [`server/middleware/02.auth.ts`](./server/middleware/02.auth.ts) по умолчанию закрывает все `/api/*` без валидной сессии; каждый обработчик дополнительно проверяет доступ и роль в конкретном предприятии. |
| **Изоляция компаний** | У каждой организации своя БД (`molo_ent_<id>`). Роли внутри предприятия действуют только в рамках этой компании и не дают доступа к чужим базам. |
| **Изоляция модулей и прокси** | JS/TS-модули запускаются в изолированном `vm.createContext` без `eval`/`new Function` и с таймаутом; Python-раннер не получает секреты сервера; `npm install` идёт с `--ignore-scripts`; HTTP-прокси защищены от SSRF и XSS (`CSP sandbox`). |

---

## 🏗 Как всё устроено

```mermaid
flowchart LR
    UI["Клиент MoloFlow<br/>Браузер / Electron + Оффлайн-кэш (Dexie)"]
    Auth["02.auth.ts<br/>Сессия (httpOnly) + Rate Limit"]
    Server["Сервер Nuxt 4 / Nitro<br/>API · MoloDB · Конфигуратор · Песочница"]
    CoreDB[("Общая БД MongoDB<br/>Пользователи · Реестр фирм · Сессии")]
    CompanyDB[("База предприятия molo_ent_<id><br/>Документы · Справочники · Модули · Плагины")]
    GW["MoloFlow Gateway<br/>Внешние API и боты"]

    UI --> Auth
    Auth --> Server
    Server --> CoreDB
    Server --> CompanyDB
    Server --> GW
```

Подробная техническая документация по сторам, MoloDB, справочникам и оффлайн-синхронизации — в [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 🛠 Стек технологий

| Часть | Технологии |
| --- | --- |
| **Интерфейс** | Nuxt 4, Vue 3, TypeScript, Pinia, VueUse, SCSS |
| **Документы и IDE** | Univer Sheets (Excel), TipTap (Word), Monaco Editor, PDF.js, pdf-lib, docx, mammoth, xlsx |
| **Сервер и БД** | Nitro (Node.js ≥ 20), H3, Mongoose / MongoDB, bcrypt, jsonwebtoken, otplib |
| **Оффлайн и десктоп** | Dexie (IndexedDB), Electron 39, Electron Forge |
| **Исполнение модулей и тесты** | Pyodide (Python 3.12), Node VM Sandbox, Vitest |

---

## 🚀 Быстрый старт

### Требования
- **Node.js** `>= 20`
- **MongoDB** (локально или MongoDB Atlas)

### 1. Установка

```bash
npm install
```

### 2. Конфигурация (`.env`)

Создайте `.env` в корне проекта:

```env
# Строка подключения к MongoDB (обязательно)
MONGODB_URI=mongodb://127.0.0.1:27017/MoloFlowDB

# Опционально: дополнительный ключ-соль для JWT (минимум 32 случайных символа).
# Если не указывать — платформа сама сгенерирует 512-битный системный ключ в MongoDB.
# JWT_SECRET=<64-hex-chars>

# Опционально: шлюз для публикации ботов и внешних эндпоинтов
MOLOFLOW_GATEWAY_URL=https://your-gateway.example.com
MOLOFLOW_GATEWAY_PUBLISH_KEY=<random-key>

# Опционально: ключ для интеграционного экспорта /api/v1/export/:slug (от 16 символов)
# DEV_API_KEY=<random-key>
```

> [**ВАЖНО**]
> При сборке публичного десктоп-установщика Electron не включайте свой `.env` с рабочими паролями в клиент — в продакшне сервер Nitro и `.env` должны работать на выделенном сервере, либо каждый локальный клиент настраивает собственную БД в `userData/.env`.

### 3. Команды

```bash
# Запуск в режиме разработки
npm run dev

# Сборка для продакшна
npm run build

# Запуск собранного сервера
npm run preview

# Автотесты безопасности
npx vitest run
```

---

## 📁 Структура проекта

```text
MoloFlow/
├── app/
│   ├── components/         # UI-компоненты, бланки первички (ТОРГ-12, счета, акты), оконный менеджер, Ctrl+K
│   ├── composables/        # Компилятор модулей, клиент MoloDB, автоподстановка из справочников
│   ├── layouts/            # Разделы: Пространство, Справочники, Конфигуратор модулей, Плагины, MoloDB Studio, Доступ
│   ├── pages/              # Вход (2FA), регистрация и рабочий стол предприятия
│   ├── plugins/            # Оффлайн-перехватчик $fetch и синхронизация
│   └── utils/              # Оффлайн-БД (Dexie), песочница, шаблоны плагинов
├── server/
│   ├── middleware/         # 00.mongoReconnect → 01.tenant → 02.auth (закрыто по умолчанию)
│   ├── api/                # API: пользователи, 2FA, предприятия, MoloDB, документы, справочники, меню, модули
│   ├── models/             # Схемы MongoDB
│   └── utils/              # JWT/сессии, RBAC, защита от SSRF и brute-force, движок MoloDB
├── stores/                 # Pinia-сторы (сессия, справочники, пространство, модули, плагины, меню)
├── electron/               # Оболочка десктоп-приложения Electron
├── public/                 # Логотип и иконки
├── tests/                  # Автотесты безопасности (Vitest)
└── ARCHITECTURE.md         # Техническое описание архитектуры
```

---

<div align="center">
  <sub><b>BMProjects Development</b> · MoloFlow</sub>
</div>
