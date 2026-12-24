import { describe, expect, it } from 'vitest';
import { LlmGateway, LlmProviderError, type LlmMessage } from '../../src/llm/gateway.js';
import { loadLlmConfig } from '../../src/llm/config.js';
import type { LlmConfig } from '../../src/llm/config.js';

const CFG: LlmConfig = {
  baseUrl: 'https://llm.example.com',
  apiKey: 'key',
  model: 'test-model',
  parserTemperature: 0,
  writerTemperature: 0.7,
  timeoutMs: 1000,
  maxTokens: 128,
};

const MESSAGES: LlmMessage[] = [{ role: 'user', content: 'привет' }];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('LlmGateway', () => {
  it('returns content of the first choice', async () => {
    const gateway = new LlmGateway(CFG, async () =>
      jsonResponse({ choices: [{ message: { content: 'ответ' } }] }),
    );
    await expect(gateway.chat(MESSAGES, { temperature: 0.7 })).resolves.toBe('ответ');
  });

  it('sends OpenAI-compatible payload with auth and json mode', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const gateway = new LlmGateway(CFG, async (url, init) => {
      seen = { url: String(url), init };
      return jsonResponse({ choices: [{ message: { content: '{}' } }] });
    });
    await gateway.chat(MESSAGES, { temperature: 0, json: true });
    expect(seen?.url).toBe('https://llm.example.com/chat/completions');
    const headers = seen?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer key');
    const body = JSON.parse(String(seen?.init.body));
    expect(body).toMatchObject({
      model: 'test-model',
      temperature: 0,
      max_tokens: 128,
      response_format: { type: 'json_object' },
    });
  });

  it('throws LlmProviderError on 4xx without retrying', async () => {
    let calls = 0;
    const gateway = new LlmGateway(CFG, async () => {
      calls += 1;
      return jsonResponse({ error: 'bad key' }, 401);
    });
    await expect(gateway.chat(MESSAGES, { temperature: 0 })).rejects.toBeInstanceOf(
      LlmProviderError,
    );
    expect(calls).toBe(1);
  });

  it('retries on 5xx and succeeds on a later attempt', async () => {
    let calls = 0;
    const gateway = new LlmGateway(CFG, async () => {
      calls += 1;
      return calls < 3 ? jsonResponse({}, 500) : jsonResponse({ choices: [{ message: { content: 'ok' } }] });
    });
    await expect(gateway.chat(MESSAGES, { temperature: 0 })).resolves.toBe('ok');
    expect(calls).toBe(3);
  });

  it('throws LlmProviderError after exhausting retries on network failures', async () => {
    const gateway = new LlmGateway(CFG, async () => {
      throw new TypeError('fetch failed');
    });
    await expect(gateway.chat(MESSAGES, { temperature: 0 })).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });

  it('throws when the response has no content', async () => {
    const gateway = new LlmGateway(CFG, async () => jsonResponse({ choices: [] }));
    await expect(gateway.chat(MESSAGES, { temperature: 0 })).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });
});

describe('loadLlmConfig (feature flag)', () => {
  it('returns null without LLM_API_KEY — NL-контур отключён', () => {
    expect(loadLlmConfig({})).toBeNull();
    expect(loadLlmConfig({ LLM_API_KEY: '' })).toBeNull();
  });

  it('applies defaults for provider, model and temperatures', () => {
    const cfg = loadLlmConfig({ LLM_API_KEY: 'key' });
    expect(cfg).toMatchObject({
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-v4-flash',
      parserTemperature: 0,
      writerTemperature: 0.7,
    });
  });

  it('honours explicit overrides and strips trailing slash of base url', () => {
    const cfg = loadLlmConfig({
      LLM_API_KEY: 'key',
      LLM_BASE_URL: 'https://api.moonshot.ai/v1/',
      LLM_MODEL: 'kimi-k2.5',
      LLM_WRITER_TEMPERATURE: '0.5',
    });
    expect(cfg).toMatchObject({
      baseUrl: 'https://api.moonshot.ai/v1',
      model: 'kimi-k2.5',
      writerTemperature: 0.5,
    });
  });
});
