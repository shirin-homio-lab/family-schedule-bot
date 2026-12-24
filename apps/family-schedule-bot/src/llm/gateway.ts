import { logger } from '../config/logger.js';
import type { LlmConfig } from './config.js';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  temperature: number;
  json?: boolean;
}

// Отличие от прочих сбоев бота: недоступность провайдера не должна ронять
// штатный контур — NL-контур перехватывает эту ошибку и отвечает заглушкой.
export class LlmProviderError extends Error {
  constructor(
    message: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'LlmProviderError';
  }
}

type FetchImpl = typeof fetch;

const MAX_RETRIES = 2;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class LlmGateway {
  constructor(
    private cfg: LlmConfig,
    private fetchImpl: FetchImpl = fetch,
  ) {}

  private async requestOnce(
    messages: LlmMessage[],
    opts: ChatOptions,
    signal: AbortSignal,
  ): Promise<Response> {
    const body: Record<string, unknown> = {
      model: this.cfg.model,
      messages,
      temperature: opts.temperature,
      max_tokens: this.cfg.maxTokens,
    };
    if (opts.json) {
      body.response_format = { type: 'json_object' };
    }
    return this.fetchImpl(`${this.cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${this.cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }

  async chat(messages: LlmMessage[], opts: ChatOptions): Promise<string> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);
      try {
        const res = await this.requestOnce(messages, opts, controller.signal);
        if (res.status === 429 || res.status >= 500) {
          lastError = new Error(`LLM HTTP ${res.status}`);
        } else if (!res.ok) {
          throw new LlmProviderError(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        } else {
          const data = (await res.json()) as {
            choices?: { message?: { content?: unknown } }[];
          };
          const content = data.choices?.[0]?.message?.content;
          if (typeof content !== 'string' || content.length === 0) {
            throw new LlmProviderError('LLM response has no content');
          }
          return content;
        }
      } catch (err) {
        if (err instanceof LlmProviderError) throw err;
        lastError = err;
      } finally {
        clearTimeout(timer);
      }
      logger.warn({ attempt: attempt + 1, err: String(lastError) }, 'llm request failed, retrying');
      await sleep(500 * 2 ** attempt);
    }
    throw new LlmProviderError('LLM provider unavailable', lastError ?? undefined);
  }
}

export function createLlmGateway(cfg: LlmConfig | null): LlmGateway | null {
  return cfg ? new LlmGateway(cfg) : null;
}
