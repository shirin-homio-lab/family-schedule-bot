import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { Scheduler, type ScheduledJob } from '../../src/scheduler/index.js';
import { localToUtcIso } from '../../src/core/time.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let groups: GroupsRepo;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  groups = new GroupsRepo(db);
});

function countJobs(): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM scheduled_jobs').get() as { c: number }).c;
}

describe('Scheduler', () => {
  it('creates digest and reminder jobs idempotently (dedupe_key)', () => {
    const group = groups.upsertByChatId(100);
    const scheduler = new Scheduler(db, async () => {});
    scheduler.ensureJobsForDate(group, '2026-12-07');
    scheduler.ensureJobsForDate(group, '2026-12-07');
    expect(countJobs()).toBe(2);
    const keys = (db.prepare('SELECT dedupe_key FROM scheduled_jobs').all() as { dedupe_key: string }[])
      .map((r) => r.dedupe_key)
      .sort();
    expect(keys).toEqual([`digest:${group.id}:2026-12-07`, `reminder:${group.id}:2026-12-07`]);
  });

  it('computes run_at in the group timezone', () => {
    const group = groups.upsertByChatId(100);
    groups.update(group.id, { timezone: 'Europe/Samara', digest_time: '08:00' });
    const updated = groups.getByChatId(100)!;
    const scheduler = new Scheduler(db, async () => {});
    scheduler.ensureJobsForDate(updated, '2026-12-07');
    const digest = db
      .prepare("SELECT run_at FROM scheduled_jobs WHERE type = 'digest'")
      .get() as { run_at: string };
    expect(digest.run_at).toBe(localToUtcIso('2026-12-07', '08:00', 'Europe/Samara'));
    expect(digest.run_at).toBe('2026-12-07T04:00:00.000Z');
  });

  it('executes due jobs once and marks them done', async () => {
    const executed: string[] = [];
    const scheduler = new Scheduler(db, async (job: ScheduledJob) => {
      executed.push(job.id);
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('j1', 'digest', '{}', ?, 'k1')`,
    ).run(new Date(Date.now() - 3600_000).toISOString());
    await scheduler.tick();
    await scheduler.tick();
    expect(executed).toEqual(['j1']);
    const row = db.prepare("SELECT status FROM scheduled_jobs WHERE id = 'j1'").get() as {
      status: string;
    };
    expect(row.status).toBe('done');
  });

  it('marks jobs older than a day as failed without executing', async () => {
    const executed: string[] = [];
    const scheduler = new Scheduler(db, async (job: ScheduledJob) => {
      executed.push(job.id);
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('old', 'digest', '{}', ?, 'k-old')`,
    ).run(new Date(Date.now() - 25 * 3600_000).toISOString());
    await scheduler.tick();
    expect(executed).toEqual([]);
    const row = db.prepare("SELECT status FROM scheduled_jobs WHERE id = 'old'").get() as {
      status: string;
    };
    expect(row.status).toBe('failed');
  });

  it('retries failed jobs and gives up after 5 attempts', async () => {
    let calls = 0;
    const scheduler = new Scheduler(db, async () => {
      calls += 1;
      throw new Error('boom');
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('f1', 'digest', '{}', ?, 'k-f1')`,
    ).run(new Date(Date.now() - 1000).toISOString());
    for (let i = 0; i < 6; i += 1) {
      await scheduler.tick();
    }
    expect(calls).toBe(5);
    const row = db.prepare("SELECT status, attempts FROM scheduled_jobs WHERE id = 'f1'").get() as {
      status: string;
      attempts: number;
    };
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(5);
  });
});
