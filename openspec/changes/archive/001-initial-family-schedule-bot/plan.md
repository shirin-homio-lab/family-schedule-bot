# Implementation Plan: Семейный бот расписания для MAX

**Branch**: `001-family-schedule-bot` | **Date**: 2026-12-04 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/openspec/changes/archive/001-initial-family-schedule-bot/spec.md`

## Summary

Семейный бот расписания для MAX: ежедневный дайджест и вечернее напоминание в группу
(родители и дети), кнопочный просмотр расписаний в группе и личных сообщениях
(родственники), личные уточнения неподтверждённых дней (дежурства, праздники),
админка для владельца в виде мини-приложения MAX.

Технический подход: монолитное приложение на TypeScript (Node.js ≥ 20.19, ESM) —
бот на официальном клиенте `@maxhub/max-bot-api` (webhook, с fallback на long polling),
ядро расписаний без зависимости от транспорта, персистентный планировщик задач с
догоном пропущенного после простоя, хранилище SQLite на выделенном сервере.
Админка — мини-приложение (React 19 + `@maxhub/max-ui`), отдаётся тем же процессом,
доступ только у владельца через серверную проверку initData (двухшаговый HMAC).

## Technical Context

**Language/Version**: TypeScript 5.x, Node.js ≥ 20.19 (ESM only — требование клиента MAX)

**Primary Dependencies**: `@maxhub/max-bot-api` 0.3.x (Bot API), `better-sqlite3`
(хранилище), React 19 + `@maxhub/max-ui` 0.5.x + MAX Bridge `max-web-app.js` (админка),
`vitest` (тесты). HTTP-слой — fastify (решение research.md Р10).

**Storage**: SQLite (файл на диске сервера) + миграции; данные переживают перезапуск
и обновление версии (FR-024/025)

**Testing**: vitest — unit-тесты ядра (расписания, чётность недели, видимость, таймзоны),
contract-тесты транспорта на моках MAX API (по конституции, «Процесс разработки»)

**Target Platform**: Linux VPS (выделенный сервер владельца), Docker-образ с корневым
сертификатом Минцифры в trust store (`NODE_EXTRA_CA_CERTS`)

**Project Type**: web-service (бот + планировщик + REST API админки + статика мини-приложения
в одном процессе)

**Performance Goals**: ответ на кнопку ≤ 2 с (SC-003: ≤ 5 с на сценарий), дайджест и
напоминание ± 5 мин (SC-001), ≤ 30 запросов/с к MAX API (платформенный лимит)

**Constraints**: текст сообщения ≤ 4000 символов (разбиение сводок), webhook только
HTTPS:443 с проверкой `X-Max-Bot-Api-Secret`, TLS-проверка не отключается, `GET /chats`
отсутствует — чаты отслеживаются по обновлениям

**Scale/Scope**: 1 семья (~10–15 человек), 1 группа, ~6 экранов админки, 5 пользовательских
историй (P1–P5)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Принцип | Проверка | Статус |
|---------|----------|--------|
| I. YAGNI | SQLite вместо СУБД-сервера; один процесс вместо микросервисов; нет брокеров/очередей — планировщик на таблице задач; общих библиотек не создаём (потребитель один) | PASS |
| II. Достоверность данных | Единственный источник — SQLite; кэшей с TTL нет; неподтверждённые дни всегда с пометкой (FR-012) | PASS |
| III. Устойчивость | Ретраи с backoff на вызовах MAX API; ошибка одного обновления изолирована (log-and-continue); деградационные ответы при сбоях; догон задач после простоя | PASS |
| IV. Безопасность | Токен и секреты только в env; webhook — constant-time сверка `X-Max-Bot-Api-Secret`; админка — серверная валидация initData (HMAC от «WebAppData»), доступ только owner; TLS не отключается | PASS |
| V. Наблюдаемость | Структурные логи (JSON): update_id, тип, chat_id, цепочка «обновление → ответ»; без лишних персональных данных | PASS |
| VI. Независимость единиц | Приложение в собственном каталоге `apps/family-schedule-bot`, свой деплой, свои env; других единиц в репо пока нет | PASS |
| Ограничения MAX | `platform-api2.max.ru` + корень Минцифры в образе; ≤ 4000 символов (разбиение); webhook 443 + secret; подписки вместо устаревших эндпоинтов; чаты по `bot_added`/`bot_removed` | PASS |

Нарушений нет — Complexity Tracking не требуется. Повторная проверка после Phase 1:
дизайн (data-model, contracts) новых нарушений не вносит — PASS.

## Project Structure

### Documentation (this feature)

```text
openspec/changes/archive/001-initial-family-schedule-bot/
├── plan.md              # This file (/skill:speckit-plan command output)
├── research.md          # Phase 0 output (/skill:speckit-plan command)
├── data-model.md        # Phase 1 output (/skill:speckit-plan command)
├── quickstart.md        # Phase 1 output (/skill:speckit-plan command)
├── contracts/           # Phase 1 output (/skill:speckit-plan command)
│   ├── admin-api.md     # REST-контракт мини-приложения админки
│   └── bot-ux.md        # UX-контракт бота (меню, форматы сообщений)
└── tasks.md             # Phase 2 output (/skill:speckit-tasks command - NOT created by /skill:speckit-plan)
```

### Source Code (repository root)

```text
apps/family-schedule-bot/        # бэкенд: бот + планировщик + API админки (один процесс)
├── src/
│   ├── core/                    # ядро без транспорта: расписания, чётность недели,
│   │                            # видимость, таймзоны, построение сводок
│   ├── bot/                     # MAX-транспорт: webhook/polling, клавиатуры, сценарии
│   ├── admin-api/               # REST API мини-приложения + раздача статики, initData auth
│   ├── scheduler/               # персистентные задачи: дайджест, напоминание, уточнения, догон
│   ├── storage/                 # SQLite: миграции, репозитории
│   └── config/                  # env-конфигурация, валидация при старте
├── migrations/                  # SQL-миграции
├── seeds/                       # календарь праздников РФ (текущий год)
├── tests/
│   ├── unit/                    # ядро
│   └── contract/                # транспорт на моках MAX API
└── Dockerfile                   # образ с корнем Минцифры

apps/family-schedule-admin/      # мини-приложение админки (React + @maxhub/max-ui)
├── src/
│   ├── pages/                   # члены семьи, события, видимость, праздники, приглашения, настройки
│   ├── api/                     # клиент admin-api (initData из window.WebApp)
│   └── components/
└── tests/
```

**Structure Decision**: монорепозиторий по конституции (раздел «Структура проекта»):
каждая развёртываемая единица — свой каталог в `apps/`. Бэкенд и админка разделены,
но деплоятся вместе: бэкенд отдаёт собранную статику админки тем же HTTPS-процессом
(один домен, один порт 443 — требование webhook MAX). Общих пакетов `packages/` нет —
потребитель кода один (YAGNI, принцип I).

## Complexity Tracking

Нарушений конституции нет — таблица не требуется.
