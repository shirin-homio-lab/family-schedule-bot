import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo, type Person } from '../../src/storage/repositories/persons.js';
import {
  resolvePerson,
  canWrite,
  findEventCandidates,
  eventOccursOn,
  nextOccurrence,
} from '../../src/nl/resolve.js';
import { buildAnswerPacket } from '../../src/nl/queryData.js';
import { replacePersonalVisibility } from '../../src/core/personalVisibility.js';
import { buildPersonalScope } from '../../src/bot/query.js';
import { randomUUID } from 'node:crypto';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let owner: Person;
let masha: Person;
let misha: Person;

function addEvent(personId: string, title: string, opts: Record<string, unknown> = {}): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, date, all_day, start_time, end_time, needs_confirmation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    id,
    personId,
    title,
    (opts.type as string) ?? 'training',
    (opts.kind as string) ?? 'recurring',
    (opts.date as string | null) ?? null,
    opts.allDay ? 1 : 0,
    (opts.start as string | null) ?? '17:00',
    (opts.end as string | null) ?? '18:00',
  );
  if (opts.weekday !== undefined) {
    db.prepare(
      'INSERT INTO event_recurrences (id, event_id, weekday, week_parity, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(randomUUID(), id, opts.weekday as number, (opts.parity as string) ?? 'any', '17:00', '18:00');
  }
  return id;
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  owner = persons.create({ name: 'Папа', binding_status: 'active', is_owner: true });
  masha = persons.create({ name: 'Маша', binding_status: 'active' });
  misha = persons.create({ name: 'Миша', binding_status: 'active' });
});

describe('resolvePerson (4.1)', () => {
  const scope = (list: Person[]) => ({ channelTz: 'Europe/Moscow', persons: list });

  it('resolves exact and partial names among visible persons', () => {
    const s = scope([masha, misha]);
    expect(resolvePerson(s, 'Маша', owner)).toMatchObject({ ok: true, person: masha });
    expect(resolvePerson(s, 'маш', owner)).toMatchObject({ ok: true, person: masha });
  });

  it('fails on a hidden person, indistinguishably from a nonexistent one', () => {
    const s = scope([misha]); // Маша скрыта
    expect(resolvePerson(s, 'Маша', misha)).toEqual({
      ok: false,
      failure: { code: 'person_not_found', name: 'Маша' },
    });
    expect(resolvePerson(s, 'Гоша', misha)).toEqual({
      ok: false,
      failure: { code: 'person_not_found', name: 'Гоша' },
    });
  });

  it('treats a missing person as "about me"', () => {
    expect(resolvePerson(scope([masha]), undefined, misha)).toMatchObject({
      ok: true,
      person: misha,
    });
  });
});

describe('canWrite (4.1)', () => {
  it('owner writes everything, member only own', () => {
    expect(canWrite(owner, masha)).toBe(true);
    expect(canWrite(masha, misha)).toBe(false);
    expect(canWrite(masha, masha)).toBe(true);
  });
});

describe('eventOccursOn / findEventCandidates (4.1)', () => {
  it('respects weekday, parity and cancel overrides', () => {
    // 2026-12-23 — среда (weekday 2), 23 — нечётное число
    const id = addEvent(misha.id, 'Секция', { weekday: 2 });
    expect(eventOccursOn(db, id, 'recurring', '2026-12-23')).toBe(true);
    expect(eventOccursOn(db, id, 'recurring', '2026-12-24')).toBe(false);

    db.prepare(
      "INSERT INTO event_overrides (id, event_id, date, action) VALUES (?, ?, '2026-12-23', 'cancel')",
    ).run(randomUUID(), id);
    expect(eventOccursOn(db, id, 'recurring', '2026-12-23')).toBe(false);
  });

  it('filters candidates by title and date', () => {
    addEvent(misha.id, 'Секция', { weekday: 2 });
    addEvent(misha.id, 'Тренировка', { weekday: 3 });
    const all = findEventCandidates(db, misha.id, undefined, undefined);
    expect(all).toHaveLength(2);
    const named = findEventCandidates(db, misha.id, 'секция', undefined);
    expect(named).toHaveLength(1);
    expect(named[0].title).toBe('Секция');
    const onDate = findEventCandidates(db, misha.id, undefined, '2026-12-23');
    expect(onDate.map((c) => c.title)).toEqual(['Секция']);
  });

  it('finds next occurrence for series', () => {
    const id = addEvent(misha.id, 'Секция', { weekday: 2 });
    expect(nextOccurrence(db, id, 'recurring', '2026-12-23')).toBe('2026-12-30');
  });
});

describe('buildAnswerPacket (4.2)', () => {
  it('contains only filtered schedule data for the target', () => {
    addEvent(misha.id, 'Секция', { weekday: 2 });
    addEvent(masha.id, 'Кружок', { weekday: 2, type: 'club' });
    const scope = { channelTz: 'Europe/Moscow', persons: [misha] };
    const packet = buildAnswerPacket(
      db,
      { kind: 'query', person: 'Миша' },
      scope,
      owner,
      misha,
      '2026-12-23',
    );
    expect(packet.days).toHaveLength(1);
    expect(packet.days[0].items.map((i) => i.title)).toEqual(['Секция']);
  });

  it('excludes events hidden via hidden_events', () => {
    const eventId = addEvent(misha.id, 'Секция', { weekday: 2 });
    db.prepare(
      'INSERT INTO hidden_events (viewer_person_id, event_id) VALUES (?, ?)',
    ).run(masha.id, eventId);
    const scope = buildPersonalScope(db, masha);
    const packet = buildAnswerPacket(
      db,
      { kind: 'query' },
      scope,
      masha,
      masha,
      '2026-12-23',
    );
    expect(packet.days).toHaveLength(0);
  });

  it('hides invisible persons from personal scope entirely', () => {
    addEvent(misha.id, 'Секция', { weekday: 2 });
    replacePersonalVisibility(db, masha.id, [{ person_id: misha.id, visible: false }], []);
    const scope = buildPersonalScope(db, masha);
    expect(scope.persons.map((p) => p.id)).not.toContain(misha.id);
  });
});
