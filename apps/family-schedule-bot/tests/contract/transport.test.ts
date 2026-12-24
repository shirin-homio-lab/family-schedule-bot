import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import type { Bot } from '@maxhub/max-bot-api';
import { startTransport } from '../../src/bot/transport.js';
import type { AppConfig } from '../../src/config/index.js';

const config: AppConfig = {
  maxBotToken: 'token',
  maxWebhookSecret: 'secret',
  ownerMaxUserId: 1,
  domain: 'bot.example.ru',
  databasePath: ':memory:',
  transport: 'webhook',
  port: 3000,
  llm: null,
};

describe('MAX webhook transport', () => {
  it('passes parsed JSON updates to the bot and rejects invalid secrets', async () => {
    const handleUpdate = vi.fn(async () => {});
    const subscribe = vi.fn(async () => {});
    const bot = {
      api: {
        getMyInfo: vi.fn(async () => ({ user_id: 1, name: 'Bot', username: 'bot' })),
        setMyCommands: vi.fn(async () => {}),
        subscribe,
      },
      handleUpdate,
    } as unknown as Bot;
    const app = Fastify();
    await startTransport(bot, config, app);
    expect(bot.api.setMyCommands).toHaveBeenCalledWith([
      { name: 'start', description: 'Запустить бота' },
    ]);

    const rejected = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: { 'x-max-bot-api-secret': 'wrong' },
      payload: { update_type: 'message_created' },
    });
    expect(rejected.statusCode).toBe(404);
    expect(handleUpdate).not.toHaveBeenCalled();

    const update = { update_type: 'message_callback', timestamp: 1 };
    const accepted = await app.inject({
      method: 'POST',
      url: '/webhook',
      headers: { 'x-max-bot-api-secret': 'secret' },
      payload: update,
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.body).toBe('OK');
    expect(handleUpdate).toHaveBeenCalledWith(update);
    expect(subscribe).toHaveBeenCalledWith('https://bot.example.ru/webhook', 'secret');
  });
});
