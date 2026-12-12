ALTER TABLE scheduled_jobs ADD COLUMN available_at TEXT;

ALTER TABLE confirmation_rules ADD COLUMN response_deadline_hours INTEGER
  CHECK (response_deadline_hours IS NULL OR response_deadline_hours > 0);

ALTER TABLE groups ADD COLUMN buttons TEXT NOT NULL DEFAULT '{"today":true,"tomorrow":true,"week":true,"member_picker":true}';

ALTER TABLE persons ADD COLUMN max_profile_name TEXT;
ALTER TABLE persons ADD COLUMN invite_code TEXT;

CREATE TABLE binding_sessions (
  max_user_id INTEGER PRIMARY KEY,
  invite_code TEXT NOT NULL REFERENCES invites(code),
  max_profile_name TEXT,
  suggested_name TEXT,
  stage TEXT NOT NULL CHECK (stage IN ('confirm_name', 'enter_name')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
