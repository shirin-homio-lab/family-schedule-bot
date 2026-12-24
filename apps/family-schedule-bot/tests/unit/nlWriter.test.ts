import { describe, expect, it } from 'vitest';
import { formulateAnswer, emptyAnswerText } from '../../src/nl/writer.js';
import type { LlmGateway } from '../../src/llm/gateway.js';
import type { AnswerPacket } from '../../src/nl/queryData.js';

const PACKET: AnswerPacket = {
  viewerName: 'Папа',
  days: [
    {
      date: '2026-12-23',
      items: [
        {
          personName: 'Маша',
          title: 'Секция',
          type: 'training',
          allDay: false,
          startTime: '17:00',
          endTime: '18:00',
          pending: null,
        },
      ],
    },
  ],
};

function gatewayStub(reply: string, spy?: (messages: unknown[], opts: unknown) => void): LlmGateway {
  return {
    chat: async (messages: unknown[], opts: unknown) => {
      spy?.(messages, opts);
      return reply;
    },
  } as unknown as LlmGateway;
}

describe('formulateAnswer (6.1)', () => {
  it('returns null for an empty packet — ответ без LLM', async () => {
    expect(
      await formulateAnswer(gatewayStub('unused'), { viewerName: 'Папа', days: [] }, 'что завтра?', 0.7),
    ).toBeNull();
  });

  it('passes only packet data and the writer temperature', async () => {
    let seen: { prompt: string; temperature: unknown } | null = null;
    const gateway = gatewayStub('В среду у Маши секция.', (messages, opts) => {
      seen = { prompt: (messages as { content: string }[])[0].content, temperature: (opts as { temperature: number }).temperature };
    });
    const answer = await formulateAnswer(gateway, PACKET, 'что у Маши?', 0.7);
    expect(answer).toBe('В среду у Маши секция.');
    expect(seen?.temperature).toBe(0.7);
    expect(seen?.prompt).toContain('Секция');
    expect(seen?.prompt).toContain('Используй ТОЛЬКО события из данных');
  });

  it('prompt does not include events outside the packet', async () => {
    let prompt = '';
    const gateway = gatewayStub('ok', (messages) => {
      prompt = (messages as { content: string }[])[0].content;
    });
    await formulateAnswer(gateway, PACKET, 'а у Миши?', 0.7);
    expect(prompt).not.toContain('Дежурство');
  });

  it('falls back to a template when the model returns empty text', async () => {
    const gateway = gatewayStub('   ');
    const answer = await formulateAnswer(gateway, PACKET, 'что у Маши?', 0.7);
    expect(answer).toContain('Секция');
    expect(answer).toContain('17:00–18:00');
  });

  it('lets provider errors bubble to the dispatcher', async () => {
    const failing = { chat: async () => Promise.reject(new Error('down')) } as unknown as LlmGateway;
    await expect(formulateAnswer(failing, PACKET, 'что у Маши?', 0.7)).rejects.toThrow('down');
  });
});

describe('emptyAnswerText', () => {
  it('renders an empty day without LLM', () => {
    expect(emptyAnswerText('2026-12-23')).toBe('**23 декабря (ср)**\n🌤️ Событий нет.');
  });
});
