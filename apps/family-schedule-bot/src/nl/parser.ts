import { LlmGateway } from '../llm/gateway.js';
import { EVENT_TYPES, parseIntentJson, type Intent } from './intent.js';
import { formatDateRu, weekdayOf } from '../core/time.js';

const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

export interface ParserContext {
  today: string; // YYYY-MM-DD в часовом поясе спрашивающего
  visibleNames: string[];
  history?: { role: 'user' | 'assistant'; text: string }[];
}

// Парсеру не передаются данные расписания — только текст вопроса, имена
// видимых участников (для разрешения обращений) и сегодняшняя дата.
function buildSystemPrompt(ctx: ParserContext): string {
  const names =
    ctx.visibleNames.length > 0 ? ctx.visibleNames.map((n) => `"${n}"`).join(', ') : 'нет';
  return `Ты — парсер намерений семейного бота расписания. Переводи сообщение пользователя в строгий JSON. Отвечай ТОЛЬКО JSON без пояснений.

Схема JSON:
{
  "kind": "query" | "create" | "edit" | "cancel" | "unknown",
  "person": string | null,     // имя участника, о котором речь; null если о себе или не указано
  "event": string | null,      // название события как сказал пользователь
  "date": "YYYY-MM-DD" | null, // конкретная дата; относительные ("завтра", "во вторник") переводи в дату относительно сегодняшней
  "weekday": 0-6 | null,       // 0=понедельник...6=воскресенье, для повторений ("каждую среду")
  "parity": "any" | "even" | "odd" | null,  // чётность числа даты, если сказано ("по чётным")
  "allSeries": boolean | null, // true, если правка касается серии ("каждую среду", "всегда"), false/null — одного дня
  "newTitle": string | null,   // новое название события
  "newStart": "HH:MM" | null, "newEnd": "HH:MM" | null, // новое время
  "eventType": ${EVENT_TYPES.map((t) => `"${t}"`).join(' | ')} | null,
  "allDay": boolean | null,    // "весь день"
  "needsConfirmation": boolean | null,
  "confidence": "high" | "low" | null
}

Правила:
- kind="query" — вопрос о расписании ("что у Маши во вторник?", "свободны ли завтра?").
- kind="create" — добавление события ("у Миши каждую среду секция 17-18").
- kind="edit" — изменение существующего события (перенос, смена времени/названия).
- kind="cancel" — отмена события на дату или серию.
- kind="unknown" — если не понятно, что хочет пользователь.
- Сегодня: ${ctx.today} (${WEEKDAYS[weekdayOf(ctx.today)]}). "Завтра" = следующий календарный день. День недели без даты = ближайший такой день (сегодня не считается, если речь о будущем).
- Имена участников разрешаются только из списка видимых: ${names}. Если имени нет в списке — оставь person=null.
- "у меня" / "моё" — person=null (ядро подставит самого спрашивающего).
- Указывай только то, что явно сказано; остальное — null. Не додумывай время и даты.`;
}

export async function parseIntent(
  gateway: LlmGateway,
  text: string,
  ctx: ParserContext,
): Promise<Intent> {
  const messages = [
    { role: 'system' as const, content: buildSystemPrompt(ctx) },
    ...(ctx.history ?? []).map((m) => ({ role: m.role, content: m.text })),
    { role: 'user' as const, content: text },
  ];
  // Ошибки провайдера всплывают к диспетчеру: он ответит заглушкой о
  // временной недоступности. Сюда возвращается только валидный ответ.
  const raw = await gateway.chat(messages, { temperature: 0, json: true });
  return parseIntentJson(raw) ?? { kind: 'unknown' };
}

export function describeDateHint(today: string): string {
  return formatDateRu(today);
}
