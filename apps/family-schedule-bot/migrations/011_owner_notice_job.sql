-- CHECK-ограничение типов задач неизменяемо: пересобираем таблицу,
-- добавляя 'owner_notice' (повторные уведомления владельцу об изменениях
-- участников через чат).
CREATE TABLE scheduled_jobs_new (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('digest', 'evening_reminder', 'confirmation_request', 'holiday_reminder', 'owner_notice')),
  payload TEXT NOT NULL,
  run_at TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT
);

INSERT INTO scheduled_jobs_new (id, type, payload, run_at, dedupe_key, status, attempts, available_at)
  SELECT id, type, payload, run_at, dedupe_key, status, attempts, available_at FROM scheduled_jobs;

DROP TABLE scheduled_jobs;
ALTER TABLE scheduled_jobs_new RENAME TO scheduled_jobs;

CREATE INDEX scheduled_jobs_pending ON scheduled_jobs(status, run_at);
