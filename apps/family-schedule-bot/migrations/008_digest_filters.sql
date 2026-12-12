ALTER TABLE groups ADD COLUMN digest_weekdays TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]';
ALTER TABLE groups ADD COLUMN digest_event_types TEXT NOT NULL DEFAULT '["club","training","remote_work","work","duty","other"]';
