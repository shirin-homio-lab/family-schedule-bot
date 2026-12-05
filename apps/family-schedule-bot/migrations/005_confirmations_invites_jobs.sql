CREATE TABLE confirmation_rules (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES persons(id),
  rule_type TEXT NOT NULL CHECK (rule_type IN ('weekend_duty', 'holidays')),
  weekday INTEGER CHECK (weekday BETWEEN 0 AND 6),
  time_of_day TEXT NOT NULL CHECK (time_of_day GLOB '[0-2][0-9]:[0-5][0-9]'),
  days_before INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  CHECK (rule_type != 'weekend_duty' OR weekday IS NOT NULL),
  CHECK (rule_type != 'holidays' OR days_before IS NOT NULL)
);

CREATE TABLE confirmation_requests (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES persons(id),
  sent_at TEXT,
  deadline TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'answered', 'expired'))
);

CREATE TABLE pending_days (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES persons(id),
  date TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('duty', 'holiday')),
  status TEXT NOT NULL DEFAULT 'awaiting' CHECK (status IN ('awaiting', 'confirmed', 'declined')),
  request_id TEXT REFERENCES confirmation_requests(id),
  resolved_at TEXT,
  UNIQUE (person_id, date, source)
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES persons(id),
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'revoked', 'expired')),
  used_by_max_user_id INTEGER
);

CREATE TABLE scheduled_jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('digest', 'evening_reminder', 'confirmation_request', 'holiday_reminder')),
  payload TEXT NOT NULL,
  run_at TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX scheduled_jobs_pending ON scheduled_jobs(status, run_at);
