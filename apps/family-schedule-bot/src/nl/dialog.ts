import type { Person } from '../storage/repositories/persons.js';
import type { DialogsRepo, DialogSession } from '../storage/repositories/dialogs.js';
import type { Intent } from './intent.js';
import type { EventCandidate } from './resolve.js';
import { formatDateRu, weekdayOf } from '../core/time.js';

const WEEKDAYS_RU = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

export interface ClarifyOption {
  label: string;
  value: string;
}

export interface ClarifyState {
  intent: Intent;
  purpose: 'event';
  personId: string; // владелец событий-кандидатов (не автор диалога)
  options: ClarifyOption[];
}

export type DraftAction =
  | 'create-once'
  | 'create-series'
  | 'edit-day'
  | 'edit-series'
  | 'cancel-day'
  | 'cancel-series';

// Черновик — это уже разрешённое, проверенное правом намерение; кнопки
// подтверждения лишь дают человеку финальный контроль над записью.
export interface Draft {
  action: DraftAction;
  personId: string;
  personName: string;
  eventId?: string;
  eventTitle?: string;
  date?: string;
  weekday?: number;
  parity?: string;
  newTitle?: string;
  newStart?: string;
  newEnd?: string;
  eventType?: string;
  allDay?: boolean;
  needsConfirmation?: boolean;
}

export type StepResult =
  | { type: 'draft'; session: DialogSession; draft: Draft; text: string }
  | { type: 'clarify'; session: DialogSession; question: string; options: ClarifyOption[] }
  | { type: 'reply'; text: string };

function hhmmRange(start?: string, end?: string): string {
  return start && end ? `${start}–${end}` : 'весь день';
}

export function renderDraftText(draft: Draft): string {
  const who = `**${draft.personName}**`;
  const title = draft.eventTitle ? `«${draft.eventTitle}»` : 'событие';
  switch (draft.action) {
    case 'create-once':
      return `Добавить: ${who} — ${title}, ${formatDateRu(draft.date!)}, ${hhmmRange(draft.newStart, draft.newEnd)}`;
    case 'create-series':
      return `Добавить: ${who} — ${title}, каждый ${WEEKDAYS_RU[draft.weekday!]}${draft.parity && draft.parity !== 'any' ? ` (${draft.parity === 'even' ? 'чётные числа' : 'нечётные числа'})` : ''}, ${hhmmRange(draft.newStart, draft.newEnd)}`;
    case 'edit-day':
      return `Перенести ${title} (${who}) на ${formatDateRu(draft.date!)}: ${hhmmRange(draft.newStart, draft.newEnd)}`;
    case 'edit-series': {
      const changes: string[] = [];
      if (draft.newStart && draft.newEnd) changes.push(`время ${draft.newStart}–${draft.newEnd}`);
      if (draft.newTitle) changes.push(`название «${draft.newTitle}»`);
      return `Изменить ${title} (${who}): ${changes.join(', ')}`;
    }
    case 'cancel-day':
      return `Отменить ${title} (${who}) ${formatDateRu(draft.date!)}`;
    case 'cancel-series':
      return `Отменить серию ${title} (${who})`;
  }
}

export function draftButtons(sessionId: string): { text: string; payload: string }[][] {
  return [
    [
      { text: 'Применить', payload: `nl:a:${sessionId}` },
      { text: 'Отменить', payload: `nl:x:${sessionId}` },
    ],
  ];
}

function optionLabel(candidate: EventCandidate): string {
  const kind = candidate.kind === 'once' ? formatDateRu(candidate.date!) : 'повторяется';
  return `«${candidate.title}» (${kind})`;
}

// Планирование: из намерения и кандидатов — либо черновик, либо уточнение
// кнопками, либо понятный текстовый отказ/допрос.
export function planResolution(
  dialogs: DialogsRepo,
  chatId: number,
  viewer: Person,
  intent: Intent,
  person: Person,
  candidates: EventCandidate[],
  now: Date = new Date(),
): StepResult {
  const base = { personId: person.id, personName: person.name };

  if (intent.kind === 'create') {
    const rawTitle = intent.newTitle ?? intent.event ?? 'Событие';
    const title = rawTitle.charAt(0).toLocaleUpperCase('ru') + rawTitle.slice(1);
    const timed = intent.allDay === true || (intent.newStart && intent.newEnd);
    if (!timed) {
      return { type: 'reply', text: 'Уточни, пожалуйста, время события (например: «с 17:00 до 18:00» или «весь день»).' };
    }
    if (intent.date && !intent.weekday) {
      const draft: Draft = {
        ...base,
        action: 'create-once',
        eventTitle: title,
        date: intent.date,
        newStart: intent.allDay ? undefined : intent.newStart,
        newEnd: intent.allDay ? undefined : intent.newEnd,
        eventType: intent.eventType ?? 'other',
        allDay: intent.allDay === true,
        needsConfirmation: intent.needsConfirmation === true,
      };
      return openDraft(dialogs, chatId, viewer, draft, now);
    }
    if (intent.weekday !== undefined || intent.date) {
      const weekday = intent.weekday ?? weekdayOf(intent.date!);
      const draft: Draft = {
        ...base,
        action: 'create-series',
        eventTitle: title,
        weekday,
        parity: intent.parity ?? 'any',
        newStart: intent.allDay ? undefined : intent.newStart,
        newEnd: intent.allDay ? undefined : intent.newEnd,
        eventType: intent.eventType ?? 'other',
        allDay: intent.allDay === true,
        needsConfirmation: intent.needsConfirmation === true,
      };
      return openDraft(dialogs, chatId, viewer, draft, now);
    }
    return { type: 'reply', text: 'Уточни, пожалуйста, день: конкретную дату или день недели для повторения.' };
  }

  // edit / cancel: нужен ровно один кандидат.
  if (candidates.length === 0) {
    return { type: 'reply', text: 'Не нашёл такое событие в доступном расписании.' };
  }
  if (candidates.length > 1) {
    const state: ClarifyState = {
      intent,
      purpose: 'event',
      personId: person.id,
      options: candidates.map((c) => ({ label: optionLabel(c), value: c.id })),
    };
    const session = dialogs.startSession(chatId, viewer.id, 'clarify', state, now);
    return {
      type: 'clarify',
      session,
      question: 'Уточни, пожалуйста, какое именно событие:',
      options: state.options,
    };
  }

  const candidate = candidates[0];
  const withEvent = { ...base, eventId: candidate.id, eventTitle: candidate.title };
  const pointEdit = !!intent.date && intent.allSeries !== true;

  if (intent.kind === 'cancel') {
    const draft: Draft = pointEdit
      ? { ...withEvent, action: 'cancel-day', date: intent.date }
      : { ...withEvent, action: 'cancel-series' };
    return openDraft(dialogs, chatId, viewer, draft, now);
  }

  // edit
  if (pointEdit) {
    if (!intent.newStart || !intent.newEnd) {
      return { type: 'reply', text: 'Уточни, пожалуйста, новое время (например: «на 18:00»).' };
    }
    const draft: Draft = {
      ...withEvent,
      action: 'edit-day',
      date: intent.date,
      newStart: intent.newStart,
      newEnd: intent.newEnd,
    };
    return openDraft(dialogs, chatId, viewer, draft, now);
  }
  if (!intent.newTitle && (!intent.newStart || !intent.newEnd)) {
    return { type: 'reply', text: 'Что именно изменить: время или название?' };
  }
  const draft: Draft = {
    ...withEvent,
    action: 'edit-series',
    newTitle: intent.newTitle,
    newStart: intent.newStart,
    newEnd: intent.newEnd,
  };
  return openDraft(dialogs, chatId, viewer, draft, now);
}

function openDraft(
  dialogs: DialogsRepo,
  chatId: number,
  viewer: Person,
  draft: Draft,
  now: Date,
): StepResult {
  const session = dialogs.startSession(chatId, viewer.id, 'draft', draft, now);
  return { type: 'draft', session, draft, text: `Понял так:\n${renderDraftText(draft)}\n\nПрименить?` };
}

// Выбор кнопки уточнения дополняет намерение без повторного парсинга текста.
// viewer — автор диалога (ему принадлежат кнопки), person — владелец события.
export function applyClarificationPick(
  dialogs: DialogsRepo,
  session: DialogSession,
  viewer: Person,
  person: Person,
  optionIndex: number,
  candidates: EventCandidate[],
  now: Date = new Date(),
): StepResult | null {
  const state = JSON.parse(session.intent_json) as ClarifyState;
  const option = state.options[optionIndex];
  if (!option) return null;
  const candidate = candidates.find((c) => c.id === option.value);
  if (!candidate) return null;
  const intent: Intent = { ...state.intent, event: candidate.title };
  return planResolution(dialogs, session.chat_id, viewer, intent, person, [candidate], now);
}

export type NlPayload =
  | { action: 'clarify'; sessionId: string; optionIndex: number }
  | { action: 'apply'; sessionId: string }
  | { action: 'cancel'; sessionId: string };

export function parseNlPayload(payload: string): NlPayload | null {
  const match = payload.match(/^nl:([acx]):([^:]+)(?::(\d+))?$/);
  if (!match) return null;
  const [, action, sessionId, idx] = match;
  if (action === 'c') {
    const optionIndex = Number(idx);
    if (!Number.isInteger(optionIndex)) return null;
    return { action: 'clarify', sessionId, optionIndex };
  }
  return action === 'a' ? { action: 'apply', sessionId } : { action: 'cancel', sessionId };
}

export function clarifyButtons(sessionId: string, options: ClarifyOption[]): { text: string; payload: string }[][] {
  return options.map((option, i) => [{ text: option.label, payload: `nl:c:${sessionId}:${i}` }]);
}
