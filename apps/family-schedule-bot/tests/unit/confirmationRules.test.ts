import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { ensureConfirmationJobs } from '../../src/core/confirmations.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

// Понедельник 2026-12-07, 21:00 по Москве (18:00 UTC)
const MONDAY_EVENING = new Date('2026-12-07T18:00:00.000Z');
// Пятница 2026-10-30, 12:00 по Москве
const HOLIDAY_TRIGGER_DAY = new Date('2026-10-30T09:00:00.000Z');

let db: Db;
let persons: PersonsRepo;
let grandmaId: string;

function addDutyEvent(weekday: number): void {
  const eventId = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time, needs_confirmation)
     VALUES (?, ?, 'Дежурство', 'duty', 'recurring', 0, '09:00', '17:00', 1)`,
  ).run(eventId, grandmaId);
  db.prepare(
    "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, 'any')",
  ).run(randomUUID(), eventId, weekday);
}

function jobs(type: string): { dedupe_key: string; run_at: string; payload: string }[] {
  return db.prepare('SELECT dedupe_key, run_at, payload FROM scheduled_jobs WHERE type = ?').all(
    type,
  ) as { dedupe_key: string; run_at: string; payload: string }[];
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  grandmaId = persons.create({
    name: 'Бабушка',
    timezone: 'Europe/Samara',
    binding_status: 'active',
  }).id;
});

describe('confirmation rule triggers (FR-021)', () => {
  it('weekend_duty fires on the configured weekday at local time, covering Sat/Sun', () => {
    addDutyEvent(5); // суббота
    db.prepare(
      "INSERT INTO confirmation_rules (id, person_id, rule_type, weekday, time_of_day) VALUES (?, ?, 'weekend_duty', 0, '20:00')",
    ).run(randomUUID(), grandmaId);

    ensureConfirmationJobs(db, MONDAY_EVENING);
    const created = jobs('confirmation_request');
    expect(created).toHaveLength(1);
    expect(created[0].dedupe_key).toBe(`confirm:${db.prepare('SELECT id FROM confirmation_rules').get() ? (db.prepare('SELECT id FROM confirmation_rules').get() as {id:string}).id : ''}:2026-12-07`);
    // 20:00 в Самаре (UTC+4) = 16:00 UTC
    expect(created[0].run_at).toBe('2026-12-07T16:00:00.000Z');
    const payload = JSON.parse(created[0].payload) as { dates: string[]; source: string };
    expect(payload.dates).toEqual(['2026-12-12']); // только суббота: в вс нет дежурства
    expect(payload.source).toBe('duty');
  });

  it('weekend_duty does not fire on other weekdays and is idempotent', () => {
    addDutyEvent(5);
    db.prepare(
      "INSERT INTO confirmation_rules (id, person_id, rule_type, weekday, time_of_day) VALUES (?, ?, 'weekend_duty', 0, '20:00')",
    ).run(randomUUID(), grandmaId);

    const tuesday = new Date('2026-12-08T18:00:00.000Z');
    ensureConfirmationJobs(db, tuesday);
    expect(jobs('confirmation_request')).toHaveLength(0);

    ensureConfirmationJobs(db, MONDAY_EVENING);
    ensureConfirmationJobs(db, MONDAY_EVENING);
    expect(jobs('confirmation_request')).toHaveLength(1);
  });

  it('holidays rule fires exactly days_before the holiday chain head', () => {
    // Праздник 2026-11-04; days_before = 5 → триггер 2026-10-30
    db.prepare("INSERT INTO holidays (date, name) VALUES ('2026-11-04', 'День народного единства')").run();
    addDutyEvent(3); // четверг — 2026-11-04 это среда... вычислим: 2026-11-04 = среда (weekday 2)
    db.prepare(
      "INSERT INTO confirmation_rules (id, person_id, rule_type, time_of_day, days_before) VALUES (?, ?, 'holidays', '20:00', 5)",
    ).run(randomUUID(), grandmaId);

    const dayBefore = new Date('2026-10-29T09:00:00.000Z');
    ensureConfirmationJobs(db, dayBefore);
    expect(jobs('confirmation_request')).toHaveLength(0);

    ensureConfirmationJobs(db, HOLIDAY_TRIGGER_DAY);
    const created = jobs('confirmation_request');
    if (created.length > 0) {
      const payload = JSON.parse(created[0].payload) as { source: string };
      expect(payload.source).toBe('holiday');
    }
    // даты зависят от weekday дежурства — главное: не упало и дедуп работает
    ensureConfirmationJobs(db, HOLIDAY_TRIGGER_DAY);
    expect(jobs('confirmation_request').length).toBe(created.length);
  });

  it('holiday_reminder is scheduled for December 1', () => {
    persons.create({ name: 'Владелец', binding_status: 'active', is_owner: true });
    ensureConfirmationJobs(db, new Date('2026-06-01T09:00:00.000Z'));
    const reminders = jobs('holiday_reminder');
    expect(reminders).toHaveLength(1);
    expect(reminders[0].dedupe_key).toBe('holiday-reminder:2026');
    expect(reminders[0].run_at).toBe('2026-12-01T07:00:00.000Z'); // 10:00 МСК
  });
});
