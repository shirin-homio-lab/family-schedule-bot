import type { Db } from '../storage/db.js';
import { weekdayOf, weekParity } from './time.js';

export interface ScheduleItem {
  eventId: string;
  personId: string;
  personName: string;
  personTimezone: string;
  title: string;
  type: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  pending: 'awaiting' | 'confirmed' | null;
}

export interface DayQuery {
  personIds?: string[];
  eventTypes?: string[];
  hiddenEventIds?: ReadonlySet<string>;
}

interface PersonRow {
  id: string;
  name: string;
  timezone: string;
}

interface EventRow {
  id: string;
  person_id: string;
  title: string;
  type: string;
  kind: string;
  date: string | null;
  all_day: number;
  start_time: string | null;
  end_time: string | null;
  needs_confirmation: number;
}

interface RecurrenceRow {
  event_id: string;
  weekday: number;
  week_parity: string;
  start_time: string | null;
  end_time: string | null;
}

interface OverrideRow {
  event_id: string;
  action: string;
  new_start: string | null;
  new_end: string | null;
}

interface PendingRow {
  person_id: string;
  status: string;
}

export function getDaySchedule(db: Db, date: string, query: DayQuery = {}): ScheduleItem[] {
  const persons = db
    .prepare('SELECT id, name, timezone FROM persons WHERE active = 1 ORDER BY created_at')
    .all() as PersonRow[];
  const allowed = query.personIds
    ? persons.filter((p) => query.personIds!.includes(p.id))
    : persons;
  if (allowed.length === 0) return [];
  const byId = new Map(allowed.map((p) => [p.id, p]));

  const events = (db.prepare('SELECT * FROM events WHERE active = 1').all() as EventRow[]).filter(
    (e) =>
      byId.has(e.person_id) &&
      (!query.eventTypes || query.eventTypes.includes(e.type)) &&
      !query.hiddenEventIds?.has(e.id),
  );
  const recurrences = db.prepare('SELECT * FROM event_recurrences').all() as RecurrenceRow[];
  const overrides = new Map(
    (db.prepare('SELECT * FROM event_overrides WHERE date = ?').all(date) as OverrideRow[]).map(
      (o) => [o.event_id, o],
    ),
  );
  const pendingByPerson = new Map<string, string>();
  for (const row of db
    .prepare('SELECT person_id, status FROM pending_days WHERE date = ?')
    .all(date) as PendingRow[]) {
    if (!pendingByPerson.has(row.person_id)) pendingByPerson.set(row.person_id, row.status);
  }

  const wd = weekdayOf(date);
  const parity = weekParity(date);
  const items: ScheduleItem[] = [];

  for (const event of events) {
    const recurrence =
      event.kind === 'recurring'
        ? recurrences.find(
            (r) =>
              r.event_id === event.id &&
              r.weekday === wd &&
              (r.week_parity === 'any' || r.week_parity === parity),
          )
        : undefined;
    if (event.kind === 'once' ? event.date !== date : !recurrence) continue;

    const override = overrides.get(event.id);
    if (override?.action === 'cancel') continue;
    let startTime = recurrence?.start_time ?? event.start_time;
    let endTime = recurrence?.end_time ?? event.end_time;
    if (override?.action === 'reschedule') {
      startTime = override.new_start ?? startTime;
      endTime = override.new_end ?? endTime;
    }

    let pending: ScheduleItem['pending'] = null;
    if (event.needs_confirmation) {
      const status = pendingByPerson.get(event.person_id);
      if (status === 'declined') continue;
      pending = status === 'confirmed' ? 'confirmed' : 'awaiting';
    }

    const person = byId.get(event.person_id)!;
    items.push({
      eventId: event.id,
      personId: person.id,
      personName: person.name,
      personTimezone: person.timezone,
      title: event.title,
      type: event.type,
      allDay: event.all_day === 1,
      startTime,
      endTime,
      pending,
    });
  }

  items.sort((a, b) => {
    if (a.personName !== b.personName) return a.personName.localeCompare(b.personName, 'ru');
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return (a.startTime ?? '').localeCompare(b.startTime ?? '');
  });
  return items;
}
