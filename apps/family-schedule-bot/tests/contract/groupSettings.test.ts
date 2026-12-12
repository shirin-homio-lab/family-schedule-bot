import { beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { Scheduler } from '../../src/scheduler/index.js';
import { registerGroupSettingsRoutes } from '../../src/admin-api/routes/groupSettings.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let app: FastifyInstance;
let db: Db;
let groups: GroupsRepo;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  groups = new GroupsRepo(db);
  groups.upsertByChatId(100);
  const scheduler = new Scheduler(db, async () => {});
  scheduler.ensureJobs();
  app = Fastify();
  registerGroupSettingsRoutes(app, db, groups, scheduler);
  await app.ready();
});

describe('group delivery settings', () => {
  it('returns all buttons enabled by default and updates individual buttons', async () => {
    const initial = await app.inject({ method: 'GET', url: '/api/group-settings' });
    expect(initial.json().buttons).toEqual({
      today: true,
      tomorrow: true,
      week: true,
      member_picker: true,
    });

    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/group-settings',
      payload: { buttons: { tomorrow: false } },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().buttons).toEqual({
      today: true,
      tomorrow: false,
      week: true,
      member_picker: true,
    });
  });

  it('returns and updates digest weekdays and event types', async () => {
    const initial = await app.inject({ method: 'GET', url: '/api/group-settings' });
    expect(initial.json().digest_weekdays).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(initial.json().digest_event_types).toEqual([
      'club',
      'training',
      'remote_work',
      'work',
      'duty',
      'other',
    ]);

    const updated = await app.inject({
      method: 'PATCH',
      url: '/api/group-settings',
      payload: { digest_weekdays: [0, 2, 4], digest_event_types: ['training'] },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().digest_weekdays).toEqual([0, 2, 4]);
    expect(updated.json().digest_event_types).toEqual(['training']);

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/api/group-settings',
      payload: { digest_weekdays: [7] },
    });
    expect(invalid.statusCode).toBe(422);
  });

  it('cancels disabled jobs and recreates them when enabled', async () => {
    expect(db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE status = 'pending'").get()).toEqual({ c: 2 });

    const disabled = await app.inject({
      method: 'PATCH',
      url: '/api/group-settings',
      payload: { digest_enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE type = 'digest' AND status = 'pending'").get(),
    ).toEqual({ c: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE type = 'evening_reminder' AND status = 'pending'").get(),
    ).toEqual({ c: 1 });

    const enabled = await app.inject({
      method: 'PATCH',
      url: '/api/group-settings',
      payload: { digest_enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(
      db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE type = 'digest' AND status = 'pending'").get(),
    ).toEqual({ c: 1 });
  });
});
