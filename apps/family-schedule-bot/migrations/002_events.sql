CREATE TABLE events (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES persons(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 128),
  type TEXT NOT NULL CHECK (type IN ('club', 'training', 'remote_work', 'work', 'duty', 'other')),
  kind TEXT NOT NULL CHECK (kind IN ('recurring', 'once')),
  date TEXT,
  all_day INTEGER NOT NULL DEFAULT 0,
  start_time TEXT,
  end_time TEXT,
  needs_confirmation INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  CHECK (kind != 'once' OR date IS NOT NULL),
  CHECK (all_day = 1 OR (start_time IS NOT NULL AND end_time IS NOT NULL AND end_time > start_time))
);

CREATE INDEX events_person ON events(person_id, active);

CREATE TABLE event_recurrences (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  week_parity TEXT NOT NULL DEFAULT 'any' CHECK (week_parity IN ('any', 'even', 'odd')),
  UNIQUE (event_id, weekday, week_parity)
);

CREATE TABLE event_overrides (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  date TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('cancel', 'reschedule')),
  new_start TEXT,
  new_end TEXT,
  UNIQUE (event_id, date)
);
