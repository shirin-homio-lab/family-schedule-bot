import { beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { registerEventsRoutes } from '../../src/admin-api/routes/events.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let app: FastifyInstance;
let db: Db;
let eventId: string;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  const personId = new PersonsRepo(db).create({ name: 'Маша', binding_status: 'active' }).id;
  app = Fastify();
  registerEventsRoutes(app, db);
  await app.ready();
  const response = await app.inject({
    method: 'POST',
    url: '/api/events',
    payload: {
      person_id: personId,
      title: 'Тренировка',
      type: 'training',
      kind: 'recurring',
      start_time: '18:00',
      end_time: '19:00',
      recurrences: [{ weekday: 1, week_parity: 'any' }],
    },
  });
  eventId = response.json().id as string;
});

describe('event administration', () => {
  it('keeps recurrences when patching only the title', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/events/${eventId}`,
      payload: { title: 'Новое название' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      title: 'Новое название',
      recurrences: [{ weekday: 1, week_parity: 'any' }],
    });
  });

  it('replaces recurrences only when they are explicitly provided', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/events/${eventId}`,
      payload: { recurrences: [{ weekday: 4, week_parity: 'odd' }] },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().recurrences).toEqual([{ weekday: 4, week_parity: 'odd' }]);
  });

  it('rejects an invalid reschedule interval', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/events/${eventId}/overrides`,
      payload: { date: '2026-12-15', action: 'reschedule', new_start: '19:00', new_end: '18:00' },
    });

    expect(response.statusCode).toBe(422);
    expect(db.prepare('SELECT COUNT(*) AS count FROM event_overrides').get()).toEqual({ count: 0 });
  });
});
