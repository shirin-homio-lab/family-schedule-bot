import { describe, expect, it, vi } from 'vitest';
import type { Bot } from '@maxhub/max-bot-api';
import { registerStrangerGuard } from '../../src/bot/handlers/stranger.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';

describe('stranger access', () => {
  it('replies with the exact refusal on every message', async () => {
    let handle: ((ctx: unknown, next: () => Promise<void>) => Promise<void>) | undefined;
    const bot = {
      on: (_event: string, handler: typeof handle) => {
        handle = handler;
      },
    } as unknown as Bot;
    registerStrangerGuard(bot, { getByMaxUserId: () => undefined } as PersonsRepo);
    const reply = vi.fn(async () => {});
    const ctx = {
      message: { recipient: { chat_type: 'dialog' } },
      user: { user_id: 999 },
      reply,
    };
    await handle!(ctx, async () => {});
    await handle!(ctx, async () => {});
    expect(reply).toHaveBeenCalledTimes(2);
    expect(reply).toHaveBeenNthCalledWith(1, 'Доступ запрещен');
    expect(reply).toHaveBeenNthCalledWith(2, 'Доступ запрещен');
  });
});
