import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';

export const EVENT_TYPES = ['club', 'training', 'remote_work', 'work', 'duty', 'other'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export interface RecurrenceInput {
  weekday: number;
  week_parity?: string;
  start_time?: string | null;
  end_time?: string | null;
}

export interface EventInput {
  person_id: string;
  title: string;
  type: string;
  kind: string;
  date?: string | null;
  all_day?: boolean;
  start_time?: string | null;
  end_time?: string | null;
  needs_confirmation?: boolean;
  recurrences?: RecurrenceInput[];
}

export type EventPatch = Partial<Omit<EventInput, 'person_id'>>;

export function validateEventInput(body: EventInput | EventPatch, partial: boolean): string | null {
  if (!partial || body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.length < 1 || body.title.length > 128) {
      return 'title must be 1-128 characters';
    }
  }
  if (!partial || body.type !== undefined) {
    if (!EVENT_TYPES.includes(body.type ?? '')) return `type must be one of ${EVENT_TYPES.join(', ')}`;
  }
  if (!partial || body.kind !== undefined) {
    if (!['recurring', 'once'].includes(body.kind ?? '')) return 'kind must be recurring or once';
  }
  const kind = body.kind ?? 'recurring';
  if (kind === 'once' && (!partial || body.date !== undefined)) {
    if (!body.date || !DATE.test(body.date)) return 'date (YYYY-MM-DD) is required for once events';
  }
  if (body.recurrences !== undefined) {
    for (const r of body.recurrences) {
      if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6) {
        return 'recurrence weekday must be 0-6';
      }
      if (r.week_parity && !['any', 'even', 'odd'].includes(r.week_parity)) {
        return 'week_parity must be any, even or odd';
      }
      if (r.start_time !== undefined || r.end_time !== undefined) {
        if (!r.start_time || !r.end_time || !HHMM.test(r.start_time) || !HHMM.test(r.end_time)) {
          return 'recurrence start_time and end_time must be HH:MM';
        }
        if (r.end_time <= r.start_time) return 'recurrence end_time must be after start_time';
      }
    }
  }
  if (!partial && kind === 'recurring' && (!body.recurrences || body.recurrences.length === 0)) {
    return 'recurrences are required for recurring events';
  }
  const allDay = body.all_day === true;
  if (!allDay && (!partial || body.start_time !== undefined || body.end_time !== undefined)) {
    if (
      !body.start_time ||
      !body.end_time ||
      !HHMM.test(body.start_time) ||
      !HHMM.test(body.end_time)
    ) {
      return 'start_time and end_time (HH:MM) are required unless all_day';
    }
    if (body.end_time <= body.start_time) return 'end_time must be after start_time';
  }
  return null;
}

export function eventWithDetails(db: Db, id: string) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!event) return null;
  const recurrences = db
    .prepare('SELECT weekday, week_parity, start_time, end_time FROM event_recurrences WHERE event_id = ?')
    .all(id);
  const overrides = db
    .prepare('SELECT id, date, action, new_start, new_end FROM event_overrides WHERE event_id = ?')
    .all(id);
  return { ...(event as object), recurrences, overrides };
}

function insertRecurrences(
  db: Db,
  eventId: string,
  recurrences: RecurrenceInput[],
  fallback: { start: string | null; end: string | null },
  allDay: boolean,
): void {
  for (const r of recurrences) {
    db.prepare(
      'INSERT INTO event_recurrences (id, event_id, weekday, week_parity, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(
      randomUUID(),
      eventId,
      r.weekday,
      r.week_parity ?? 'any',
      allDay ? null : (r.start_time ?? fallback.start),
      allDay ? null : (r.end_time ?? fallback.end),
    );
  }
}

export function createEvent(db: Db, input: EventInput): string {
  const error = validateEventInput(input, false);
  if (error) throw new ValidationError(error);
  const id = randomUUID();
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, date, all_day, start_time, end_time, needs_confirmation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.person_id,
      input.title,
      input.type,
      input.kind,
      input.date ?? null,
      input.all_day ? 1 : 0,
      input.all_day ? null : input.start_time,
      input.all_day ? null : input.end_time,
      input.needs_confirmation ? 1 : 0,
    );
    insertRecurrences(
      db,
      id,
      input.recurrences ?? [],
      { start: input.start_time ?? null, end: input.end_time ?? null },
      input.all_day === true,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return id;
}

// Семантика PATCH: без recurrences повторения сохраняются, с recurrences —
// атомарно заменяются.
export function updateEvent(db: Db, id: string, patch: EventPatch): void {
  const current = db.prepare('SELECT * FROM events WHERE id = ? AND active = 1').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!current) throw new ValidationError('event not found');

  const merged = {
    title: patch.title ?? (current.title as string),
    type: patch.type ?? (current.type as string),
    kind: patch.kind ?? (current.kind as string),
    date: patch.date !== undefined ? patch.date : (current.date as string | null),
    all_day: patch.all_day !== undefined ? patch.all_day : current.all_day === 1,
    start_time: patch.start_time !== undefined ? patch.start_time : (current.start_time as string | null),
    end_time: patch.end_time !== undefined ? patch.end_time : (current.end_time as string | null),
    recurrences:
      patch.recurrences ??
      (db
        .prepare('SELECT weekday, week_parity, start_time, end_time FROM event_recurrences WHERE event_id = ?')
        .all(id) as RecurrenceInput[]),
  };
  const error = validateEventInput(merged, false);
  if (error) throw new ValidationError(error);

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE events SET title = ?, type = ?, kind = ?, date = ?, all_day = ?, start_time = ?,
       end_time = ?, needs_confirmation = ? WHERE id = ?`,
    ).run(
      merged.title,
      merged.type,
      merged.kind,
      merged.kind === 'once' ? merged.date : null,
      merged.all_day ? 1 : 0,
      merged.all_day ? null : merged.start_time,
      merged.all_day ? null : merged.end_time,
      (patch.needs_confirmation !== undefined
        ? patch.needs_confirmation
        : current.needs_confirmation === 1)
        ? 1
        : 0,
      id,
    );
    if (patch.recurrences !== undefined) {
      db.prepare('DELETE FROM event_recurrences WHERE event_id = ?').run(id);
      insertRecurrences(
        db,
        id,
        patch.recurrences,
        { start: merged.start_time, end: merged.end_time },
        merged.all_day,
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deactivateEvent(db: Db, id: string): boolean {
  const res = db.prepare('UPDATE events SET active = 0 WHERE id = ? AND active = 1').run(id) as {
    changes?: number;
  };
  return (res?.changes ?? 0) > 0;
}

export function upsertOverride(
  db: Db,
  eventId: string,
  input: { date: string; action: 'cancel' | 'reschedule'; new_start?: string | null; new_end?: string | null },
): void {
  if (!DATE.test(input.date)) throw new ValidationError('date (YYYY-MM-DD) is required');
  if (!['cancel', 'reschedule'].includes(input.action)) {
    throw new ValidationError('action must be cancel or reschedule');
  }
  if (
    input.action === 'reschedule' &&
    (!input.new_start ||
      !input.new_end ||
      !HHMM.test(input.new_start) ||
      !HHMM.test(input.new_end) ||
      input.new_end <= input.new_start)
  ) {
    throw new ValidationError(
      'new_start and new_end (HH:MM) are required and new_end must be after new_start',
    );
  }
  db.prepare(
    `INSERT INTO event_overrides (id, event_id, date, action, new_start, new_end)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(event_id, date) DO UPDATE SET action = excluded.action,
       new_start = excluded.new_start, new_end = excluded.new_end`,
  ).run(randomUUID(), eventId, input.date, input.action, input.new_start ?? null, input.new_end ?? null);
}
