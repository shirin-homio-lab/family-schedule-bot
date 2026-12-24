import type { LlmGateway } from '../llm/gateway.js';
import type { AnswerPacket } from './queryData.js';
import { formatDateRu } from '../core/time.js';

// Шаблонный ответ на пустую выборку — без LLM: дёшево, детерминированно,
// исключает любые «дополнения» модели к пустому дню. Дата — контекст диспетчера.
export function emptyAnswerText(date: string): string {
  return `**${formatDateRu(date)}**\n🌤️ Событий нет.`;
}

function buildWriterPrompt(packet: AnswerPacket, question: string): string {
  return `Ты — семейный ассистент расписания. Ответь на вопрос пользователя по переданным данным.

Жёсткие правила:
- Используй ТОЛЬКО события из данных ниже. Ничего не выдумывай и не додумывай.
- Если данных нет или под вопрос ничего не подходит — прямо скажи, что событий нет. Не упоминай других людей и событий.
- Не упоминай, что ты ИИ или какая-то модель.
- Ответь коротко и по-человечески, на русском, 1-3 предложения. Можно использовать **жирный** для имён и времени.
- Время событий указано как есть; подтверждённые отмечены confirmed, ожидающие подтверждения — awaiting.

Вопрос: ${question}

Данные (JSON, только разрешённое спрашивающему):
${JSON.stringify(packet.days)}`;
}

// Гарантия видимости здесь структурная: модели передаётся лишь пакет,
// уже отфильтрованный ядром (спека: формулировщик получает только
// отфильтрованные данные).
export async function formulateAnswer(
  gateway: LlmGateway,
  packet: AnswerPacket,
  question: string,
  temperature: number,
): Promise<string | null> {
  if (packet.days.length === 0) return null;
  const raw = await gateway.chat(
    [
      { role: 'system', content: buildWriterPrompt(packet, question) },
      { role: 'user', content: question },
    ],
    { temperature },
  );
  return raw.trim() || fallbackFromPacket(packet);
}

// Если модель вернула пустоту — соберём честный ответ из пакета сами.
function fallbackFromPacket(packet: AnswerPacket): string {
  const lines: string[] = [];
  for (const day of packet.days) {
    lines.push(`**${formatDateRu(day.date)}**`);
    for (const item of day.items) {
      const time = item.allDay ? 'весь день' : `${item.startTime}–${item.endTime}`;
      const pending = item.pending === 'awaiting' ? ' ⏳' : '';
      lines.push(`• ${item.title} — ${time}${pending}`);
    }
  }
  return lines.join('\n');
}
