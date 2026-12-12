import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { addDays, localToUtcIso, todayInTz, weekdayOf, weekParity } from './time.js';

interface RuleRow {
  id: string;
  person_id: string;
  rule_type: 'weekend_duty' | 'holidays';
  weekday: number | null;
  time_of_day: string;
  days_before: number | null;
  response_deadline_hours: number | null;
  timezone: string;
}

export function personHasPendingEventOn(db: Db, personId: string, date: string): boolean {
  const events = db
    .prepare(
      "SELECT id, kind, date FROM events WHERE person_id = ? AND active = 1 AND needs_confirmation = 1",
    )
    .all(personId) as { id: string; kind: string; date: string | null }[];
  const wd = weekdayOf(date);
  const parity = weekParity(date);
  for (const event of events) {
    if (event.kind === 'once') {
      if (event.date === date) return true;
      continue;
    }
    const match = db
      .prepare(
        `SELECT 1 FROM event_recurrences WHERE event_id = ? AND weekday = ?
         AND (week_parity = 'any' OR week_parity = ?) LIMIT 1`,
      )
      .get(event.id, wd, parity);
    if (match) return true;
  }
  return false;
}

function consecutiveHolidayChain(db: Db, startDate: string): string[] {
  const chain: string[] = [];
  let date = startDate;
  for (let i = 0; i < 31; i += 1) {
    const row = db.prepare('SELECT date FROM holidays WHERE date = ?').get(date);
    if (!row) break;
    chain.push(date);
    date = addDays(date, 1);
  }
  return chain;
}

function insertJob(db: Db, type: string, payload: object, runAt: string, dedupeKey: string): void {
  db.prepare(
    'INSERT OR IGNORE INTO scheduled_jobs (id, type, payload, run_at, dedupe_key) VALUES (?, ?, ?, ?, ?)',
  ).run(randomUUID(), type, JSON.stringify(payload), runAt, dedupeKey);
}

export function ensureConfirmationJobs(db: Db, now: Date = new Date()): void {
  const rules = db
    .prepare(
      `SELECT cr.*, p.timezone FROM confirmation_rules cr
       JOIN persons p ON p.id = cr.person_id
       WHERE cr.active = 1 AND p.active = 1`,
    )
    .all() as RuleRow[];

  for (const rule of rules) {
    const today = todayInTz(rule.timezone, now);
    if (rule.rule_type === 'weekend_duty') {
      const wd = weekdayOf(today);
      if (wd !== rule.weekday) continue;
      const dates = [addDays(today, 5 - wd), addDays(today, 6 - wd)].filter((d) =>
        personHasPendingEventOn(db, rule.person_id, d),
      );
      if (dates.length === 0) continue;
      insertJob(
        db,
        'confirmation_request',
        {
          personId: rule.person_id,
          dates,
          source: 'duty',
          responseDeadlineHours: rule.response_deadline_hours,
        },
        localToUtcIso(today, rule.time_of_day, rule.timezone),
        `confirm:${rule.id}:${today}`,
      );
    } else {
      const horizon = addDays(today, 60);
      const holidays = db
        .prepare('SELECT date FROM holidays WHERE date >= ? AND date <= ? ORDER BY date')
        .all(today, horizon) as { date: string }[];
      const holidaySet = new Set(holidays.map((h) => h.date));
      for (const { date } of holidays) {
        if (holidaySet.has(addDays(date, -1))) continue; // только голова цепочки
        const trigger = addDays(date, -(rule.days_before ?? 5));
        if (trigger < today) continue;
        const dates = consecutiveHolidayChain(db, date).filter((d) =>
          personHasPendingEventOn(db, rule.person_id, d),
        );
        if (dates.length === 0) continue;
        insertJob(
          db,
          'confirmation_request',
          {
          personId: rule.person_id,
          dates,
          source: 'holiday',
          responseDeadlineHours: rule.response_deadline_hours,
        },
          localToUtcIso(trigger, rule.time_of_day, rule.timezone),
          `confirm-h:${rule.id}:${date}`,
        );
      }
    }
  }

  const owner = db
    .prepare('SELECT timezone FROM persons WHERE is_owner = 1')
    .get() as { timezone: string } | undefined;
  if (owner) {
    const today = todayInTz(owner.timezone, now);
    const year = Number(today.slice(0, 4));
    const target = today <= `${year}-12-01` ? year : year + 1;
    insertJob(
      db,
      'holiday_reminder',
      { year: target + 1 },
      localToUtcIso(`${target}-12-01`, '10:00', owner.timezone),
      `holiday-reminder:${target}`,
    );
  }
}

export interface CreatedRequest {
  requestId: string;
  pendingDayIds: { id: string; date: string }[];
}

function insertConfirmationRequest(
  db: Db,
  personId: string,
  dates: string[],
  source: 'duty' | 'holiday',
  responseDeadlineHours?: number | null,
  now: Date = new Date(),
): CreatedRequest | null {
  const person = db.prepare('SELECT timezone FROM persons WHERE id = ?').get(personId) as
    | { timezone: string }
    | undefined;
  if (!person || dates.length === 0) return null;

  const requestId = randomUUID();
  const deadline = responseDeadlineHours
    ? new Date(now.getTime() + responseDeadlineHours * 3600_000).toISOString()
    : localToUtcIso(dates[0], '00:00', person.timezone);
  const pendingDayIds: { id: string; date: string }[] = [];
  db.prepare(
    "INSERT INTO confirmation_requests (id, person_id, sent_at, deadline, status) VALUES (?, ?, ?, ?, 'sent')",
  ).run(requestId, personId, now.toISOString(), deadline);
  for (const date of dates) {
    const id = randomUUID();
    const res = db
      .prepare(
        `INSERT OR IGNORE INTO pending_days (id, person_id, date, source, status, request_id)
         VALUES (?, ?, ?, ?, 'awaiting', ?)`,
      )
      .run(id, personId, date, source, requestId) as { changes?: number };
    if ((res?.changes ?? 0) === 1) pendingDayIds.push({ id, date });
  }
  return pendingDayIds.length > 0 ? { requestId, pendingDayIds } : null;
}

export function createConfirmationRequest(
  db: Db,
  personId: string,
  dates: string[],
  source: 'duty' | 'holiday',
  responseDeadlineHours?: number | null,
  now: Date = new Date(),
): CreatedRequest | null {
  db.exec('BEGIN');
  try {
    const created = insertConfirmationRequest(
      db,
      personId,
      dates,
      source,
      responseDeadlineHours,
      now,
    );
    if (!created) {
      db.exec('ROLLBACK');
      return null;
    }
    db.exec('COMMIT');
    return created;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function recreateConfirmationRequests(db: Db, personId: string): CreatedRequest[] {
  const awaiting = db
    .prepare("SELECT date, source FROM pending_days WHERE person_id = ? AND status = 'awaiting' ORDER BY date")
    .all(personId) as { date: string; source: 'duty' | 'holiday' }[];
  const bySource = new Map<string, string[]>();
  for (const row of awaiting) {
    bySource.set(row.source, [...(bySource.get(row.source) ?? []), row.date]);
  }
  if (bySource.size === 0) return [];

  db.exec('BEGIN');
  try {
    const created: CreatedRequest[] = [];
    for (const [source, dates] of bySource) {
      const oldRequests = db
        .prepare(
          "SELECT DISTINCT request_id FROM pending_days WHERE person_id = ? AND source = ? AND status = 'awaiting' AND request_id IS NOT NULL",
        )
        .all(personId, source) as { request_id: string }[];
      db.prepare("DELETE FROM pending_days WHERE person_id = ? AND status = 'awaiting' AND source = ?").run(
        personId,
        source,
      );
      const request = insertConfirmationRequest(db, personId, dates, source as 'duty' | 'holiday');
      if (request) created.push(request);
      for (const old of oldRequests) {
        db.prepare("UPDATE confirmation_requests SET status = 'expired' WHERE id = ?").run(old.request_id);
      }
    }
    db.exec('COMMIT');
    return created;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function resolvePendingDay(
  db: Db,
  pendingDayId: string,
  work: boolean,
  now: Date = new Date(),
): boolean {
  const pending = db
    .prepare(
      `SELECT pd.request_id, cr.deadline, cr.status AS request_status
       FROM pending_days pd
       LEFT JOIN confirmation_requests cr ON cr.id = pd.request_id
       WHERE pd.id = ? AND pd.status = 'awaiting'`,
    )
    .get(pendingDayId) as
    | { request_id: string | null; deadline: string | null; request_status: string | null }
    | undefined;
  if (!pending) return false;
  if (
    pending.request_status === 'expired' ||
    (pending.deadline !== null && pending.deadline <= now.toISOString())
  ) {
    if (pending.request_id) {
      db.prepare("UPDATE confirmation_requests SET status = 'expired' WHERE id = ?").run(
        pending.request_id,
      );
    }
    return false;
  }

  const status = work ? 'confirmed' : 'declined';
  const res = db
    .prepare(
      "UPDATE pending_days SET status = ?, resolved_at = ? WHERE id = ? AND status = 'awaiting'",
    )
    .run(status, now.toISOString(), pendingDayId) as { changes?: number };
  if ((res?.changes ?? 0) !== 1) return false;

  if (pending.request_id) {
    const awaiting = db
      .prepare(
        "SELECT COUNT(*) AS c FROM pending_days WHERE request_id = ? AND status = 'awaiting'",
      )
      .get(pending.request_id) as { c: number };
    if (awaiting.c === 0) {
      db.prepare("UPDATE confirmation_requests SET status = 'answered' WHERE id = ?").run(
        pending.request_id,
      );
    }
  }
  return true;
}
