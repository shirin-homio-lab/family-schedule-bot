# Contract: Admin API (мини-приложение админки)

**Date**: 2026-12-04 | **Plan**: [plan.md](plan.md) | **Model**: [data-model.md](data-model.md)

REST API, обслуживающий мини-приложение админки. Базовый путь: `/api`.
Формат: JSON, UTF-8. Ошибки: `{ "error": "<code>", "message": "<human>" }` с HTTP-статусом.

## Аутентификация и авторизация

- Каждый запрос несёт заголовок `X-Max-InitData: <initData>` из `window.WebApp.initData`.
- Сервер валидирует подпись initData двухшаговым HMAC (см. research.md Р6) и
  извлекает `user.id`.
- `user.id` MUST совпадать с `persons.max_user_id` владельца (`is_owner=1`).
  Иначе — `403 { "error": "forbidden" }` без раскрытия данных (FR-016, SC-005).
- Отсутствующий/невалидный initData → `401 { "error": "unauthorized" }`.

## Члены семьи

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/members` | список членов семьи (все, включая `pending`) |
| POST | `/api/members` | создать вручную: `{ name, role_label, timezone, in_digest }` |
| PATCH | `/api/members/{id}` | правка имени, роли, пояса, `in_digest` (FR-027) |
| DELETE | `/api/members/{id}` | мягкое удаление: `persons.active=0` и деактивация его событий; человек исчезает из списков выбора и матриц видимости, прошлые сообщения не изменяются |

Валидация: `name` 1–64; `timezone` — валидное IANA-имя. Нельзя удалить владельца.

## Приглашения и заявки на привязку

| Метод | Путь | Описание |
|-------|------|----------|
| POST | `/api/invites` | создать приглашение `{ ttl_hours }` → `{ code, url, expires_at }` |
| GET | `/api/invites` | список приглашений со статусами |
| DELETE | `/api/invites/{id}` | отозвать (`status=revoked`) |
| GET | `/api/bindings/pending` | заявки: `{ person_id, suggested_name, max_profile_name, code }` |
| POST | `/api/bindings/{person_id}/approve` | подтвердить привязку, опционально `{ name }` — скорректированное имя |
| POST | `/api/bindings/{person_id}/reject` | отклонить заявку |

## События и расписания

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/events?person_id=` | события человека с повторениями и исключениями |
| POST | `/api/events` | создать: `{ person_id, title, type, kind, date?, all_day, start_time?, end_time?, needs_confirmation, recurrences: [{weekday, week_parity}] }` |
| PATCH | `/api/events/{id}` | правка полей и повторений |
| DELETE | `/api/events/{id}` | деактивировать (`active=0`) |
| POST | `/api/events/{id}/overrides` | исключение: `{ date, action, new_start?, new_end? }` |
| DELETE | `/api/overrides/{id}` | убрать исключение |

Валидация: `end_time > start_time`, если `all_day=0`; `recurrences` обязательны для
`recurring`; `date` обязательна для `once`.

## Видимость

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/visibility/group` | матрица «группа ↔ члены семьи» |
| PUT | `/api/visibility/group` | установить: `[{ person_id, visible }]` |
| GET | `/api/visibility/personal/{viewer_id}` | `{ targets: [{person_id, visible}], hidden_events: [event_id] }` |
| PUT | `/api/visibility/personal/{viewer_id}` | заменить персональную настройку целиком |

## Правила уточнений

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/confirmation-rules?person_id=` | правила человека |
| POST | `/api/confirmation-rules` | `{ person_id, rule_type, weekday?, time_of_day, days_before? }` |
| PATCH/DELETE | `/api/confirmation-rules/{id}` | правка/выключение |

## Праздники

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/holidays?year=` | список дат с названиями |
| POST | `/api/holidays` | добавить `{ date, name }` |
| DELETE | `/api/holidays/{date}` | удалить |

## Настройки группы

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/group-settings` | текущие настройки группы |
| PATCH | `/api/group-settings` | `{ timezone?, digest_enabled?, digest_time?, digest_on_empty?, reminder_enabled?, reminder_time? }` |

## Предпросмотр расписания

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/schedule?person_id=&from=&to=` | расписание «как его видит бот» (чётность недели, overrides, статусы подтверждений) — для проверки в админке (SC-007) |

## Инварианты

- Все изменения видны в кнопочных ответах немедленно, в дайджесте — со следующей
  отправки (спека, edge cases).
- v1: эндпоинты `/api/group-settings` и `/api/visibility/group` оперируют единственной
  активной группой (groups.active=1, резолвится сервером); при появлении нескольких
  групп будет добавлен параметр `?group_id=`.
- Изменение времени или пояса дайджеста перегенерирует запланированные задачи группы.
- Любая ошибка валидации → `422` с указанием поля; мутации атомарны (транзакция SQLite).
