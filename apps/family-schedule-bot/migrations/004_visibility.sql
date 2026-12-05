CREATE TABLE group_visibility (
  group_id TEXT NOT NULL REFERENCES groups(id),
  person_id TEXT NOT NULL REFERENCES persons(id),
  visible INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, person_id)
);

CREATE TABLE personal_visibility (
  viewer_person_id TEXT NOT NULL REFERENCES persons(id),
  target_person_id TEXT NOT NULL REFERENCES persons(id),
  visible INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (viewer_person_id, target_person_id)
);

CREATE TABLE hidden_events (
  viewer_person_id TEXT NOT NULL REFERENCES persons(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  PRIMARY KEY (viewer_person_id, event_id)
);
