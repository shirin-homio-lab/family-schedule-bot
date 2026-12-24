import type { LlmConfig } from '../llm/config.js';
import { loadLlmConfig } from '../llm/config.js';

export interface AppConfig {
  maxBotToken: string;
  maxWebhookSecret: string;
  ownerMaxUserId: number;
  domain: string;
  databasePath: string;
  transport: 'webhook' | 'polling';
  port: number;
  llm: LlmConfig | null;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const transport = env.TRANSPORT ?? 'polling';
  if (transport !== 'webhook' && transport !== 'polling') {
    throw new Error(`TRANSPORT must be "webhook" or "polling", got: ${transport}`);
  }
  const ownerMaxUserId = Number(required(env, 'OWNER_MAX_USER_ID'));
  if (!Number.isInteger(ownerMaxUserId)) {
    throw new Error('OWNER_MAX_USER_ID must be an integer');
  }
  if (transport === 'webhook' && !env.DOMAIN) {
    throw new Error('DOMAIN is required when TRANSPORT=webhook');
  }
  return {
    maxBotToken: required(env, 'MAX_BOT_TOKEN'),
    maxWebhookSecret: required(env, 'MAX_WEBHOOK_SECRET'),
    ownerMaxUserId,
    domain: env.DOMAIN ?? '',
    databasePath: env.DATABASE_PATH ?? './data/family-schedule.db',
    transport,
    port: Number(env.PORT ?? (transport === 'webhook' ? 443 : 3000)),
    llm: loadLlmConfig(env),
  };
}
