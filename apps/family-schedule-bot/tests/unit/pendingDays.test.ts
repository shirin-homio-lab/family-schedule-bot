import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { getDaySchedule } from '../../src/core/schedule.js';
import {
  createConfirmationRequest,
  recreateConfirmationRequests,
  resolvePendingDay,
} from '../../src/core/confirmations.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const SATURDAY = '2026-12-12';

let db: Db;
let grandmaId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  const persons = new PersonsRepo(db);
  grandmaId = persons.create({ name: 'Бабушка', binding_status: 'active' }).id;

  const eventId = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time, needs_confirmation)
     VALUES (?, ?, 'Дежурство', 'duty', 'recurring', 0, '09:00', '17:00', 1)`,
  ).run(eventId, grandmaId);
  db.prepare(
    "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 5, 'any')",
  ).run(randomUUID(), eventId);
});

describe('pending days in schedule (FR-008, FR-012)', () => {
  it('day with needs_confirmation but no request is marked awaiting', () => {
    const [item] = getDaySchedule(db, SATURDAY);
    expect(item.pending).toBe('awaiting');
  });

  it('awaiting after request creation is marked, confirmed clears the mark', () => {
    const created = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty')!;
    expect(created.pendingDayIds).toHaveLength(1);
    expect(getDaySchedule(db, SATURDAY)[0].pending).toBe('awaiting');

    resolvePendingDay(db, created.pendingDayIds[0].id, true, new Date('2026-12-08T12:00:00.000Z'));
    expect(getDaySchedule(db, SATURDAY)[0].pending).toBe('confirmed');
  });

  it('declined day hides the event', () => {
    const created = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty')!;
    resolvePendingDay(db, created.pendingDayIds[0].id, false, new Date('2026-12-08T12:00:00.000Z'));
    expect(getDaySchedule(db, SATURDAY)).toHaveLength(0);
  });

  it('second resolve attempt is rejected', () => {
    const created = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty')!;
    expect(resolvePendingDay(db, created.pendingDayIds[0].id, true, new Date('2026-12-08T12:00:00.000Z'))).toBe(true);
    expect(resolvePendingDay(db, created.pendingDayIds[0].id, false, new Date('2026-12-08T12:00:00.000Z'))).toBe(false);
  });

  it('request becomes answered when all days resolved', () => {
    const sunday = '2026-12-13';
    const eventId = randomUUID();
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time, needs_confirmation)
       VALUES (?, ?, 'Дежурство вс', 'duty', 'recurring', 0, '09:00', '17:00', 1)`,
    ).run(eventId, grandmaId);
    db.prepare(
      "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, 6, 'any')",
    ).run(randomUUID(), eventId);

    const created = createConfirmationRequest(db, grandmaId, [SATURDAY, sunday], 'duty')!;
    expect(created.pendingDayIds).toHaveLength(2);
    resolvePendingDay(db, created.pendingDayIds[0].id, true, new Date('2026-12-08T12:00:00.000Z'));
    let req = db
      .prepare('SELECT status FROM confirmation_requests WHERE id = ?')
      .get(created.requestId) as { status: string };
    expect(req.status).toBe('sent');
    resolvePendingDay(db, created.pendingDayIds[1].id, false, new Date('2026-12-08T12:00:00.000Z'));
    req = db
      .prepare('SELECT status FROM confirmation_requests WHERE id = ?')
      .get(created.requestId) as { status: string };
    expect(req.status).toBe('answered');
  });

  it('duplicate request for same dates is not created', () => {
    const first = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty');
    expect(first).not.toBeNull();
    const second = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty');
    expect(second).toBeNull();
  });

  it('re-request expires the old request and rejects its buttons', () => {
    const old = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty')!;
    const [recreated] = recreateConfirmationRequests(db, grandmaId);

    expect(recreated.pendingDayIds).toHaveLength(1);
    expect(recreated.requestId).not.toBe(old.requestId);
    expect(
      (db.prepare('SELECT status FROM confirmation_requests WHERE id = ?').get(old.requestId) as { status: string })
        .status,
    ).toBe('expired');
    expect(resolvePendingDay(db, old.pendingDayIds[0].id, true)).toBe(false);
    expect(resolvePendingDay(db, recreated.pendingDayIds[0].id, true, new Date('2026-12-08T12:00:00.000Z'))).toBe(true);
  });

  it('re-request rolls back old days and requests on a database error', () => {
    const old = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty')!;
    db.exec(`
      CREATE TRIGGER fail_recreated_pending_day
      BEFORE INSERT ON pending_days
      WHEN NEW.request_id != '${old.requestId}'
      BEGIN
        SELECT RAISE(ABORT, 're-request failed');
      END
    `);

    expect(() => recreateConfirmationRequests(db, grandmaId)).toThrow('re-request failed');
    expect(
      db.prepare("SELECT status FROM pending_days WHERE id = ?").get(old.pendingDayIds[0].id),
    ).toEqual({ status: 'awaiting' });
    expect(
      db.prepare('SELECT status FROM confirmation_requests WHERE id = ?').get(old.requestId),
    ).toEqual({ status: 'sent' });
    expect(db.prepare('SELECT COUNT(*) AS count FROM pending_days').get()).toEqual({ count: 1 });
  });

  it('accepts an answer before the configured deadline', () => {
    const sentAt = new Date('2026-12-07T18:00:00.000Z');
    const created = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty', 2, sentAt)!;
    const request = db.prepare('SELECT deadline FROM confirmation_requests WHERE id = ?').get(created.requestId) as {
      deadline: string;
    };
    expect(request.deadline).toBe('2026-12-07T20:00:00.000Z');
    expect(
      resolvePendingDay(db, created.pendingDayIds[0].id, true, new Date('2026-12-07T19:59:00.000Z')),
    ).toBe(true);
  });

  it('rejects an answer after the configured deadline', () => {
    const sentAt = new Date('2026-12-07T18:00:00.000Z');
    const created = createConfirmationRequest(db, grandmaId, [SATURDAY], 'duty', 1, sentAt)!;
    expect(
      resolvePendingDay(db, created.pendingDayIds[0].id, true, new Date('2026-12-07T19:00:00.000Z')),
    ).toBe(false);
    expect(
      (db.prepare('SELECT status FROM confirmation_requests WHERE id = ?').get(created.requestId) as { status: string })
        .status,
    ).toBe('expired');
    expect(getDaySchedule(db, SATURDAY)[0].pending).toBe('awaiting');
  });
});
