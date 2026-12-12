import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { buildDaySummary, buildEmptyDayText } from '../../src/core/summary.js';
import { splitText } from '../../src/bot/sender.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const MONDAY = '2026-12-07';

let db: Db;
let persons: PersonsRepo;

function addEvent(personId: string, title: string, start: string, end: string): void {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
     VALUES (?, ?, ?, 'club', 'recurring', 0, ?, ?)`,
  ).run(id, personId, title, start, end);
  db.prepare(
    "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 0, 'any')",
  ).run(randomUUID(), id);
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
});

describe('buildDaySummary', () => {
  it('renders header, groups by person, sorts by time', () => {
    const masha = persons.create({ name: 'Маша', binding_status: 'active' }).id;
    addEvent(masha, 'Плавание', '17:00', '18:30');
    addEvent(masha, 'Английский', '10:00', '11:00');
    const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
    expect(text).toContain('**📅 Сегодня, 7 декабря (пн)**');
    expect(text).toContain('**Маша**');
    expect(text!.indexOf('Английский')).toBeLessThan(text!.indexOf('Плавание'));
    expect(text).toContain('• 🎨 Плавание — 17:00–18:30');
  });

  it('renders all-day events without time', () => {
    const papa = persons.create({ name: 'Папа', binding_status: 'active' }).id;
    const id = randomUUID();
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, all_day) VALUES (?, ?, 'Удалёнка', 'remote_work', 'recurring', 1)`,
    ).run(id, papa);
    db.prepare(
      "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 0, 'any')",
    ).run(randomUUID(), id);
    const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
    expect(text).toContain('• 💻 Удалёнка — весь день');
  });

  it('marks timezone when person tz differs from channel tz', () => {
    const grandma = persons.create({
      name: 'Бабушка',
      timezone: 'Europe/Samara',
      binding_status: 'active',
    }).id;
    addEvent(grandma, 'Работа', '09:00', '17:00');
    const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
    expect(text).toContain('(время: Бабушка, UTC+4)');
  });

  it('does not mark timezone when tz matches channel', () => {
    const masha = persons.create({ name: 'Маша', binding_status: 'active' }).id;
    addEvent(masha, 'Плавание', '17:00', '18:30');
    const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
    expect(text).not.toContain('UTC+');
  });

  it('marks unconfirmed days', () => {
    const grandma = persons.create({ name: 'Бабушка', binding_status: 'active' }).id;
    const id = randomUUID();
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time, needs_confirmation)
       VALUES (?, ?, 'Дежурство', 'duty', 'recurring', 0, '09:00', '17:00', 1)`,
    ).run(id, grandma);
    db.prepare(
      "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 0, 'any')",
    ).run(randomUUID(), id);
    db.prepare(
      "INSERT INTO pending_days (id, person_id, date, source, status) VALUES (?, ?, ?, 'duty', 'awaiting')",
    ).run(randomUUID(), grandma, MONDAY);
    const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
    expect(text).toContain('🌡️ Дежурство');
    expect(text).toContain('⏳ не подтверждено');
  });

  it('uses the agreed emoji for event types and empty days', () => {
    const person = persons.create({ name: 'Участник', binding_status: 'active' }).id;
    for (const [type, emoji] of [
      ['club', '🎨'],
      ['training', '⚽'],
      ['remote_work', '💻'],
      ['work', '💼'],
      ['duty', '🌡️'],
      ['other', '📌'],
    ] as const) {
      const id = randomUUID();
      db.prepare(
        "INSERT INTO events (id, person_id, title, type, kind, all_day) VALUES (?, ?, ?, ?, 'recurring', 1)",
      ).run(id, person, type, type);
      db.prepare(
        "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 0, 'any')",
      ).run(randomUUID(), id);
      const text = buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' });
      expect(text).toContain(`${emoji} ${type}`);
      db.prepare('DELETE FROM event_recurrences WHERE event_id = ?').run(id);
      db.prepare('DELETE FROM events WHERE id = ?').run(id);
    }
    expect(buildEmptyDayText('today', MONDAY)).toContain('🌤️ Событий нет.');
  });

  it('returns null for empty day', () => {
    expect(
      buildDaySummary(db, MONDAY, { channelTz: 'Europe/Moscow', headerKind: 'today' }),
    ).toBeNull();
  });
});

describe('splitText', () => {
  it('keeps short text as one chunk', () => {
    expect(splitText('привет')).toEqual(['привет']);
  });

  it('splits long text on line boundaries into <=4000 chunks', () => {
    const line = 'x'.repeat(100);
    const text = Array.from({ length: 100 }, () => line).join('\n');
    const chunks = splitText(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4000);
    }
    expect(chunks.join('\n')).toBe(text);
  });

  it('keeps day and person blocks intact when possible', () => {
    const first = `**7 декабря (пн)**\n\n**Маша**\n• ${'x'.repeat(3950)}`;
    const second = `**8 декабря (вт)**\n\n**Папа**\n• Работа — 09:00–18:00`;
    const chunks = splitText(`${first}\n\n${second}`);
    expect(chunks).toEqual([first, second]);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4000);
  });
});
