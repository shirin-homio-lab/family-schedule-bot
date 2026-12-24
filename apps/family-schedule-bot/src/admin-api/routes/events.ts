import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import {
  createEvent,
  deactivateEvent,
  eventWithDetails,
  updateEvent,
  upsertOverride,
  validateEventInput,
  ValidationError,
  type EventInput,
  type EventPatch,
  type RecurrenceInput,
} from '../../core/eventsService.js';

interface RecurrenceBody extends RecurrenceInput {}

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
    if (
      !body.person_id ||
      !db.prepare('SELECT id FROM persons WHERE id = ? AND active = 1').get(body.person_id)
    ) {
      return reply.code(422).send({ error: 'validation', message: 'person_id must exist' });
    }
    const error = validateEventInput(body as EventInput, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });

    try {
      const id = createEvent(db, body as EventInput);
      return reply.code(201).send(eventWithDetails(db, id));
    } catch (err) {
      if (err instanceof ValidationError) {
        return reply.code(422).send({ error: 'validation', message: err.message });
      }
      throw err;
    }
  });

  app.patch('/api/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!db.prepare('SELECT id FROM events WHERE id = ? AND active = 1').get(id)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    try {
      updateEvent(db, id, req.body as EventPatch);
    } catch (err) {
      if (err instanceof ValidationError) {
        return reply.code(422).send({ error: 'validation', message: err.message });
      }
      throw err;
    }
    return eventWithDetails(db, id);
  });

  app.delete('/api/events/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!deactivateEvent(db, id)) return reply.code(404).send({ error: 'not_found' });
    return { ok: true };
  });

  app.post('/api/events/:id/overrides', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!db.prepare('SELECT id FROM events WHERE id = ?').get(id)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const body = req.body as { date?: string; action?: string; new_start?: string; new_end?: string };
    try {
      upsertOverride(db, id, {
        date: body.date ?? '',
        action: body.action as 'cancel' | 'reschedule',
        new_start: body.new_start,
        new_end: body.new_end,
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        return reply.code(422).send({ error: 'validation', message: err.message });
      }
      throw err;
    }
    return reply.code(201).send(eventWithDetails(db, id));
  });

  app.delete('/api/overrides/:id', async (req) => {
    const { id } = req.params as { id: string };
    db.prepare('DELETE FROM event_overrides WHERE id = ?').run(id);
    return { ok: true };
  });
}
