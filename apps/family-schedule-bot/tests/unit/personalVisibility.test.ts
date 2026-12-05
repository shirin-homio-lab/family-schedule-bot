import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import {
  visibleTargetsForViewer,
  hiddenEventIdsForViewer,
  replacePersonalVisibility,
} from '../../src/core/personalVisibility.js';
import { getDaySchedule } from '../../src/core/schedule.js';
import { todayInTz, weekdayOf } from '../../src/core/time.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let grandmaId: string;
let mashaId: string;
let papaId: string;
let papaEventId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  grandmaId = persons.create({ name: 'Бабушка', binding_status: 'active' }).id;
  mashaId = persons.create({ name: 'Маша', binding_status: 'active' }).id;
  papaId = persons.create({ name: 'Папа', binding_status: 'active' }).id;

  papaEventId = randomUUID();
  const today = todayInTz('Europe/Moscow');
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
     VALUES (?, ?, 'Работа', 'work', 'recurring', 0, '09:00', '18:00')`,
  ).run(papaEventId, papaId);
  db.prepare(
    'INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, ?)',
  ).run(randomUUID(), papaEventId, weekdayOf(today), 'any');
});

describe('personal visibility (FR-018б)', () => {
  it('viewer sees everyone by default, including self', () => {
    const names = visibleTargetsForViewer(db, grandmaId).map((p) => p.name);
    expect(names).toEqual(['Бабушка', 'Маша', 'Папа']);
  });

  it('hidden target disappears from targets', () => {
    replacePersonalVisibility(db, grandmaId, [{ person_id: papaId, visible: false }], []);
    const names = visibleTargetsForViewer(db, grandmaId).map((p) => p.name);
    expect(names).toEqual(['Бабушка', 'Маша']);
  });

  it('self stays visible even with explicit hide rule', () => {
    replacePersonalVisibility(db, grandmaId, [{ person_id: grandmaId, visible: false }], []);
    const names = visibleTargetsForViewer(db, grandmaId).map((p) => p.name);
    expect(names).toContain('Бабушка');
  });

  it('hidden events are excluded from schedule for the viewer', () => {
    replacePersonalVisibility(db, grandmaId, [], [papaEventId]);
    const hidden = hiddenEventIdsForViewer(db, grandmaId);
    const today = todayInTz('Europe/Moscow');
    const items = getDaySchedule(db, today, {
      personIds: visibleTargetsForViewer(db, grandmaId).map((p) => p.id),
      hiddenEventIds: hidden,
    });
    expect(items.map((i) => i.title)).not.toContain('Работа');
  });

  it('replace is idempotent (full replace semantics)', () => {
    replacePersonalVisibility(db, grandmaId, [{ person_id: papaId, visible: false }], [papaEventId]);
    replacePersonalVisibility(db, grandmaId, [], []);
    expect(visibleTargetsForViewer(db, grandmaId)).toHaveLength(3);
    expect(hiddenEventIdsForViewer(db, grandmaId).size).toBe(0);
  });
});
