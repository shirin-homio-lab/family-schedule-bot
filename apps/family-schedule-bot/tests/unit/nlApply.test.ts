import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo, type Person } from '../../src/storage/repositories/persons.js';
import { applyDraft } from '../../src/nl/apply.js';
import { buildOwnerNotice, reportChangeToOwner } from '../../src/nl/notify.js';
import { getDaySchedule } from '../../src/core/schedule.js';
import { createJobExecutor } from '../../src/scheduler/jobs.js';
import { randomUUID } from 'node:crypto';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let owner: Person;
let misha: Person;

function addRecurringEvent(): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, date, all_day, start_time, end_time, needs_confirmation)
     VALUES (?, ?, 'Секция', 'training', 'recurring', NULL, 0, '17:00', '18:00', 0)`,
  ).run(id, misha.id);
  db.prepare(
    "INSERT INTO event_recurrences (id, event_id, weekday, week_parity, start_time, end_time) VALUES (?, ?, 2, 'any', '17:00', '18:00')",
  ).run(randomUUID(), id);
  return id;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  const persons = new PersonsRepo(db);
  owner = persons.create({
    name: 'Папа',
    binding_status: 'active',
    is_owner: true,
    max_user_id: 1,
  });
  misha = persons.create({ name: 'Миша', binding_status: 'active', max_user_id: 2 });
});

describe('applyDraft (5.2)', () => {
  it('creates a one-off event', () => {
    const change = applyDraft(db, {
      action: 'create-once',
      personId: misha.id,
      personName: 'Миша',
      eventTitle: 'Секция',
      date: '2026-12-24',
      newStart: '17:00',
      newEnd: '18:00',
      eventType: 'training',
    });
    expect(change.summary).toContain('добавил событие «Секция»');
    const items = getDaySchedule(db, '2026-12-24', { personIds: [misha.id] });
    expect(items.map((i) => i.title)).toEqual(['Секция']);
  });

  it('creates a weekly series', () => {
    applyDraft(db, {
      action: 'create-series',
      personId: misha.id,
      personName: 'Миша',
      eventTitle: 'Кружок',
      weekday: 2,
      parity: 'any',
      newStart: '10:00',
      newEnd: '11:00',
      eventType: 'club',
    });
    expect(getDaySchedule(db, '2026-12-23', { personIds: [misha.id] })[0]?.title).toBe('Кружок');
    expect(getDaySchedule(db, '2026-12-30', { personIds: [misha.id] })[0]?.title).toBe('Кружок');
  });

  it('reschedules a single day via override, leaving the series intact', () => {
    const eventId = addRecurringEvent();
    const change = applyDraft(db, {
      action: 'edit-day',
      personId: misha.id,
      personName: 'Миша',
      eventId,
      eventTitle: 'Секция',
      date: '2026-12-23',
      newStart: '18:00',
      newEnd: '19:00',
    });
    expect(change.summary).toContain('17:00–18:00 → 18:00–19:00');
    const day = getDaySchedule(db, '2026-12-23', { personIds: [misha.id] });
    expect(day[0]).toMatchObject({ startTime: '18:00', endTime: '19:00' });
    const nextWeek = getDaySchedule(db, '2026-12-30', { personIds: [misha.id] });
    expect(nextWeek[0]).toMatchObject({ startTime: '17:00', endTime: '18:00' });
  });

  it('cancels a single day via override', () => {
    const eventId = addRecurringEvent();
    applyDraft(db, {
      action: 'cancel-day',
      personId: misha.id,
      personName: 'Миша',
      eventId,
      eventTitle: 'Секция',
      date: '2026-12-23',
    });
    expect(getDaySchedule(db, '2026-12-23', { personIds: [misha.id] })).toHaveLength(0);
    expect(getDaySchedule(db, '2026-12-30', { personIds: [misha.id] })).toHaveLength(1);
  });

  it('edits the series time keeping recurrences and past overrides', () => {
    const eventId = addRecurringEvent();
    db.prepare(
      "INSERT INTO event_overrides (id, event_id, date, action, new_start, new_end) VALUES (?, ?, '2026-12-16', 'reschedule', '19:00', '20:00')",
    ).run(randomUUID(), eventId);
    applyDraft(db, {
      action: 'edit-series',
      personId: misha.id,
      personName: 'Миша',
      eventId,
      eventTitle: 'Секция',
      newStart: '18:00',
      newEnd: '19:00',
    });
    const recurrences = db
      .prepare('SELECT weekday, week_parity, start_time, end_time FROM event_recurrences WHERE event_id = ?')
      .all(eventId);
    expect(recurrences).toEqual([{ weekday: 2, week_parity: 'any', start_time: '18:00', end_time: '19:00' }]);
    const pastOverride = db
      .prepare("SELECT new_start FROM event_overrides WHERE event_id = ? AND date = '2026-12-16'")
      .get(eventId);
    expect(pastOverride).toEqual({ new_start: '19:00' });
  });

  it('deactivates the series on cancel-series', () => {
    const eventId = addRecurringEvent();
    applyDraft(db, {
      action: 'cancel-series',
      personId: misha.id,
      personName: 'Миша',
      eventId,
      eventTitle: 'Секция',
    });
    expect(getDaySchedule(db, '2026-12-30', { personIds: [misha.id] })).toHaveLength(0);
  });
});

describe('reportChangeToOwner (5.3)', () => {
  const change = {
    action: 'edit-day' as const,
    personName: 'Миша',
    eventTitle: 'Секция',
    date: '2026-12-23',
    summary: 'перенёс «Секция» 23 декабря (ср): 17:00–18:00 → 18:00–19:00 (только этот день)',
  };

  it('notifies the owner in personal chat about member changes', async () => {
    const sent: { chatId: number; text: string }[] = [];
    const sender = { sendText: async (chatId: number, text: string) => void sent.push({ chatId, text }) } as never;
    await reportChangeToOwner(db, sender, change, misha);
    expect(sent).toEqual([{ chatId: 1, text: buildOwnerNotice(change, 'Миша') }]);
    expect(sent[0].text).toContain('Миша');
    expect(sent[0].text).toContain('перенёс');
  });

  it('skips the notice for owner-initiated changes', async () => {
    const sent: unknown[] = [];
    const sender = { sendText: async () => void sent.push(1) } as never;
    await reportChangeToOwner(db, sender, change, owner);
    expect(sent).toHaveLength(0);
  });

  it('queues a scheduled retry when delivery fails, keeping the change', async () => {
    const sender = { sendText: async () => Promise.reject(new Error('MAX down')) } as never;
    await reportChangeToOwner(db, sender, change, misha);
    const job = db
      .prepare("SELECT type, payload FROM scheduled_jobs WHERE type = 'owner_notice'")
      .get() as { type: string; payload: string } | undefined;
    expect(job?.type).toBe('owner_notice');
    expect(JSON.parse(job!.payload)).toEqual({ chatId: 1, text: buildOwnerNotice(change, 'Миша') });
  });

  it('the queued notice is delivered by the job executor', async () => {
    const sent: string[] = [];
    const sender = { sendText: async (_chatId: number, text: string) => void sent.push(text) } as never;
    const executor = createJobExecutor({ db, sender, persons: new PersonsRepo(db) } as never);
    await executor({
      id: 'j1',
      type: 'owner_notice',
      payload: JSON.stringify({ chatId: 1, text: '⚡ привет' }),
      run_at: '',
      available_at: null,
      dedupe_key: 'k',
      status: 'pending',
      attempts: 0,
    });
    expect(sent).toEqual(['⚡ привет']);
  });
});
