import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Bot } from '@maxhub/max-bot-api';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { registerGroupLifecycle } from '../../src/bot/handlers/groupLifecycle.js';
import type { Sender } from '../../src/bot/sender.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const OWNER_ID = 42;

interface Handler {
  (ctx: unknown): Promise<void>;
}

let db: Db;
let groups: GroupsRepo;
let persons: PersonsRepo;
let sendKeyboard: ReturnType<typeof vi.fn>;
let getChatMembers: ReturnType<typeof vi.fn>;
let handlers: Map<string, Handler>;
let predicateHandlers: { predicate: (ctx: unknown) => boolean; handler: Handler }[];

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  groups = new GroupsRepo(db);
  persons = new PersonsRepo(db);
  persons.create({
    name: 'Владелец',
    role_label: 'владелец',
    max_user_id: OWNER_ID,
    binding_status: 'active',
    is_owner: true,
  });
  sendKeyboard = vi.fn(async () => {});
  getChatMembers = vi.fn(async () => ({ members: [] }));
  handlers = new Map();
  predicateHandlers = [];
  const bot = {
    on: (filter: string | ((ctx: unknown) => boolean), handler: Handler) => {
      if (typeof filter === 'string') handlers.set(filter, handler);
      else predicateHandlers.push({ predicate: filter, handler });
    },
    api: { getChatMembers },
  } as unknown as Bot;
  const sender = { sendKeyboard } as unknown as Sender;
  registerGroupLifecycle(bot, { groups, persons, sender });
});

async function dispatch(event: string, ctx: unknown): Promise<void> {
  const handler =
    handlers.get(event) ??
    predicateHandlers.find((p) => p.predicate(ctx))?.handler;
  if (!handler) throw new Error(`no handler for ${event}`);
  await handler(ctx);
}

describe('group owner gate', () => {
  it('greets and activates when the owner is in the group', async () => {
    getChatMembers.mockResolvedValue({ members: [{ user_id: OWNER_ID }] });
    await dispatch('bot_added', { chatId: 100, user: { user_id: 7 } });
    expect(sendKeyboard).toHaveBeenCalledTimes(1);
    expect(groups.getByChatId(100)).toMatchObject({ active: 1, owner_present: 1 });
  });

  it('stays silent when the owner is not in the group', async () => {
    getChatMembers.mockResolvedValue({ members: [{ user_id: 7 }] });
    await dispatch('bot_added', { chatId: 100, user: { user_id: 7 } });
    expect(sendKeyboard).not.toHaveBeenCalled();
    expect(groups.getByChatId(100)).toMatchObject({ active: 1, owner_present: 0 });
  });

  it('stays silent when the member list cannot be read', async () => {
    getChatMembers.mockRejectedValue(new Error('chat.denied'));
    await dispatch('bot_added', { chatId: 100, user: { user_id: 7 } });
    expect(sendKeyboard).not.toHaveBeenCalled();
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 0 });
  });

  it('activates right away when the owner adds the bot', async () => {
    await dispatch('bot_added', { chatId: 100, user: { user_id: OWNER_ID } });
    expect(sendKeyboard).toHaveBeenCalledTimes(1);
    expect(getChatMembers).not.toHaveBeenCalled();
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1 });
  });

  it('pauses delivery when the owner leaves and resumes when they return', async () => {
    groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);

    await dispatch('user_removed', { chatId: 100, user: { user_id: OWNER_ID } });
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 0 });

    await dispatch('user_added', { chatId: 100, user: { user_id: OWNER_ID } });
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1, active: 1 });
  });

  it('ignores other members joining or leaving', async () => {
    groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);

    await dispatch('user_removed', { chatId: 100, user: { user_id: 7 } });
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1 });
  });

  it('reactivates when admin rights are granted and the owner is present', async () => {
    groups.upsertByChatId(100);
    getChatMembers.mockResolvedValue({ members: [{ user_id: OWNER_ID }] });

    await dispatch('bot_admin_permissions_changed', {
      chatId: 100,
      update_type: 'bot_admin_permissions_changed',
    });
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1 });
    expect(sendKeyboard).toHaveBeenCalledTimes(1);
  });

  it('keeps the group deactivated when the bot is removed', async () => {
    groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);

    await dispatch('bot_removed', { chatId: 100 });
    expect(groups.getByChatId(100)).toMatchObject({ active: 0 });
  });
});
