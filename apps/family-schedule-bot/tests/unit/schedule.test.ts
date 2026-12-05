import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { getDaySchedule } from '../../src/core/schedule.js';
import { weekParity } from '../../src/core/time.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

const MONDAY = '2026-12-07';
const NEXT_MONDAY = '2026-12-14';
const TUESDAY = '2026-12-08';

let db: Db;
let persons: PersonsRepo;
let mamaId: string;

function addEvent(opts: {
  personId: string;
  title?: string;
  kind?: 'recurring' | 'once';
  date?: string;
  allDay?: boolean;
  start?: string | null;
  end?: string | null;
  recurrences?: { weekday: number; parity?: string }[];
  needsConfirmation?: boolean;
}): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, date, all_day, start_time, end_time, needs_confirmation)
     VALUES (?, ?, ?, 'club', ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    opts.personId,
    opts.title ?? 'Событие',
    opts.kind ?? 'recurring',
    opts.date ?? null,
    opts.allDay ? 1 : 0,
    opts.allDay ? null : (opts.start ?? '10:00'),
    opts.allDay ? null : (opts.end ?? '11:00'),
    opts.needsConfirmation ? 1 : 0,
  );
  for (const r of opts.recurrences ?? []) {
    db.prepare(
      'INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, ?)',
    ).run(randomUUID(), id, r.weekday, r.parity ?? 'any');
  }
  return id;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  mamaId = persons.create({ name: 'Мама', binding_status: 'active' }).id;
});

describe('getDaySchedule', () => {
  it('matches recurring event by weekday', () => {
    addEvent({ personId: mamaId, title: 'Плавание', recurrences: [{ weekday: 0 }] });
    expect(getDaySchedule(db, MONDAY).map((i) => i.title)).toEqual(['Плавание']);
    expect(getDaySchedule(db, TUESDAY)).toEqual([]);
  });

  it('respects week parity (even/odd)', () => {
    const parity = weekParity(MONDAY);
    addEvent({ personId: mamaId, title: 'Чётная', recurrences: [{ weekday: 0, parity }] });
    addEvent({
      personId: mamaId,
      title: 'Нечётная',
      recurrences: [{ weekday: 0, parity: parity === 'even' ? 'odd' : 'even' }],
    });
    expect(getDaySchedule(db, MONDAY).map((i) => i.title)).toEqual(['Чётная']);
    expect(getDaySchedule(db, NEXT_MONDAY).map((i) => i.title)).toEqual(['Нечётная']);
  });

  it('matches once events only on their date', () => {
    addEvent({ personId: mamaId, title: 'Разовое', kind: 'once', date: MONDAY });
    expect(getDaySchedule(db, MONDAY)).toHaveLength(1);
    expect(getDaySchedule(db, NEXT_MONDAY)).toHaveLength(0);
  });

  it('applies cancel override', () => {
    const id = addEvent({ personId: mamaId, recurrences: [{ weekday: 0 }] });
    db.prepare(
      "INSERT INTO event_overrides (id, event_id, date, action) VALUES (?, ?, ?, 'cancel')",
    ).run(randomUUID(), id, MONDAY);
    expect(getDaySchedule(db, MONDAY)).toHaveLength(0);
    expect(getDaySchedule(db, NEXT_MONDAY)).toHaveLength(1);
  });

  it('applies reschedule override', () => {
    const id = addEvent({ personId: mamaId, recurrences: [{ weekday: 0 }] });
    db.prepare(
      "INSERT INTO event_overrides (id, event_id, date, action, new_start, new_end) VALUES (?, ?, ?, 'reschedule', '12:00', '13:30')",
    ).run(randomUUID(), id, MONDAY);
    const [item] = getDaySchedule(db, MONDAY);
    expect(item.startTime).toBe('12:00');
    expect(item.endTime).toBe('13:30');
  });

  it('excludes events of inactive persons', () => {
    addEvent({ personId: mamaId, recurrences: [{ weekday: 0 }] });
    persons.softDelete(mamaId);
    expect(getDaySchedule(db, MONDAY)).toHaveLength(0);
  });

  it('returns all-day events without times', () => {
    addEvent({ personId: mamaId, title: 'Удалёнка', allDay: true, recurrences: [{ weekday: 0 }] });
    const [item] = getDaySchedule(db, MONDAY);
    expect(item.allDay).toBe(true);
    expect(item.startTime).toBeNull();
  });

  it('sorts by person then time, all-day first', () => {
    const papaId = persons.create({ name: 'Папа', binding_status: 'active' }).id;
    addEvent({ personId: papaId, title: 'Позднее', start: '18:00', end: '19:00', recurrences: [{ weekday: 0 }] });
    addEvent({ personId: papaId, title: 'Раннее', start: '08:00', end: '09:00', recurrences: [{ weekday: 0 }] });
    addEvent({ personId: papaId, title: 'Весь день', allDay: true, recurrences: [{ weekday: 0 }] });
    const titles = getDaySchedule(db, MONDAY).map((i) => i.title);
    expect(titles).toEqual(['Весь день', 'Раннее', 'Позднее']);
  });
});
