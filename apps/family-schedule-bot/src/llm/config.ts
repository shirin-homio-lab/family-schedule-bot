export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  parserTemperature: number;
  writerTemperature: number;
  timeoutMs: number;
  maxTokens: number;
}

function optionalNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`LLM numeric env var is invalid: ${value}`);
  }
  return parsed;
}

// LLM — опциональный контур: без LLM_API_KEY NL-функции отключены,
// бот продолжает работать в штатном режиме (кнопки, дайджесты).
export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig | null {
  if (!env.LLM_API_KEY) return null;
  return {
    baseUrl: (env.LLM_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, ''),
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL ?? 'deepseek-v4-flash',
    parserTemperature: optionalNumber(env.LLM_PARSER_TEMPERATURE, 0),
    writerTemperature: optionalNumber(env.LLM_WRITER_TEMPERATURE, 0.7),
    timeoutMs: optionalNumber(env.LLM_TIMEOUT_MS, 30_000),
    maxTokens: optionalNumber(env.LLM_MAX_TOKENS, 1024),
  };
}
