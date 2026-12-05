CREATE TABLE persons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  role_label TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  max_user_id INTEGER UNIQUE,
  binding_status TEXT NOT NULL DEFAULT 'pending' CHECK (binding_status IN ('pending', 'active')),
  is_owner INTEGER NOT NULL DEFAULT 0,
  in_digest INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX persons_single_owner ON persons(is_owner) WHERE is_owner = 1;

CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  max_chat_id INTEGER NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  digest_enabled INTEGER NOT NULL DEFAULT 1,
  digest_time TEXT NOT NULL DEFAULT '08:00' CHECK (digest_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  digest_on_empty INTEGER NOT NULL DEFAULT 0,
  reminder_enabled INTEGER NOT NULL DEFAULT 1,
  reminder_time TEXT NOT NULL DEFAULT '20:00' CHECK (reminder_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  active INTEGER NOT NULL DEFAULT 1
);
