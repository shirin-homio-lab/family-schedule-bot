import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';
import type { QueryScope } from '../bot/query.js';
import type { Intent } from './intent.js';
import { weekdayOf, weekParity, addDays } from '../core/time.js';

export interface EventCandidate {
  id: string;
  personId: string;
  title: string;
  kind: 'once' | 'recurring';
  date: string | null;
}

// Двухступенчатая логика отказов (спека family-access):
// 1) цели нет в видимом scope → «не нашёл», неотличимо от несуществующей;
// 2) цель видима, но не writable → понятный отказ без лишних деталей.
export type ResolveFailure =
  | { code: 'person_not_found'; name: string }
  | { code: 'event_not_found' }
  | { code: 'not_writable'; personName: string };

export type PersonResolveFailure = { code: 'person_not_found'; name: string };

export type ResolveOutcome =
  | { ok: true; person: Person }
  | { ok: false; failure: PersonResolveFailure };

function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('ru');
}

// Имена разрешаются только среди видимых участников scope: скрытый участник
// неотличим от несуществующего.
export function resolvePerson(
  scope: QueryScope,
  name: string | undefined,
  viewer: Person,
): ResolveOutcome {
  if (!name) return { ok: true, person: viewer };
  const wanted = normalizeName(name);
  const exact = scope.persons.find((p) => normalizeName(p.name) === wanted);
  const partial = exact ?? scope.persons.find((p) => normalizeName(p.name).includes(wanted));
  if (!partial) {
    return { ok: false, failure: { code: 'person_not_found', name } };
  }
  return { ok: true, person: partial };
}

export function canWrite(viewer: Person, person: Person): boolean {
  return viewer.is_owner === 1 || person.id === viewer.id;
}

interface EventRow {
  id: string;
  person_id: string;
  title: string;
  kind: string;
  date: string | null;
  active: number;
}

interface RecurrenceRow {
  weekday: number;
  week_parity: string;
}

interface OverrideRow {
  action: string;
}

// Учитывает повторения и отмены оверрайдов; перенос (reschedule) день не убирает.
export function eventOccursOn(db: Db, eventId: string, kind: string, date: string): boolean {
  const event = db.prepare('SELECT date FROM events WHERE id = ?').get(eventId) as
    | { date: string | null }
    | undefined;
  if (!event) return false;
  if (kind === 'once') return event.date === date;

  const wd = weekdayOf(date);
  const parity = weekParity(date);
  const match = db
    .prepare(
      `SELECT 1 FROM event_recurrences WHERE event_id = ? AND weekday = ?
       AND (week_parity = 'any' OR week_parity = ?) LIMIT 1`,
    )
    .get(eventId, wd, parity);
  if (!match) return false;
  const override = db
    .prepare("SELECT action FROM event_overrides WHERE event_id = ? AND date = ? AND action = 'cancel'")
    .get(eventId, date) as OverrideRow | undefined;
  return !override;
}

export function findEventCandidates(
  db: Db,
  personId: string,
  eventName: string | undefined,
  date: string | undefined,
): EventCandidate[] {
  const rows = db
    .prepare('SELECT id, person_id, title, kind, date FROM events WHERE person_id = ? AND active = 1')
    .all(personId) as EventRow[];
  const wanted = eventName ? normalizeName(eventName) : null;
  return rows
    .filter((row) => {
      if (wanted && !normalizeName(row.title).includes(wanted)) return false;
      if (date && !eventOccursOn(db, row.id, row.kind, date)) return false;
      return true;
    })
    .map((row) => ({
      id: row.id,
      personId: row.person_id,
      title: row.title,
      kind: row.kind as 'once' | 'recurring',
      date: row.date,
    }));
}

// Дата по умолчанию для вопросов: сегодня, если дата не указана.
export function intentDateOrToday(intent: Intent, today: string): string {
  return intent.date ?? today;
}

// Диапазон вопроса: одна дата либо 7 дней с указанной (неделя).
export function intentDateRange(intent: Intent, today: string): { start: string; days: number } {
  if (intent.date) return { start: intent.date, days: 1 };
  return { start: today, days: 7 };
}

// Следующая дата события для серий (для черновиков «в следующую среду»).
export function nextOccurrence(
  db: Db,
  eventId: string,
  kind: string,
  afterDate: string,
): string | null {
  for (let i = 0; i < 60; i += 1) {
    const date = addDays(afterDate, i + 1);
    if (eventOccursOn(db, eventId, kind, date)) return date;
  }
  return null;
}
