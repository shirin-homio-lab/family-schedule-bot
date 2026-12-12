import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';

const TYPES = ['club', 'training', 'remote_work', 'work', 'duty', 'other'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface RecurrenceBody {
  weekday: number;
  week_parity?: string;
  start_time?: string | null;
  end_time?: string | null;
}

interface EventBody {
  person_id?: string;
  title?: string;
  type?: string;
  kind?: string;
  date?: string | null;
  all_day?: boolean;
  start_time?: string | null;
  end_time?: string | null;
  needs_confirmation?: boolean;
  recurrences?: RecurrenceBody[];
}

function validateEvent(body: EventBody, partial: boolean): string | null {
  if (!partial || body.title !== undefined) {
    if (typeof body.title !== 'string' || body.title.length < 1 || body.title.length > 128) {
      return 'title must be 1-128 characters';
    }
  }
  if (!partial || body.type !== undefined) {
    if (!TYPES.includes(body.type ?? '')) return `type must be one of ${TYPES.join(', ')}`;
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
    if (!body.start_time || !body.end_time || !HHMM.test(body.start_time) || !HHMM.test(body.end_time)) {
      return 'start_time and end_time (HH:MM) are required unless all_day';
    }
    if (body.end_time <= body.start_time) return 'end_time must be after start_time';
  }
  return null;
}

function eventWithDetails(db: Db, id: string) {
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

export function registerEventsRoutes(app: FastifyInstance, db: Db): void {
  app.get('/api/events', async (req) => {
    const { person_id } = req.query as { person_id?: string };
    const rows = person_id
      ? (db.prepare('SELECT id FROM events WHERE person_id = ? AND active = 1').all(person_id) as {
          id: string;
        }[])
      : (db.prepare('SELECT id FROM events WHERE active = 1').all() as { id: string }[]);
    return rows.map((r) => eventWithDetails(db, r.id));
  });

  app.post('/api/events', async (req, reply) => {
    const body = req.body as EventBody;
    if (!body.person_id || !db.prepare('SELECT id FROM persons WHERE id = ? AND active = 1').get(body.person_id)) {
      return reply.code(422).send({ error: 'validation', message: 'person_id must exist' });
    }
    const error = validateEvent(body, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });

    const id = randomUUID();
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO events (id, person_id, title, type, kind, date, all_day, start_time, end_time, needs_confirmation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        body.person_id,
        body.title,
        body.type,
        body.kind,
        body.date ?? null,
        body.all_day ? 1 : 0,
        body.all_day ? null : body.start_time,
        body.all_day ? null : body.end_time,
        body.needs_confirmation ? 1 : 0,
      );
      for (const r of body.recurrences ?? []) {
        db.prepare(
          'INSERT INTO event_recurrences (id, event_id, weekday, week_parity, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(
          randomUUID(),
          id,
          r.weekday,
          r.week_parity ?? 'any',
          body.all_day ? null : (r.start_time ?? body.start_time),
          body.all_day ? null : (r.end_time ?? body.end_time),
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return reply.code(201).send(eventWithDetails(db, id));
  });

  app.patch('/api/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const current = db.prepare('SELECT * FROM events WHERE id = ? AND active = 1').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!current) return reply.code(404).send({ error: 'not_found' });
    const body = req.body as EventBody;
    const merged: EventBody = {
      title: (body.title ?? current.title) as string,
      type: (body.type ?? current.type) as string,
      kind: (body.kind ?? current.kind) as string,
      date: body.date !== undefined ? body.date : (current.date as string | null),
      all_day: body.all_day !== undefined ? body.all_day : current.all_day === 1,
      start_time: body.start_time !== undefined ? body.start_time : (current.start_time as string | null),
      end_time: body.end_time !== undefined ? body.end_time : (current.end_time as string | null),
      recurrences:
        body.recurrences ??
        (db
          .prepare('SELECT weekday, week_parity, start_time, end_time FROM event_recurrences WHERE event_id = ?')
          .all(id) as RecurrenceBody[]),
    };
    const error = validateEvent(merged, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });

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
        (body.needs_confirmation !== undefined
          ? body.needs_confirmation
          : current.needs_confirmation === 1)
          ? 1
          : 0,
        id,
      );
      if (body.recurrences !== undefined) {
        db.prepare('DELETE FROM event_recurrences WHERE event_id = ?').run(id);
        for (const r of body.recurrences) {
          db.prepare(
            'INSERT INTO event_recurrences (id, event_id, weekday, week_parity, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            randomUUID(),
            id,
            r.weekday,
            r.week_parity ?? 'any',
            merged.all_day ? null : (r.start_time ?? merged.start_time),
            merged.all_day ? null : (r.end_time ?? merged.end_time),
          );
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return eventWithDetails(db, id);
  });

  app.delete('/api/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const res = db.prepare('UPDATE events SET active = 0 WHERE id = ? AND active = 1').run(id) as {
      changes?: number;
    };
    if (!res || (res.changes ?? 0) === 0) return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  app.post('/api/events/:id/overrides', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!db.prepare('SELECT id FROM events WHERE id = ?').get(id)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const body = req.body as { date?: string; action?: string; new_start?: string; new_end?: string };
    if (!body.date || !DATE.test(body.date)) {
      return reply.code(422).send({ error: 'validation', message: 'date (YYYY-MM-DD) is required' });
    }
    if (!['cancel', 'reschedule'].includes(body.action ?? '')) {
      return reply.code(422).send({ error: 'validation', message: 'action must be cancel or reschedule' });
    }
    if (
      body.action === 'reschedule' &&
      (!body.new_start ||
        !body.new_end ||
        !HHMM.test(body.new_start) ||
        !HHMM.test(body.new_end) ||
        body.new_end <= body.new_start)
    ) {
      return reply.code(422).send({
        error: 'validation',
        message: 'new_start and new_end (HH:MM) are required and new_end must be after new_start',
      });
    }
    db.prepare(
      `INSERT INTO event_overrides (id, event_id, date, action, new_start, new_end)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(event_id, date) DO UPDATE SET action = excluded.action,
         new_start = excluded.new_start, new_end = excluded.new_end`,
    ).run(randomUUID(), id, body.date, body.action, body.new_start ?? null, body.new_end ?? null);
    return reply.code(201).send(eventWithDetails(db, id));
  });

  app.delete('/api/overrides/:id', async (req) => {
    const { id } = req.params as { id: string };
    db.prepare('DELETE FROM event_overrides WHERE id = ?').run(id);
    return { ok: true };
  });
}
