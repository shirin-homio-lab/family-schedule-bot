# Data Model: Семейный бот расписания для MAX

**Date**: 2026-12-04 | **Plan**: [plan.md](plan.md) | **Spec**: [spec.md](spec.md)

Хранилище — SQLite (см. research.md Р3). Все даты — ISO `YYYY-MM-DD`, время — `HH:MM`
в поясе владельца записи, метки времени — UTC. Пояса — IANA-имена.

## persons — члены семьи

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| name | TEXT | 1–64 символа; по умолчанию из карточки профиля MAX, правится владельцем (FR-027) |
| role_label | TEXT | «мама», «бабушка» и т.п., свободный текст |
| timezone | TEXT | IANA; default `Europe/Moscow` (FR-002) |
| max_user_id | INTEGER NULL | уникален; NULL до подтверждения привязки |
| binding_status | TEXT | `pending` \| `active`; переход `pending→active` только подтверждением владельца |
| is_owner | INTEGER (bool) | ровно один `is_owner=1` (CHECK) — владелец админки (FR-016) |
| in_digest | INTEGER (bool) | участвует в сводках |
| active | INTEGER (bool) | default 1; 0 — мягко удалён: скрыт из списков выбора, сводок и матриц видимости |
| created_at / updated_at | TEXT | |

## groups — групповые беседы

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| max_chat_id | INTEGER UNIQUE | из обновлений `bot_added` (FR-004) |
| timezone | TEXT | default `Europe/Moscow` |
| digest_enabled | INTEGER (bool) | default 1 |
| digest_time | TEXT | `HH:MM`, default `08:00` (в поясе группы, FR-011) |
| digest_on_empty | INTEGER (bool) | default 0 (спека US1) |
| reminder_enabled | INTEGER (bool) | default 1 |
| reminder_time | TEXT | `HH:MM`, default `20:00` (FR-030) |
| active | INTEGER (bool) | 0 после `bot_removed`; настройки сохраняются (FR-004) |

## events — события и режимы

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| person_id | FK → persons | владелец события |
| title | TEXT | 1–128 («Плавание», «Удалёнка», «Работа») |
| type | TEXT | `club` \| `training` \| `remote_work` \| `work` \| `duty` \| `other` |
| kind | TEXT | `recurring` \| `once` |
| date | TEXT NULL | только для `once` |
| all_day | INTEGER (bool) | «весь день» — без времени (edge case) |
| start_time / end_time | TEXT NULL | обязательны, если `all_day=0`; `end > start` |
| needs_confirmation | INTEGER (bool) | день требует подтверждения (дежурства, праздники; FR-008) |
| active | INTEGER (bool) | мягкое удаление: скрывается из будущих сводок |

## event_recurrences — повторения recurring-событий

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| event_id | FK → events | |
| weekday | INTEGER | 0–6 (пн–вс) |
| week_parity | TEXT | `any` \| `even` \| `odd` — чётность ISO-недели (FR-006) |

UNIQUE(event_id, weekday, week_parity).

## event_overrides — исключения конкретных дат

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| event_id | FK → events | |
| date | TEXT | конкретная дата |
| action | TEXT | `cancel` \| `reschedule` |
| new_start / new_end | TEXT NULL | при `reschedule` |

UNIQUE(event_id, date). Отмена/перенос не влияет на другие дни (FR-007).

## confirmation_rules — правила уточнений

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| person_id | FK → persons | кого спрашивать (только его, FR-021) |
| rule_type | TEXT | `weekend_duty` (о выходных) \| `holidays` (о праздниках) |
| weekday | INTEGER NULL | для `weekend_duty`: день отправки (например, 0 = пн) |
| time_of_day | TEXT | `HH:MM` в поясе person (например, `20:00`) |
| days_before | INTEGER NULL | для `holidays`: за сколько дней до праздника (например, 5) |
| active | INTEGER (bool) | |

## pending_days — неподтверждённые дни

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| person_id | FK → persons | |
| date | TEXT | |
| source | TEXT | `duty` \| `holiday` |
| status | TEXT | `awaiting` → `confirmed` \| `declined` (FR-008) |
| request_id | FK → confirmation_requests NULL | |
| resolved_at | TEXT NULL | |

До `confirmed`/`declined` день выводится с пометкой «не подтверждено» (FR-012);
`declined` = событие в этот день не показывается.

## confirmation_requests — запросы подтверждения

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| person_id | FK → persons | получатель |
| sent_at | TEXT NULL | момент отправки (в поясе получателя — FR-021) |
| deadline | TEXT | после дедлайна дни остаются `awaiting` (FR-023) |
| status | TEXT | `pending` \| `sent` \| `answered` \| `expired` |

## holidays — календарь праздников

| Поле | Тип | Правила |
|------|-----|---------|
| date | TEXT PK | производственный календарь РФ |
| name | TEXT | «Новогодние каникулы» и т.п. |

Seed при установке + правки владельцем + декабрьское напоминание (FR-009).

## group_visibility — видимость в группе

| Поле | Тип | Правила |
|------|-----|---------|
| group_id | FK → groups | |
| person_id | FK → persons | |
| visible | INTEGER (bool) | входит ли человек в сводки/ответы группы (FR-018а) |

PK (group_id, person_id). По умолчанию при добавлении человека — visible=1.

## personal_visibility — персональная видимость

| Поле | Тип | Правила |
|------|-----|---------|
| viewer_person_id | FK → persons | зритель |
| target_person_id | FK → persons | чьё расписание |
| visible | INTEGER (bool) | виден ли target зрителю целиком (FR-018б) |

PK (viewer_person_id, target_person_id). Скрытый target отсутствует и в списках
выбора (FR-015).

## hidden_events — отдельные скрытые события

| Поле | Тип | Правила |
|------|-----|---------|
| viewer_person_id | FK → persons | зритель |
| event_id | FK → events | событие, скрытое от зрителя |

PK (viewer_person_id, event_id). Действует только в личных сообщениях (FR-018б).

## invites — приглашения

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| code | TEXT UNIQUE | короткий код/параметр ссылки |
| created_by | FK → persons (owner) | |
| expires_at | TEXT | срок действия (FR-029) |
| status | TEXT | `active` \| `used` \| `revoked` \| `expired` |
| used_by_max_user_id | INTEGER NULL | кто воспользовался |

Одноразовое: переход `active→used` атомарен (FR-029).

## scheduled_jobs — персистентный планировщик

| Поле | Тип | Правила |
|------|-----|---------|
| id | TEXT (uuid) PK | |
| type | TEXT | `digest` \| `evening_reminder` \| `confirmation_request` \| `holiday_reminder` |
| payload | TEXT (json) | group_id / person_id / даты |
| run_at | TEXT | UTC-момент запуска |
| dedupe_key | TEXT UNIQUE | `digest:<group>:<date>` и т.п. — защита от дублей (FR-025) |
| status | TEXT | `pending` \| `done` \| `failed` |
| attempts | INTEGER | ретраи с backoff |

Догон после простоя: на старте и каждый тик берутся `pending` с `run_at <= now`
того же локального дня; `done` по `dedupe_key` не повторяется.

## Связи

```text
persons 1─n events 1─n event_recurrences
persons 1─n events 1─n event_overrides
persons 1─n confirmation_rules
persons 1─n pending_days n─1 confirmation_requests
groups 1─n group_visibility n─1 persons
persons 1─n personal_visibility (viewer) / 1─n (target)
persons 1─n hidden_events n─1 events
groups 1─n scheduled_jobs (по payload)
```

## Вычисление расписания на дату (ядро)

Для person + date: recurring-события по weekday и чётности ISO-недели даты в поясе
person → применить overrides даты → once-события даты → статусы pending_days
(`confirmed` — показать как событие, `awaiting` — с пометкой, `declined` — скрыть) →
фильтр видимости канала (группа или зритель). Чистая функция, покрывается
unit-тестами без транспорта (конституция, «Процесс разработки»).
