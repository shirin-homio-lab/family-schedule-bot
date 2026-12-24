import type { Db } from '../storage/db.js';
import {
  createEvent,
  deactivateEvent,
  updateEvent,
  upsertOverride,
} from '../core/eventsService.js';
import type { Draft } from './dialog.js';
import { formatDateRu } from '../core/time.js';

// Описание применённого изменения — для ответа пользователю и отчёта владельцу.
export interface AppliedChange {
  action: Draft['action'];
  personName: string;
  eventTitle: string;
  date?: string;
  // Человекочитаемая суть: «перенёс «Секция» на 24 декабря: 17:00–18:00 → 18:00–19:00».
  summary: string;
}

const WEEKDAYS_RU = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

function timeRange(draft: Draft): string {
  return draft.newStart && draft.newEnd ? `${draft.newStart}–${draft.newEnd}` : 'весь день';
}

export function applyDraft(db: Db, draft: Draft): AppliedChange {
  const base = { personName: draft.personName, eventTitle: draft.eventTitle ?? 'Событие' };

  switch (draft.action) {
    case 'create-once': {
      createEvent(db, {
        person_id: draft.personId,
        title: draft.eventTitle!,
        type: draft.eventType ?? 'other',
        kind: 'once',
        date: draft.date,
        all_day: draft.allDay === true,
        start_time: draft.allDay ? null : draft.newStart!,
        end_time: draft.allDay ? null : draft.newEnd!,
        needs_confirmation: draft.needsConfirmation === true,
      });
      return {
        ...base,
        action: draft.action,
        date: draft.date,
        summary: `добавил событие «${base.eventTitle}» ${formatDateRu(draft.date!)}, ${timeRange(draft)}`,
      };
    }
    case 'create-series': {
      createEvent(db, {
        person_id: draft.personId,
        title: draft.eventTitle!,
        type: draft.eventType ?? 'other',
        kind: 'recurring',
        all_day: draft.allDay === true,
        start_time: draft.allDay ? null : draft.newStart!,
        end_time: draft.allDay ? null : draft.newEnd!,
        needs_confirmation: draft.needsConfirmation === true,
        recurrences: [
          {
            weekday: draft.weekday!,
            week_parity: draft.parity ?? 'any',
            start_time: draft.allDay ? null : draft.newStart!,
            end_time: draft.allDay ? null : draft.newEnd!,
          },
        ],
      });
      return {
        ...base,
        action: draft.action,
        summary: `добавил событие «${base.eventTitle}» каждый ${WEEKDAYS_RU[draft.weekday!]}, ${timeRange(draft)}`,
      };
    }
    case 'edit-day': {
      const event = db.prepare('SELECT start_time, end_time FROM events WHERE id = ?').get(draft.eventId!) as
        | { start_time: string | null; end_time: string | null }
        | undefined;
      const before =
        event?.start_time && event?.end_time ? `${event.start_time}–${event.end_time}` : 'весь день';
      upsertOverride(db, draft.eventId!, {
        date: draft.date!,
        action: 'reschedule',
        new_start: draft.newStart!,
        new_end: draft.newEnd!,
      });
      return {
        ...base,
        action: draft.action,
        date: draft.date,
        summary: `перенёс «${base.eventTitle}» ${formatDateRu(draft.date!)}: ${before} → ${draft.newStart}–${draft.newEnd} (только этот день)`,
      };
    }
    case 'cancel-day': {
      upsertOverride(db, draft.eventId!, { date: draft.date!, action: 'cancel' });
      return {
        ...base,
        action: draft.action,
        date: draft.date,
        summary: `отменил «${base.eventTitle}» ${formatDateRu(draft.date!)} (только этот день)`,
      };
    }
    case 'edit-series': {
      const event = db.prepare('SELECT title FROM events WHERE id = ?').get(draft.eventId!) as
        | { title: string }
        | undefined;
      const patch: Parameters<typeof updateEvent>[2] = {};
      if (draft.newTitle) patch.title = draft.newTitle;
      if (draft.newStart && draft.newEnd) {
        patch.start_time = draft.newStart;
        patch.end_time = draft.newEnd;
        // Время серии меняется для всех повторений; дни и чётность сохраняются.
        const recurrences = db
          .prepare('SELECT weekday, week_parity FROM event_recurrences WHERE event_id = ?')
          .all(draft.eventId!) as { weekday: number; week_parity: string }[];
        patch.recurrences = recurrences.map((r) => ({
          weekday: r.weekday,
          week_parity: r.week_parity,
          start_time: draft.newStart,
          end_time: draft.newEnd,
        }));
      }
      updateEvent(db, draft.eventId!, patch);
      const changes: string[] = [];
      if (draft.newStart && draft.newEnd) changes.push(`время ${draft.newStart}–${draft.newEnd}`);
      if (draft.newTitle) changes.push(`название «${draft.newTitle}»`);
      return {
        ...base,
        action: draft.action,
        eventTitle: draft.newTitle ?? event?.title ?? base.eventTitle,
        summary: `изменил «${base.eventTitle}» (${changes.join(', ')}) для всей серии`,
      };
    }
    case 'cancel-series': {
      deactivateEvent(db, draft.eventId!);
      return { ...base, action: draft.action, summary: `отменил серию «${base.eventTitle}»` };
    }
  }
}
