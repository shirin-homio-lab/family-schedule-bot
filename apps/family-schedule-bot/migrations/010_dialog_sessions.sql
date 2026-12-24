-- Контекст NL-диалогов: незавершённые намерения (уточнение, черновик правки)
-- и ограниченная история переписки. Живёт на сервере, не у мессенджера.
CREATE TABLE dialog_sessions (
  id TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  person_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  intent_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_dialog_sessions_chat_person
  ON dialog_sessions(chat_id, person_id, status);

CREATE TABLE dialog_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES dialog_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_dialog_messages_session ON dialog_messages(session_id, created_at);
