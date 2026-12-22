import { describe, expect, it, vi } from 'vitest';
import type { Bot } from '@maxhub/max-bot-api';
import { registerStrangerGuard } from '../../src/bot/handlers/stranger.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';

interface Handler {
  (ctx: unknown, next: () => Promise<void>): Promise<void>;
}

function makeBot() {
  const handlers = new Map<string, Handler>();
  const bot = {
    on: (event: string, handler: Handler) => {
      handlers.set(event, handler);
    },
  } as unknown as Bot;
  return { bot, handlers };
}

function makeDeps(personByUserId: Map<number, unknown>, groupChatIds: Set<number>) {
  return {
    persons: {
      getByMaxUserId: (id: number) => personByUserId.get(id),
    } as unknown as PersonsRepo,
    groups: {
      getByChatId: (id: number) => (groupChatIds.has(id) ? { id: 'g1' } : undefined),
    } as unknown as GroupsRepo,
  };
}

describe('stranger access', () => {
  it('ignores messages from unknown users without any reply', async () => {
    const { bot, handlers } = makeBot();
    registerStrangerGuard(bot, makeDeps(new Map(), new Set()));
    const reply = vi.fn(async () => {});
    const next = vi.fn(async () => {});
    const ctx = {
      message: { recipient: { chat_type: 'dialog' } },
      user: { user_id: 999 },
      reply,
    };
    await handlers.get('message_created')!(ctx, next);
    await handlers.get('message_created')!(ctx, next);
    expect(reply).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('lets bound users through in dialogs', async () => {
    const { bot, handlers } = makeBot();
    const persons = new Map<number, unknown>([[7, { active: 1, binding_status: 'active' }]]);
    registerStrangerGuard(bot, makeDeps(persons, new Set()));
    const next = vi.fn(async () => {});
    const ctx = {
      message: { recipient: { chat_type: 'dialog' } },
      user: { user_id: 7 },
      reply: vi.fn(async () => {}),
    };
    await handlers.get('message_created')!(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('ignores callbacks from unknown users in dialogs without answering', async () => {
    const { bot, handlers } = makeBot();
    registerStrangerGuard(bot, makeDeps(new Map(), new Set()));
    const next = vi.fn(async () => {});
    const ctx = { chatId: 555, user: { user_id: 999 }, callback: { callback_id: 'cb1' } };
    await handlers.get('message_callback')!(ctx, next);
    expect(next).not.toHaveBeenCalled();
  });

  it('lets callbacks through in known groups even from unknown users', async () => {
    const { bot, handlers } = makeBot();
    registerStrangerGuard(bot, makeDeps(new Map(), new Set([555])));
    const next = vi.fn(async () => {});
    const ctx = { chatId: 555, user: { user_id: 999 }, callback: { callback_id: 'cb1' } };
    await handlers.get('message_callback')!(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('lets callbacks through for bound users in dialogs', async () => {
    const { bot, handlers } = makeBot();
    const persons = new Map<number, unknown>([[7, { active: 1, binding_status: 'active' }]]);
    registerStrangerGuard(bot, makeDeps(persons, new Set()));
    const next = vi.fn(async () => {});
    const ctx = { chatId: 555, user: { user_id: 7 }, callback: { callback_id: 'cb1' } };
    await handlers.get('message_callback')!(ctx, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
