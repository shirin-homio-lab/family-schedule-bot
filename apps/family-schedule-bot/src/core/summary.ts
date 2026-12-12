import type { Db } from '../storage/db.js';
import { getDaySchedule, type DayQuery, type ScheduleItem } from './schedule.js';
import { addDays, formatDateRu, utcOffsetLabel } from './time.js';

export interface SummaryContext {
  channelTz: string;
  headerKind: 'today' | 'tomorrow';
}

const EVENT_EMOJI: Record<string, string> = {
  club: '🎨',
  training: '⚽',
  remote_work: '💻',
  work: '💼',
  duty: '🌡️',
  other: '📌',
};

function headerText(kind: 'today' | 'tomorrow', date: string): string {
  return `📅 ${kind === 'today' ? 'Сегодня' : 'Завтра'}, ${formatDateRu(date)}`;
}

function renderItem(item: ScheduleItem, channelTz: string): string {
  const time = item.allDay ? 'весь день' : `${item.startTime}–${item.endTime}`;
  const tzMark =
    item.personTimezone !== channelTz
      ? ` (время: ${item.personName}, ${utcOffsetLabel(item.personTimezone, new Date())})`
      : '';
  const pendingMark =
    item.pending === 'awaiting' ? ' ⏳ не подтверждено' : item.pending === 'confirmed' ? ' ✅' : '';
  return `• ${EVENT_EMOJI[item.type] ?? '📌'} ${item.title} — ${time}${tzMark}${pendingMark}`;
}

export function buildDaySummary(
  db: Db,
  date: string,
  ctx: SummaryContext,
  query: DayQuery = {},
): string | null {
  const items = getDaySchedule(db, date, query);
  if (items.length === 0) return null;

  const lines: string[] = [`**${headerText(ctx.headerKind, date)}**`, ''];
  let currentPerson: string | null = null;
  for (const item of items) {
    if (item.personName !== currentPerson) {
      if (currentPerson !== null) lines.push('');
      lines.push(`**${item.personName}**`);
      currentPerson = item.personName;
    }
    lines.push(renderItem(item, ctx.channelTz));
  }
  return lines.join('\n');
}

export function buildEmptyDayText(kind: 'today' | 'tomorrow', date: string): string {
  return `**${headerText(kind, date)}**\n🌤️ Событий нет.`;
}

export function buildWeekSummary(
  db: Db,
  startDate: string,
  channelTz: string,
  query: DayQuery = {},
  days = 7,
): string {
  const sections: string[] = [];
  for (let i = 0; i < days; i += 1) {
    const date = addDays(startDate, i);
    const items = getDaySchedule(db, date, query);
    if (items.length === 0) continue;
    const lines: string[] = [`**📅 ${formatDateRu(date)}**`];
    let currentPerson: string | null = null;
    for (const item of items) {
      if (item.personName !== currentPerson) {
        if (currentPerson !== null) lines.push('');
        lines.push(`**${item.personName}**`);
        currentPerson = item.personName;
      }
      lines.push(renderItem(item, channelTz));
    }
    sections.push(lines.join('\n'));
  }
  if (sections.length === 0) return 'На ближайшие 7 дней событий нет.';
  return sections.join('\n\n');
}
