import { beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { registerMembersRoutes } from '../../src/admin-api/routes/members.js';
import { registerEventsRoutes } from '../../src/admin-api/routes/events.js';
import { registerInvitesRoutes } from '../../src/admin-api/routes/invites.js';
import { createInvite } from '../../src/core/invites.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let app: FastifyInstance;
let db: Db;
let persons: PersonsRepo;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  app = Fastify();
  registerMembersRoutes(app, persons);
  registerEventsRoutes(app, db);
  registerInvitesRoutes(app, db, persons, {});
  await app.ready();
});

describe('DELETE requests without a JSON body', () => {
  it('deletes a member', async () => {
    const member = persons.create({ name: 'Гриша', binding_status: 'active' });
    const response = await app.inject({ method: 'DELETE', url: `/api/members/${member.id}` });
    expect(response.statusCode).toBe(200);
    expect(persons.get(member.id)?.active).toBe(0);
  });

  it('deletes an event and an override', async () => {
    const member = persons.create({ name: 'Маша', binding_status: 'active' });
    const created = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        person_id: member.id,
        title: 'Разовое',
        type: 'other',
        kind: 'once',
        date: '2026-12-15',
        start_time: '10:00',
        end_time: '11:00',
      },
    });
    const eventId = created.json().id as string;
    const withOverride = await app.inject({
      method: 'POST',
      url: `/api/events/${eventId}/overrides`,
      payload: { date: '2026-12-15', action: 'cancel' },
    });
    const overrideId = withOverride.json().overrides[0].id as string;
    expect((await app.inject({ method: 'DELETE', url: `/api/overrides/${overrideId}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/events/${eventId}` })).statusCode).toBe(200);
  });

  it('revokes an invite', async () => {
    const owner = persons.create({ name: 'Владелец', binding_status: 'active', is_owner: true });
    const invite = createInvite(db, owner.id);
    const response = await app.inject({ method: 'DELETE', url: `/api/invites/${invite.id}` });
    expect(response.statusCode).toBe(200);
    expect(db.prepare('SELECT status FROM invites WHERE id = ?').get(invite.id)).toEqual({ status: 'revoked' });
  });
});
