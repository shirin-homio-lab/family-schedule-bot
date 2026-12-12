ALTER TABLE event_recurrences ADD COLUMN start_time TEXT;
ALTER TABLE event_recurrences ADD COLUMN end_time TEXT;

UPDATE event_recurrences
SET start_time = (SELECT start_time FROM events WHERE events.id = event_recurrences.event_id),
    end_time = (SELECT end_time FROM events WHERE events.id = event_recurrences.event_id);
