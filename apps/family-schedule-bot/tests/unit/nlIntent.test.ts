import { describe, expect, it } from 'vitest';
import { parseIntentJson, validateIntent } from '../../src/nl/intent.js';
import { parseIntent } from '../../src/nl/parser.js';
import type { LlmGateway } from '../../src/llm/gateway.js';

function gatewayStub(reply: string): LlmGateway {
  return { chat: async () => reply } as unknown as LlmGateway;
}

const CTX = { today: '2026-12-23', visibleNames: ['Маша', 'Миша'] };

describe('intent validation', () => {
  it('accepts a valid intent with all fields', () => {
    expect(
      validateIntent({
        kind: 'edit',
        person: 'Миша',
        event: 'секция',
        date: '2026-12-24',
        newStart: '18:00',
        newEnd: '19:00',
        allSeries: false,
        confidence: 'high',
      }),
    ).toEqual({
      kind: 'edit',
      person: 'Миша',
      event: 'секция',
      date: '2026-12-24',
      newStart: '18:00',
      newEnd: '19:00',
      allSeries: false,
      confidence: 'high',
    });
  });

  it('drops invalid values instead of failing the whole intent', () => {
    expect(
      validateIntent({ kind: 'query', date: 'не дата', newStart: '25:99', weekday: 9 }),
    ).toEqual({ kind: 'query' });
  });

  it('rejects unknown kinds and non-objects', () => {
    expect(validateIntent({ kind: 'delete' })).toBeNull();
    expect(validateIntent('query')).toBeNull();
    expect(validateIntent(null)).toBeNull();
  });

  it('parses JSON or yields null on garbage', () => {
    expect(parseIntentJson('{"kind":"cancel","event":"тренировка"}')).toEqual({
      kind: 'cancel',
      event: 'тренировка',
    });
    expect(parseIntentJson('not json')).toBeNull();
    expect(parseIntentJson('{"kind":42}')).toBeNull();
  });
});

describe('parseIntent', () => {
  it('returns the validated intent from the model reply', async () => {
    const intent = await parseIntent(
      gatewayStub('{"kind":"query","person":"Маша","date":"2026-12-23"}'),
      'что у Маши сегодня?',
      CTX,
    );
    expect(intent).toEqual({ kind: 'query', person: 'Маша', date: '2026-12-23' });
  });

  it('turns unparseable model output into unknown', async () => {
    const intent = await parseIntent(gatewayStub('кажется, я не уверен'), '???', CTX);
    expect(intent).toEqual({ kind: 'unknown' });
  });

  it('lets a provider failure bubble up as LlmProviderError', async () => {
    const failing = { chat: async () => Promise.reject(new Error('down')) } as unknown as LlmGateway;
    await expect(parseIntent(failing, 'что завтра?', CTX)).rejects.toThrow('down');
  });

  it('includes visible names and today in the system prompt', async () => {
    let system = '';
    const spy = {
      chat: async (messages: { role: string; content: string }[]) => {
        system = messages[0].content;
        return '{"kind":"unknown"}';
      },
    } as unknown as LlmGateway;
    await parseIntent(spy, 'привет', CTX);
    expect(system).toContain('Маша');
    expect(system).toContain('2026-12-23');
    expect(system).not.toContain('расписание Маши на неделе'); // данных расписания нет
  });
});
