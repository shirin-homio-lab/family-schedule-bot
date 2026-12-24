export const INTENT_KINDS = ['query', 'create', 'edit', 'cancel', 'unknown'] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];

export const EVENT_TYPES = [
  'club',
  'training',
  'remote_work',
  'work',
  'duty',
  'other',
] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Строгий контракт между LLM-парсером и ядром: ядро доверяет только
// прошедшим валидацию полям и никогда не применяет «сырой» вывод модели.
export interface Intent {
  kind: IntentKind;
  person?: string;
  event?: string;
  date?: string;
  weekday?: number;
  parity?: 'any' | 'even' | 'odd';
  allSeries?: boolean;
  newTitle?: string;
  newStart?: string;
  newEnd?: string;
  eventType?: string;
  allDay?: boolean;
  needsConfirmation?: boolean;
  confidence?: 'high' | 'low';
}

function optionalString(value: unknown, max = 200): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : undefined;
}

// Возвращает валидное намерение или null: мусор от модели превращается
// в null до того, как попадёт в ядро.
export function validateIntent(raw: unknown): Intent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const kind = INTENT_KINDS.find((k) => k === obj.kind);
  if (!kind) return null;

  const intent: Intent = { kind };
  intent.person = optionalString(obj.person);
  intent.event = optionalString(obj.event);
  intent.newTitle = optionalString(obj.newTitle, 128);

  if (typeof obj.date === 'string' && DATE.test(obj.date)) intent.date = obj.date;
  if (typeof obj.weekday === 'number' && Number.isInteger(obj.weekday) && obj.weekday >= 0 && obj.weekday <= 6) {
    intent.weekday = obj.weekday;
  }
  if (obj.parity === 'any' || obj.parity === 'even' || obj.parity === 'odd') intent.parity = obj.parity;
  if (typeof obj.allSeries === 'boolean') intent.allSeries = obj.allSeries;

  if (typeof obj.newStart === 'string' && HHMM.test(obj.newStart)) intent.newStart = obj.newStart;
  if (typeof obj.newEnd === 'string' && HHMM.test(obj.newEnd)) intent.newEnd = obj.newEnd;

  if (typeof obj.eventType === 'string' && (EVENT_TYPES as readonly string[]).includes(obj.eventType)) {
    intent.eventType = obj.eventType;
  }
  if (typeof obj.allDay === 'boolean') intent.allDay = obj.allDay;
  if (typeof obj.needsConfirmation === 'boolean') intent.needsConfirmation = obj.needsConfirmation;
  if (obj.confidence === 'high' || obj.confidence === 'low') intent.confidence = obj.confidence;
  return intent;
}

export function parseIntentJson(text: string): Intent | null {
  try {
    return validateIntent(JSON.parse(text));
  } catch {
    return null;
  }
}
