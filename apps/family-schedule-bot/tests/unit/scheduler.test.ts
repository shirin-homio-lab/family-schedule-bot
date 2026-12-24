import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { Scheduler, type ScheduledJob } from '../../src/scheduler/index.js';
import { DialogsRepo } from '../../src/storage/repositories/dialogs.js';
import { localToUtcIso } from '../../src/core/time.js';
import { createJobExecutor } from '../../src/scheduler/jobs.js';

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

  it('creates digests only on selected weekdays', () => {
    const group = groups.upsertByChatId(100);
    groups.update(group.id, { digest_weekdays: '[0,2,4]' });
    const scheduler = new Scheduler(db, async () => {});
    scheduler.ensureJobsForDate(groups.getByChatId(100)!, '2026-12-08');
    expect(db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE type = 'digest'").get()).toEqual({ c: 0 });
    scheduler.ensureJobsForDate(groups.getByChatId(100)!, '2026-12-09');
    expect(db.prepare("SELECT COUNT(*) AS c FROM scheduled_jobs WHERE type = 'digest'").get()).toEqual({ c: 1 });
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
    const group = groups.upsertByChatId(100);
    groups.deactivate(100);
    const executed: string[] = [];
    const scheduler = new Scheduler(db, async (job: ScheduledJob) => {
      executed.push(job.id);
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('old', 'digest', ?, '2026-12-11T04:00:00.000Z', 'k-old')`,
    ).run(JSON.stringify({ groupId: group.id, date: '2026-12-11' }));
    await scheduler.tick(new Date('2026-12-12T05:00:00.000Z'));
    expect(executed).toEqual([]);
    const row = db.prepare("SELECT status FROM scheduled_jobs WHERE id = 'old'").get() as {
      status: string;
    };
    expect(row.status).toBe('failed');
  });

  it('retries with exponential backoff and gives up after 5 attempts', async () => {
    let calls = 0;
    const scheduler = new Scheduler(db, async () => {
      calls += 1;
      throw new Error('boom');
    });
    let now = new Date('2026-12-12T05:00:00.000Z');
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('f1', 'digest', '{}', ?, 'k-f1')`,
    ).run(new Date(now.getTime() - 1000).toISOString());
    const delays: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await scheduler.tick(now);
      const row = db.prepare("SELECT available_at FROM scheduled_jobs WHERE id = 'f1'").get() as {
        available_at: string | null;
      };
      if (row.available_at) {
        const next = new Date(row.available_at);
        delays.push(next.getTime() - now.getTime());
        await scheduler.tick(now);
        expect(calls).toBe(i + 1);
        now = next;
      }
    }
    expect(calls).toBe(5);
    expect(delays).toEqual([30_000, 60_000, 120_000, 240_000]);
    const row = db.prepare("SELECT status, attempts FROM scheduled_jobs WHERE id = 'f1'").get() as {
      status: string;
      attempts: number;
    };
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(5);
  });

  it('catches up a due job on the same local day only once', async () => {
    const group = groups.upsertByChatId(100);
    groups.deactivate(100);
    let calls = 0;
    const scheduler = new Scheduler(db, async () => {
      calls += 1;
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('same-day', 'digest', ?, '2026-12-12T04:00:00.000Z', 'same-day')`,
    ).run(JSON.stringify({ groupId: group.id, date: '2026-12-12' }));
    const now = new Date('2026-12-12T05:00:00.000Z');
    await scheduler.tick(now);
    await scheduler.tick(now);
    expect(calls).toBe(1);
  });

  it('fails a job from the previous local day without executing it', async () => {
    const group = groups.upsertByChatId(100);
    groups.deactivate(100);
    let calls = 0;
    const scheduler = new Scheduler(db, async () => {
      calls += 1;
    });
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES ('previous-day', 'digest', ?, '2026-12-11T17:00:00.000Z', 'previous-day')`,
    ).run(JSON.stringify({ groupId: group.id, date: '2026-12-11' }));
    await scheduler.tick(new Date('2026-12-12T05:00:00.000Z'));
    expect(calls).toBe(0);
    expect(
      (db.prepare("SELECT status FROM scheduled_jobs WHERE id = 'previous-day'").get() as { status: string })
        .status,
    ).toBe('failed');
  });

  it('does not send a digest disabled after job creation', async () => {
    const group = groups.upsertByChatId(100);
    groups.update(group.id, { digest_on_empty: true });
    let sends = 0;
    const scheduler = new Scheduler(
      db,
      createJobExecutor({
        db,
        sender: {
          sendText: async () => {
            sends += 1;
          },
        } as never,
      }),
    );
    scheduler.ensureJobsForDate(groups.getByChatId(100)!, '2026-12-12');
    groups.update(group.id, { digest_enabled: 0 });
    db.prepare("UPDATE scheduled_jobs SET run_at = '2026-12-12T04:00:00.000Z' WHERE type = 'digest'").run();
    await scheduler.tick(new Date('2026-12-12T05:00:00.000Z'));
    expect(sends).toBe(0);
  });

  it('expires confirmation requests after their deadline', async () => {
    const person = new PersonsRepo(db).create({ name: 'Бабушка', binding_status: 'active' });
    db.prepare(
      "INSERT INTO confirmation_requests (id, person_id, sent_at, deadline, status) VALUES ('expired', ?, ?, ?, 'sent')",
    ).run(person.id, '2026-12-12T04:00:00.000Z', '2026-12-12T04:30:00.000Z');
    const scheduler = new Scheduler(db, async () => {});
    await scheduler.tick(new Date('2026-12-12T05:00:00.000Z'));
    expect(
      (db.prepare("SELECT status FROM confirmation_requests WHERE id = 'expired'").get() as { status: string })
        .status,
    ).toBe('expired');
  });

  it('runs the tick cleanup hook (expired dialog removal)', async () => {
    const dialogs = new DialogsRepo(db);
    const staleStart = new Date('2026-12-12T04:00:00.000Z');
    const session = dialogs.startSession(100, 'person-1', 'draft', {}, staleStart);
    const seen: string[] = [];
    const scheduler = new Scheduler(db, async () => {}, (now) => {
      seen.push(now.toISOString());
      dialogs.deleteExpired(now);
    });
    await scheduler.tick(new Date('2026-12-12T05:00:00.000Z'));
    expect(seen).toEqual(['2026-12-12T05:00:00.000Z']);
    expect(dialogs.getById(session.id)).toBeUndefined();
  });
});
