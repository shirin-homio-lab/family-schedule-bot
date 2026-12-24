import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';
import type { QueryScope } from '../bot/query.js';
import type { Intent } from './intent.js';
import { getDaySchedule, type ScheduleItem } from '../core/schedule.js';
import { addDays } from '../core/time.js';
import { intentDateRange } from './resolve.js';

export interface AnswerItem {
  personName: string;
  title: string;
  type: string;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  pending: string | null;
}

export interface AnswerDay {
  date: string;
  items: AnswerItem[];
}

// Пакет данных для формулировщика: только то, что прошло фильтры видимости
// scope. Гарантия спеки — формулировщик физически не получает ничего лишнего.
export interface AnswerPacket {
  viewerName: string;
  days: AnswerDay[];
}

export function buildAnswerPacket(
  db: Db,
  intent: Intent,
  scope: QueryScope,
  viewer: Person,
  target: Person,
  today: string,
): AnswerPacket {
  const { start, days } = intentDateRange(intent, today);
  const eventFilter = intent.event?.trim().toLocaleLowerCase('ru');
  const packet: AnswerPacket = { viewerName: viewer.name, days: [] };

  for (let i = 0; i < days; i += 1) {
    const date = addDays(start, i);
    const items = getDaySchedule(db, date, {
      personIds: [target.id],
      eventTypes: intent.eventType ? [intent.eventType] : undefined,
      hiddenEventIds: scope.hiddenEventIds,
    })
      .filter((item: ScheduleItem) => {
        if (!eventFilter) return true;
        return item.title.toLocaleLowerCase('ru').includes(eventFilter);
      })
      .map((item: ScheduleItem) => ({
        personName: item.personName,
        title: item.title,
        type: item.type,
        allDay: item.allDay,
        startTime: item.startTime,
        endTime: item.endTime,
        pending: item.pending,
      }));
    if (items.length > 0) packet.days.push({ date, items });
  }
  return packet;
}
