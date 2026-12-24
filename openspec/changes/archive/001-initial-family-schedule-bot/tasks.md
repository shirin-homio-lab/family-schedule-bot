# Tasks: Семейный бот расписания для MAX

**Input**: Design documents from `/openspec/changes/archive/001-initial-family-schedule-bot/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**Tests**: включены — конституция («Процесс разработки») требует unit-тесты ядра и
contract-тесты транспорта на моках MAX API.

**Organization**: задачи сгруппированы по пользовательским историям (P1–P5) для
независимой реализации и проверки каждой.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: параллелизуемо (другие файлы, нет зависимостей от незавершённых задач)
- **[Story]**: метка истории (US1–US5) по spec.md
- Пути указаны от корня репозитория

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: инициализация монорепо и инструментов

- [X] T001 Создать структуру каталогов `apps/family-schedule-bot/` (src/{core,bot,admin-api,scheduler,storage,config}, migrations/, seeds/, tests/{unit,contract}/) и `apps/family-schedule-admin/` (src/{pages,api,components}/) по plan.md
- [X] T002 Инициализировать backend-пакет `apps/family-schedule-bot/package.json` + `tsconfig.json`: Node ≥ 20.19, ESM, TypeScript; зависимости @maxhub/max-bot-api, better-sqlite3, fastify, pino; dev — vitest, typescript, @types/node
- [X] T003 [P] Инициализировать admin-пакет `apps/family-schedule-admin/package.json` + `tsconfig.json`: React 19, @maxhub/max-ui, Vite, TypeScript
- [X] T004 [P] Настроить ESLint + Prettier для обоих пакетов (конфиги в `apps/family-schedule-bot/` и `apps/family-schedule-admin/`)
- [X] T005 Реализовать загрузку и валидацию env в `apps/family-schedule-bot/src/config/index.ts`: MAX_BOT_TOKEN, MAX_WEBHOOK_SECRET, OWNER_MAX_USER_ID, DOMAIN, DATABASE_PATH, TRANSPORT=webhook|polling; старт падает с понятной ошибкой при отсутствии обязательных
- [X] T006 [P] Настроить логгер pino в `apps/family-schedule-bot/src/config/logger.ts`: JSON-строки, redact токенов и секретов (конституция, принципы IV и V)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: хранилище, транспорт и базовые сервисы — блокируют все истории

**⚠️ CRITICAL**: до завершения фазы никакая пользовательская история не начинается

- [X] T007 Реализовать слой SQLite `apps/family-schedule-bot/src/storage/db.ts`: открытие БД из DATABASE_PATH, WAL-режим, runner миграций из `migrations/` (research.md Р3)
- [X] T008 Миграция `apps/family-schedule-bot/migrations/001_persons_groups.sql`: таблицы persons и groups с ограничениями (data-model.md: persons.name 1–64, persons.timezone IANA default `Europe/Moscow`, persons.max_user_id UNIQUE NULL, persons.binding_status `pending|active`, persons.is_owner — ровно один, persons.in_digest, persons.active default 1; groups.max_chat_id UNIQUE, groups.timezone, groups.digest_time/reminder_time `HH:MM`, groups.digest_enabled, groups.digest_on_empty, groups.reminder_enabled, groups.active)
- [X] T009 [P] Миграция `apps/family-schedule-bot/migrations/002_events.sql`: events, event_recurrences, event_overrides (data-model.md: events.title 1–128, events.type enum, events.kind `recurring|once`, events.date обязательна при kind=once, events.end_time > events.start_time при all_day=0, events.needs_confirmation, events.active; event_recurrences.weekday 0–6, event_recurrences.week_parity `any|even|odd`, UNIQUE(event_id,weekday,week_parity); event_overrides.action `cancel|reschedule`, UNIQUE(event_id,date))
- [X] T010 [P] Миграция `apps/family-schedule-bot/migrations/003_holidays.sql` + seed `apps/family-schedule-bot/seeds/holidays-ru-2026.json` и загрузчик `apps/family-schedule-bot/src/storage/seedHolidays.ts` (data-model.md: holidays.date PK, holidays.name; FR-009)
- [X] T011 [P] Миграция `apps/family-schedule-bot/migrations/004_visibility.sql`: group_visibility, personal_visibility, hidden_events с составными PK (data-model.md: group_visibility(group_id,person_id)+visible, personal_visibility(viewer_person_id,target_person_id)+visible, hidden_events(viewer_person_id,event_id))
- [X] T012 [P] Миграция `apps/family-schedule-bot/migrations/005_confirmations_invites_jobs.sql`: confirmation_rules, confirmation_requests, pending_days, invites, scheduled_jobs (data-model.md: confirmation_rules.rule_type `weekend_duty|holidays`, confirmation_rules.weekday NULL при holidays, confirmation_rules.time_of_day, confirmation_rules.days_before; pending_days.status `awaiting|confirmed|declined`; confirmation_requests.status `pending|sent|answered|expired`, confirmation_requests.deadline; invites.code UNIQUE, invites.expires_at, invites.status `active|used|revoked|expired`, invites.used_by_max_user_id; scheduled_jobs.type enum, scheduled_jobs.payload json, scheduled_jobs.run_at UTC, scheduled_jobs.dedupe_key UNIQUE, scheduled_jobs.status `pending|done|failed`, scheduled_jobs.attempts)
- [X] T013 Реализовать таймзон-утилиты `apps/family-schedule-bot/src/core/time.ts` на Intl: «сегодня/завтра» в поясе (data-model.md: persons.timezone, groups.timezone), номер и чётность ISO-недели, перевод локального `HH:MM` в UTC-момент run_at
- [X] T014 Реализовать репозитории `apps/family-schedule-bot/src/storage/repositories/persons.ts` и `apps/family-schedule-bot/src/storage/repositories/groups.ts` поверх таблиц миграции 001
- [X] T015 Реализовать MAX-транспорт `apps/family-schedule-bot/src/bot/transport.ts`: webhook-эндпоинт на fastify с constant-time сверкой `X-Max-Bot-Api-Secret` (конституция IV), fallback long polling по TRANSPORT (research.md Р2), диспетчер обновлений с изоляцией ошибок log-and-continue (принцип III)
- [X] T016 Реализовать отправитель `apps/family-schedule-bot/src/bot/sender.ts`: очередь ≤ 30 запросов/с к API, ответы на callback ≤ 2/с на чат, разбиение текста > 4000 символов по границам блоков (конституция, «Ограничения платформы MAX»; research.md Р8)

**Checkpoint**: Foundation готов — истории можно реализовывать (в т.ч. параллельно)

---

## Phase 3: User Story 1 - Ежедневный дайджест в семейной группе (Priority: P1) 🎯 MVP

**Goal**: автоматическая сводка «что у кого сегодня и во сколько» в группе + вечернее
напоминание о завтрашнем дне

**Independent Test**: quickstart.md V1 — два члена семьи с событиями, дайджест
приходит в заданное время ± 5 мин с корректной сводкой

### Tests for User Story 1

- [X] T017 [P] [US1] Unit-тесты вычисления расписания `apps/family-schedule-bot/tests/unit/schedule.test.ts`: recurring по weekday, чётность ISO-недели (data-model.md: event_recurrences.week_parity), overrides cancel/reschedule (data-model.md: event_overrides.action), once-события (data-model.md: events.date), all_day
- [X] T018 [P] [US1] Unit-тесты построителя сводки `apps/family-schedule-bot/tests/unit/summary.test.ts`: формат по contracts/bot-ux.md, группировка по людям и сортировка по времени, «весь день», пометка пояса при отличии от пояса канала (FR-010), разбиение > 4000 символов
- [X] T019 [P] [US1] Unit-тесты планировщика `apps/family-schedule-bot/tests/unit/scheduler.test.ts`: run_at в поясе группы (data-model.md: groups.digest_time, groups.timezone), догон пропущенных за тот же день, запрет дублей (data-model.md: scheduled_jobs.dedupe_key), ретраи attempts

### Implementation for User Story 1

- [X] T020 [US1] Реализовать чистую функцию расписания на дату `apps/family-schedule-bot/src/core/schedule.ts` по алгоритму data-model.md «Вычисление расписания на дату» (recurring + parity → overrides → once); события неактивных членов семьи исключаются (data-model.md: persons.active); интерфейс предусматривает подключение pending-дней в US5
- [X] T021 [US1] Реализовать построитель сводок `apps/family-schedule-bot/src/core/summary.ts`: markdown-подмножество MAX, формат contracts/bot-ux.md, фильтр persons.in_digest, заголовки «Сегодня»/«Завтра»
- [X] T022 [US1] Реализовать планировщик `apps/family-schedule-bot/src/scheduler/index.ts`: тик 30 с; генерация задач `digest` и `evening_reminder` на сутки вперёд по groups.digest_time/reminder_time в поясе группы; догон `pending` с run_at в прошлом на старте; задачи, просроченные более чем на календарный день, помечаются failed без отправки; backoff по attempts (research.md Р4; FR-025)
- [X] T023 [US1] Реализовать исполнитель задач `apps/family-schedule-bot/src/scheduler/jobs.ts`: отправка сводки через sender, учёт groups.digest_on_empty и groups.digest_enabled/reminder_enabled, статусы done/failed (data-model.md: scheduled_jobs.status)
- [X] T024 [US1] Реализовать обработчики жизненного цикла группы `apps/family-schedule-bot/src/bot/handlers/groupLifecycle.ts`: bot_added → создать/реактивировать запись (data-model.md: groups.max_chat_id, groups.active) и текстовое приветствие (клавиатура меню подключается в T029); bot_removed → active=0, рассылка прекращается, настройки сохраняются (FR-004)
- [X] T025 [US1] Скрипт dev-наполнения `apps/family-schedule-bot/scripts/seed-dev.ts` (2 члена семьи, события на сегодня/завтра) и ручная проверка сценария V1 из quickstart.md

**Checkpoint**: US1 работает независимо — бот с наполненной вручную БД шлёт дайджест и вечернее напоминание

---

## Phase 4: User Story 2 - Просмотр расписания через кнопки (Priority: P2)

**Goal**: кнопочная навигация в группе: «Сегодня/Завтра/Неделя/Выбор члена семьи»
с учётом групповой видимости

**Independent Test**: quickstart.md V2 — «Неделя» → выбор человека → расписание за
≤ 3 нажатий и ≤ 5 с; скрытые отсутствуют в списке

### Tests for User Story 2

- [X] T026 [P] [US2] Unit-тесты групповой видимости `apps/family-schedule-bot/tests/unit/visibility.test.ts`: скрытый person отсутствует в сводке и списке выбора (data-model.md: group_visibility.visible)
- [X] T027 [P] [US2] Contract-тест кнопочного сценария `apps/family-schedule-bot/tests/contract/buttons.test.ts` на моке MAX API: /menu → «Неделя» → выбор члена семьи → сводка; ответ на callback отправлен (конституция: транспорт — контрактными тестами)

### Implementation for User Story 2

- [X] T028 [US2] Реализовать сервис групповой видимости `apps/family-schedule-bot/src/core/visibility.ts`: фильтр членов семьи по group_visibility и persons.active для сводок и списков выбора (FR-018а; data-model.md: group_visibility.visible, persons.active)
- [X] T029 [US2] Реализовать главное меню `apps/family-schedule-bot/src/bot/handlers/menu.ts`: клавиатура по contracts/bot-ux.md, команда /menu, приветствие
- [X] T030 [US2] Реализовать обработчики запросов расписания `apps/family-schedule-bot/src/bot/handlers/scheduleQuery.ts`: callback'и today/tomorrow/week/member-picker, расчёт ядром T020, отправка через summary T021 и sender, подтверждение каждого callback (FR-014)
- [X] T031 [US2] Проверка сценария V2 из quickstart.md (≤ 3 нажатий, ≤ 5 с, видимость соблюдена)

**Checkpoint**: US1 и US2 работают независимо

---

## Phase 5: User Story 3 - Админка владельца (мини-приложение) (Priority: P3)

**Goal**: мини-приложение MAX для управления членами семьи, событиями, видимостью
группы, праздниками и настройками; доступ только у владельца

**Independent Test**: quickstart.md V3 — создание кружка ≤ 3 мин, событие в сводках;
чужой аккаунт → 403

### Tests for User Story 3

- [X] T032 [P] [US3] Contract-тесты auth админки `apps/family-schedule-bot/tests/contract/adminAuth.test.ts`: валидный initData владельца → 200; чужой пользователь → 403 без данных; отсутствующий/невалидный initData → 401 (SC-005)

### Implementation for User Story 3

- [X] T033 [US3] Реализовать initData-auth `apps/family-schedule-bot/src/admin-api/auth.ts`: двухшаговый HMAC с ключом от «WebAppData» (research.md Р6), сверка user.id с владельцем (data-model.md: persons.is_owner), constant-time сравнения, 401/403 по contracts/admin-api.md
- [X] T034 [US3] Реализовать members API `apps/family-schedule-bot/src/admin-api/routes/members.ts`: GET/POST/PATCH/DELETE по contracts/admin-api.md; валидация data-model.md: persons.name 1–64, persons.timezone IANA; запрет удаления владельца; мягкое удаление: persons.active=0 + деактивация его событий (data-model.md: persons.active, events.active)
- [X] T035 [P] [US3] Реализовать events API `apps/family-schedule-bot/src/admin-api/routes/events.ts`: CRUD событий с recurrences и overrides; валидации data-model.md: events.end_time > events.start_time при all_day=0, events.date при kind=once, event_recurrences.weekday 0–6, event_recurrences.week_parity, event_overrides.action
- [X] T036 [P] [US3] Реализовать group-visibility API `apps/family-schedule-bot/src/admin-api/routes/visibility.ts`: GET/PUT матрицы (data-model.md: group_visibility.visible)
- [X] T037 [P] [US3] Реализовать group-settings API `apps/family-schedule-bot/src/admin-api/routes/groupSettings.ts`: GET/PATCH (data-model.md: groups.timezone, groups.digest_time, groups.reminder_time — `HH:MM`; флаги digest/reminder); при изменении groups.digest_time/reminder_time/timezone — перегенерация pending-задач группы: устаревшие digest/evening_reminder удаляются, новые создаются по новым настройкам (data-model.md: scheduled_jobs.run_at, scheduled_jobs.dedupe_key)
- [X] T038 [P] [US3] Реализовать holidays API `apps/family-schedule-bot/src/admin-api/routes/holidays.ts`: GET/POST/DELETE (data-model.md: holidays.date, holidays.name)
- [X] T039 [US3] Реализовать preview API `apps/family-schedule-bot/src/admin-api/routes/schedule.ts`: GET /api/schedule?person_id&from&to через ядро T020 — расписание «как видит бот» (SC-007)
- [X] T040 [US3] Реализовать раздачу статики админки `apps/family-schedule-bot/src/admin-api/static.ts` тем же HTTPS-процессом на 443 порту (plan.md «Structure Decision»)
- [X] T041 [P] [US3] Каркас мини-приложения `apps/family-schedule-admin/src/`: подключение `https://st.max.ru/js/max-web-app.js`, клиент API `src/api/client.ts` с заголовком X-Max-InitData из window.WebApp, роутинг страниц, обработка 401/403
- [X] T042 [P] [US3] Страница членов семьи `apps/family-schedule-admin/src/pages/Members.tsx`: список, создание, правка имени/роли/пояса/in_digest, удаление
- [X] T043 [P] [US3] Страница событий `apps/family-schedule-admin/src/pages/Events.tsx`: форма события (тип, дни недели, чётность недели, время/весь день, needs_confirmation), список исключений, добавление override
- [X] T044 [P] [US3] Страница видимости группы `apps/family-schedule-admin/src/pages/GroupVisibility.tsx`: переключатели по членам семьи
- [X] T045 [P] [US3] Страницы настроек и праздников `apps/family-schedule-admin/src/pages/Settings.tsx` и `apps/family-schedule-admin/src/pages/Holidays.tsx`: время дайджеста/напоминания, пояс группы, список праздников с добавлением/удалением
- [X] T046 [US3] Компонент предпросмотра `apps/family-schedule-admin/src/components/SchedulePreview.tsx` (данные T039) + проверка V3 из quickstart.md

**Checkpoint**: данными управляют через админку; US1/US2 работают на реальных данных

---

## Phase 6: User Story 4 - Личный доступ родственников через кнопки (Priority: P4)

**Goal**: приглашения и привязка аккаунтов, DM-навигация с персональной видимостью,
отказ посторонним

**Independent Test**: quickstart.md V4 — «бабушка» по приглашению видит только
разрешённое; посторонний получает отказ без данных

### Tests for User Story 4

- [X] T047 [P] [US4] Unit-тесты персональной видимости `apps/family-schedule-bot/tests/unit/personalVisibility.test.ts`: скрытый target отсутствует в ответах и списках, hidden_events вырезаются из выдачи (data-model.md: personal_visibility.visible, hidden_events)
- [X] T048 [P] [US4] Contract-тест привязки `apps/family-schedule-bot/tests/contract/binding.test.ts`: bot_started с кодом → заявка → approve владельцем → доступ; повторное использование кода и истёкший срок отклоняются (FR-029)

### Implementation for User Story 4

- [X] T049 [US4] Реализовать сервис приглашений `apps/family-schedule-bot/src/core/invites.ts`: создание (data-model.md: invites.code, invites.expires_at), атомарное погашение active→used, отзыв, проверка срока (data-model.md: invites.status, invites.used_by_max_user_id); проверить формат deeplink MAX для ссылки-приглашения и зафиксировать решение в research.md (Р12)
- [X] T050 [US4] Реализовать сценарий привязки `apps/family-schedule-bot/src/bot/handlers/binding.ts`: bot_started с кодом приглашения, имя из карточки профиля MAX (fallback — запрос имени), создание persons с binding_status=pending и max_user_id, уведомление владельцу с кнопками [Подтвердить][Отклонить], approve/reject (FR-026, FR-027)
- [X] T051 [US4] Реализовать отказ посторонним `apps/family-schedule-bot/src/bot/handlers/stranger.ts`: вежливый отказ без данных и без предложения привязки, игнор последующих сообщений (FR-028)
- [X] T052 [US4] Реализовать сервис персональной видимости `apps/family-schedule-bot/src/core/personalVisibility.ts`: targets и hidden_events зрителя, фильтрация выдачи ядра, неактивные target исключаются (FR-018б, FR-015; data-model.md: persons.active)
- [X] T053 [US4] Реализовать DM-навигацию `apps/family-schedule-bot/src/bot/handlers/dmSchedule.ts`: «Сегодня/Завтра/Неделя/Выбор члена семьи» в личке через personalVisibility + schedule + summary; «сегодня» — в поясе зрителя (data-model.md: persons.timezone)
- [X] T054 [US4] Реализовать invites/bindings API `apps/family-schedule-bot/src/admin-api/routes/invites.ts` и `apps/family-schedule-bot/src/admin-api/routes/bindings.ts`: POST/GET/DELETE invites; GET pending-заявок; approve с правкой имени; reject
- [X] T055 [US4] Реализовать personal-visibility API `apps/family-schedule-bot/src/admin-api/routes/personalVisibility.ts`: GET/PUT для зрителя (targets + hidden_events) по contracts/admin-api.md
- [X] T056 [P] [US4] Страница приглашений и заявок `apps/family-schedule-admin/src/pages/Invites.tsx`: создание приглашения (ссылка с кодом), список со статусами, approve/reject с правкой имени
- [X] T057 [P] [US4] Страница персональной видимости `apps/family-schedule-admin/src/pages/PersonalVisibility.tsx`: выбор зрителя, переключатели видимости членов семьи, скрытие отдельных событий + проверка V4 из quickstart.md с замером полного цикла подключения родственника ≤ 10 мин (SC-006)

**Checkpoint**: родственники пользуются ботом лично; посторонние отсекаются

---

## Phase 7: User Story 5 - Уточнение неопределённых дней (Priority: P5)

**Goal**: автоматические запросы подтверждения (выходные при дежурствах, праздники)
в поясе получателя; ответы мгновенно попадают в сводки

**Independent Test**: quickstart.md V5 — запрос в 20:00 по UTC+4, «Работаю» на
субботу отражается в сводке, без ответа — «❓ не подтверждено»

### Tests for User Story 5

- [X] T058 [P] [US5] Unit-тесты pending-дней в расписании `apps/family-schedule-bot/tests/unit/pendingDays.test.ts`: awaiting → пометка «не подтверждено», confirmed → событие, declined → скрыто (data-model.md: pending_days.status)
- [X] T059 [P] [US5] Unit-тесты триггеров правил `apps/family-schedule-bot/tests/unit/confirmationRules.test.ts`: weekend_duty — отправка в weekday/time_of_day в поясе person, даты ближайших сб/вс; holidays — за days_before от дат holidays (data-model.md: confirmation_rules.rule_type, confirmation_rules.days_before)

### Implementation for User Story 5

- [X] T060 [US5] Реализовать сервис уточнений `apps/family-schedule-bot/src/core/confirmations.ts`: генерация confirmation_requests + pending_days по confirmation_rules, постановка задач confirmation_request с run_at в поясе получателя (FR-021, FR-008; data-model.md: confirmation_requests.deadline, pending_days.source)
- [X] T061 [US5] Реализовать обработчики подтверждений `apps/family-schedule-bot/src/bot/handlers/confirmations.ts`: сообщение с кнопками [Работаю][Не работаю] по каждой дате, мгновенная запись статуса, редактирование сообщения «✅ принято» (FR-022)
- [X] T062 [US5] Интегрировать типы задач `apps/family-schedule-bot/src/scheduler/jobs.ts`: confirmation_request (отправка запроса) и holiday_reminder (1 декабря, владельцу в личку — FR-009)
- [X] T063 [US5] Реализовать confirmation-rules API `apps/family-schedule-bot/src/admin-api/routes/confirmationRules.ts`: CRUD правил по contracts/admin-api.md + POST ручного повторного запроса (FR-023)
- [X] T064 [P] [US5] Страница правил уточнений `apps/family-schedule-admin/src/pages/ConfirmationRules.tsx`: правила по человеку (тип, день недели/время, days_before), статусы pending_days, кнопка повторного запроса
- [ ] T065 [US5] Сквозная проверка V5 и V7 из quickstart.md (запрос в поясе UTC+4, ответ в сводках, вечернее напоминание)

**Checkpoint**: все пять историй работают независимо и вместе

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: деплой, надёжность, финальная валидация

- [X] T066 [P] Создать Dockerfile `apps/family-schedule-bot/Dockerfile`: multi-stage (сборка админки + бэкенда), корневой сертификат Минцифры в trust store, NODE_EXTRA_CA_CERTS, volume /data (research.md Р7)
- [X] T067 [P] Написать runbook `apps/family-schedule-bot/README.md`: env-переменные, деплой, бэкап SQLite-файла, обновление версии без потерь данных (SC-008)
- [X] T068 Проверить наблюдаемость: цепочка «обновление → ответ» восстанавливается по логам (update_id, chat_id, job_id), секреты и токены не логируются (принципы IV, V)
- [ ] T069 Выполнить полный прогон quickstart.md V1–V7 на сервере: kill/restart-догон без дублей (SC-008), пара поясов UTC+3/UTC+4 (SC-009), npm test зелёный
- [X] T070 Security-pass: секреты только из env, constant-time сравнения секретов, TLS-проверка нигде не отключена, 401/403 админки по контракту (принцип IV)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: без зависимостей
- **Foundational (Phase 2)**: после Setup — блокирует все истории
- **User Stories (Phase 3–7)**: после Foundational; далее последовательно P1 → P5
  или параллельно при наличии ресурсов
- **Polish (Phase 8)**: после завершения нужных историй (T069 требует все пять)

### User Story Dependencies

- **US1 (P1)**: только Foundational; даёт ядро расписания и планировщик
- **US2 (P2)**: использует ядро и сводки US1 (T020–T021), но тестируется независимо
- **US3 (P3)**: использует ядро US1 для preview; API и фронтенд — отдельные файлы
- **US4 (P4)**: использует US2 (меню/сводки в DM) и US3 (страницы админки); привязка
  и персональная видимость — новые файлы
- **US5 (P5)**: использует планировщик US1 и DM-контур US4

### Parallel Opportunities

- Setup: T003, T004, T006 параллельно с T002/T005
- Foundational: миграции T009–T012 параллельны после T007–T008
- В каждой истории тесты [P] пишутся параллельно и до реализации
- US3: все страницы админки (T042–T045) параллельны; API-роуты (T035–T038) параллельны
- US4: T056 и T057 параллельны; US5: T064 параллельна бэкенду

---

## Parallel Example: User Story 1

```bash
# Все тесты US1 одновременно:
Task: "Unit-тесты вычисления расписания tests/unit/schedule.test.ts"
Task: "Unit-тесты построителя сводки tests/unit/summary.test.ts"
Task: "Unit-тесты планировщика tests/unit/scheduler.test.ts"
```

## Parallel Example: User Story 3

```bash
# API-роуты (разные файлы):
Task: "events API routes/events.ts"
Task: "group-visibility API routes/visibility.ts"
Task: "group-settings API routes/groupSettings.ts"
Task: "holidays API routes/holidays.ts"
# Страницы админки (разные файлы):
Task: "Members.tsx"
Task: "Events.tsx"
Task: "GroupVisibility.tsx"
Task: "Settings.tsx + Holidays.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phase 1: Setup
2. Phase 2: Foundational (критично — блокирует всё)
3. Phase 3: US1 (дайджест + вечернее напоминание)
4. **STOP and VALIDATE**: quickstart V1 на сервере
5. Деплой MVP — семья уже получает ежедневные сводки

### Incremental Delivery

1. Setup + Foundational → фундамент
2. + US1 → MVP (дайджесты)
3. + US2 → кнопки в группе
4. + US3 → управление через админку (данные больше не через seed)
5. + US4 → родственники в личке, приглашения
6. + US5 → умные уточнения у бабушки
7. Polish → продакшен-деплой и полная валидация

### Notes

- [P] = разные файлы, нет зависимостей от незавершённых задач
- Метка [US#] связывает задачу с историей spec.md
- Тесты пишутся первыми и должны падать до реализации
- Коммит после каждой задачи или логической группы
