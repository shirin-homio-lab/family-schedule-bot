# Family Schedule Bot (MAX)

Семейный бот расписания для MAX: ежедневный дайджест и вечернее напоминание в группу,
кнопочный просмотр расписаний (группа и личные сообщения), приглашения и привязка
аккаунтов, персональная видимость, уточнения дежурств/праздников, админка —
мини-приложение MAX. Спека и план: `../../openspec/changes/archive/001-initial-family-schedule-bot/`.

## Переменные окружения

| Переменная | Обязательна | Описание |
|---|---|---|
| `MAX_BOT_TOKEN` | да | Токен бота (business.max.ru → Чат-боты → Настройки) |
| `MAX_WEBHOOK_SECRET` | да | Секрет вебхука (5–256 символов `[A-Za-z0-9_-]`) |
| `OWNER_MAX_USER_ID` | да | Числовой ID владельца в MAX (админка доступна только ему) |
| `TRANSPORT` | нет | `polling` (dev, по умолчанию) или `webhook` (прод) |
| `DOMAIN` | для webhook | Публичный домен без протокола, например `bot.example.ru` |
| `PORT` | нет | Порт HTTP (по умолчанию 3000; за reverse-proxy) |
| `DATABASE_PATH` | нет | Путь к SQLite (по умолчанию `./data/family-schedule.db`) |
| `ADMIN_DIST` | нет | Каталог собранной админки (в Docker — `/app/admin-dist`) |
| `LOG_LEVEL` | нет | `info` по умолчанию |

Секреты — только через env; в git не коммитить (`.env` в `.gitignore`).

## Локальная разработка (long polling)

Требуется Node.js >=22.5.

```bash
cd apps/family-schedule-bot
npm install
cd ../family-schedule-admin && npm install && npm run build && cd ..
cp .env.example .env  # заполнить токен и свой user_id
npm run seed:dev      # тестовые данные (опционально)
npm run dev
```

Тесты: `npm test` (unit + contract, без сети). Проверка TLS к MAX API: если x509-ошибка —
скачайте корень Минцифры и запустите с
`NODE_EXTRA_CA_CERTS=./russian_trusted_root_ca.pem` (скачивание — см. ниже).

## Продакшен (выделенный сервер)

Требования: Docker, домен с A-записью на сервер, открытые 80/443 (для Caddy/Let's Encrypt).

1. Сборка образа (из корня репозитория — контекст сборки корень):

```bash
docker build -f apps/family-schedule-bot/Dockerfile -t family-schedule-bot .
```

Образ сам скачивает Russian Trusted Root CA + Sub CA (Минцифры) с gu-st.ru
(`russian_trusted_root_ca.cer`, `russian_trusted_sub_ca.cer`) и доверяет им через
`NODE_EXTRA_CA_CERTS`. Проверка TLS не отключается.

2. Запуск:

```bash
docker run -d --name family-schedule-bot --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v family-schedule-data:/data \
  -e MAX_BOT_TOKEN=... -e MAX_WEBHOOK_SECRET=... \
  -e OWNER_MAX_USER_ID=... -e TRANSPORT=webhook -e DOMAIN=bot.example.ru \
  family-schedule-bot
```

3. TLS-терминация — Caddy (автоматический Let's Encrypt). `Caddyfile`:

```
bot.example.ru {
    reverse_proxy 127.0.0.1:3000
}
```

MAX шлёт webhook на `https://bot.example.ru/webhook` (443) — подписка регистрируется
ботом автоматически при старте. Админка доступна по `https://bot.example.ru/`.

4. Регистрация мини-приложения: business.max.ru → Чат-боты → ваш бот → ⋮ → Настройки →
вставить URL `https://bot.example.ru/` → сохранить.

5. Первичная настройка: напишите боту `/menu`, добавьте его в семейную группу **и сразу
сделайте администратором группы** — без этого MAX не доставляет боту сообщения из группы,
и кнопки/команды там работать не будут (дайджесты отправляются и без админки). Затем
откройте админку и заведите членов семьи и события.

## Бэкап и обновление без потерь (SC-008)

Данные — один файл SQLite в volume (`/data/family-schedule.db`, WAL). Бэкап:

```bash
docker run --rm -v family-schedule-data:/data -v $PWD:/backup alpine \
  sh -c 'cp /data/family-schedule.db /backup/family-schedule-$(date +%F).db'
```

Обновление версии: `docker build` нового образа → `docker stop/rm` → `docker run` с тем же
volume. Миграции применяются при старте, задачи планировщика догоняются автоматически:
пропущенный за время простоя дайджест будет отправлен в тот же день, дубликатов нет
(dedupe_key), задачи старше суток помечаются `failed` без отправки.

Проверка живости: `GET /healthz` → `{"status":"ok"}`.
