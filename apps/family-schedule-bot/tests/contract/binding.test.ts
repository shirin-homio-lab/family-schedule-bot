import { describe, expect, it, beforeEach, vi } from 'vitest';
import type { Bot } from '@maxhub/max-bot-api';
import { registerBinding } from '../../src/bot/handlers/binding.js';
import type { Sender } from '../../src/bot/sender.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { createInvite, findUsableInvite, useInvite, revokeInvite, listInvites } from '../../src/core/invites.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let ownerId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  ownerId = persons.create({ name: 'Владелец', binding_status: 'active', is_owner: true }).id;
});

interface BindingContext {
  chatId: number;
  user: { user_id: number; name: string };
  startPayload?: string;
  callback?: { callback_id: string; payload: string };
  message?: { body: { text: string } };
  reply: (text: string) => Promise<void>;
}

function bindingHarness() {
  let started: ((ctx: BindingContext) => Promise<void>) | undefined;
  let message: ((ctx: BindingContext, next: () => Promise<void>) => Promise<void>) | undefined;
  const actions = new Map<RegExp, (ctx: BindingContext) => Promise<void>>();
  const bot = {
    on: (event: string, handler: (ctx: BindingContext, next: () => Promise<void>) => Promise<void>) => {
      if (event === 'bot_started') started = handler;
      if (event === 'message_created') message = handler;
    },
    action: (pattern: RegExp, handler: (ctx: BindingContext) => Promise<void>) => {
      actions.set(pattern, handler);
    },
  } as unknown as Bot;
  const sender = {
    sendText: vi.fn(async () => {}),
    sendKeyboard: vi.fn(async () => {}),
    answerCallback: vi.fn(async () => {}),
  } as unknown as Sender;
  registerBinding(bot, { db, persons, sender });
  const replies: string[] = [];
  const context = (patch: Partial<BindingContext> = {}): BindingContext => ({
    chatId: 555,
    user: { user_id: 555, name: 'Иван MAX' },
    reply: async (text: string) => {
      replies.push(text);
    },
    ...patch,
  });
  return {
    started: (ctx: BindingContext) => started!(ctx),
    message: (ctx: BindingContext) => message!(ctx, async () => {}),
    action: (ctx: BindingContext) => {
      const handler = [...actions.entries()].find(([pattern]) => pattern.test(ctx.callback!.payload))![1];
      return handler(ctx);
    },
    context,
    replies,
    sender,
  };
}

describe('invites and binding (FR-026, FR-029)', () => {
  it('creates an invite with a deeplink-safe code and TTL', () => {
    const invite = createInvite(db, ownerId, 72);
    expect(invite.code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(invite.status).toBe('active');
    expect(new Date(invite.expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('accepts a usable invite and marks it used atomically', () => {
    const invite = createInvite(db, ownerId);
    const found = findUsableInvite(db, invite.code);
    expect(found).not.toBeNull();
    expect(useInvite(db, found!.id, 555)).toBe(true);
    expect(useInvite(db, found!.id, 556)).toBe(false);
    expect(findUsableInvite(db, invite.code)).toBeNull();
  });

  it('rejects expired invites', () => {
    const invite = createInvite(db, ownerId, -1);
    expect(findUsableInvite(db, invite.code)).toBeNull();
    const row = db.prepare('SELECT status FROM invites WHERE id = ?').get(invite.id) as {
      status: string;
    };
    expect(row.status).toBe('expired');
  });

  it('rejects revoked invites', () => {
    const invite = createInvite(db, ownerId);
    revokeInvite(db, invite.id);
    expect(findUsableInvite(db, invite.code)).toBeNull();
  });

  it('lists invites with computed statuses', () => {
    createInvite(db, ownerId);
    createInvite(db, ownerId, -1);
    const statuses = listInvites(db).map((i) => i.status);
    expect(statuses).toContain('active');
    expect(statuses).toContain('expired');
  });

  it('binding flow: pending person → approve → active', () => {
    const invite = createInvite(db, ownerId);
    const found = findUsableInvite(db, invite.code)!;
    useInvite(db, found.id, 777);
    const applicant = persons.create({
      name: 'Брат',
      max_user_id: 777,
      binding_status: 'pending',
    });
    expect(persons.get(applicant.id)!.binding_status).toBe('pending');
    persons.update(applicant.id, { binding_status: 'active', name: 'Брат Андрей' });
    const approved = persons.get(applicant.id)!;
    expect(approved.binding_status).toBe('active');
    expect(approved.name).toBe('Брат Андрей');
    expect(persons.getByMaxUserId(777)!.id).toBe(applicant.id);
  });

  it('confirms the MAX profile name before consuming the invite', async () => {
    const invite = createInvite(db, ownerId);
    const harness = bindingHarness();
    await harness.started(harness.context({ startPayload: invite.code }));
    expect(findUsableInvite(db, invite.code)).not.toBeNull();

    await harness.action(
      harness.context({ callback: { callback_id: 'c1', payload: 'bind-name:y' } }),
    );

    const applicant = persons.getByMaxUserId(555)!;
    expect(applicant).toMatchObject({
      name: 'Иван MAX',
      binding_status: 'pending',
      max_profile_name: 'Иван MAX',
      invite_code: invite.code,
    });
    expect(findUsableInvite(db, invite.code)).toBeNull();
    expect(db.prepare('SELECT * FROM binding_sessions WHERE max_user_id = 555').get()).toBeUndefined();
  });

  it('accepts a manually entered non-empty name and allows only one request', async () => {
    const invite = createInvite(db, ownerId);
    const harness = bindingHarness();
    await harness.started(harness.context({ startPayload: invite.code }));
    await harness.action(
      harness.context({ callback: { callback_id: 'c1', payload: 'bind-name:n' } }),
    );
    await harness.message(harness.context({ message: { body: { text: '   ' } } }));
    expect(persons.getByMaxUserId(555)).toBeUndefined();
    expect(findUsableInvite(db, invite.code)).not.toBeNull();

    await harness.message(harness.context({ message: { body: { text: '  Иван  ' } } }));
    expect(persons.getByMaxUserId(555)!.name).toBe('Иван');
    expect(persons.list(true)).toHaveLength(2);
    await expect(
      harness.action(harness.context({ callback: { callback_id: 'c2', payload: 'bind-name:y' } })),
    ).resolves.toBeUndefined();
    expect(persons.list(true)).toHaveLength(2);
  });

  it('keeps a submitted request when owner notification fails', async () => {
    persons.update(ownerId, { max_user_id: 111 });
    const invite = createInvite(db, ownerId);
    const harness = bindingHarness();
    await harness.started(harness.context({ startPayload: invite.code }));
    await harness.action(
      harness.context({ callback: { callback_id: 'c1', payload: 'bind-name:n' } }),
    );
    vi.mocked(harness.sender.sendKeyboard).mockRejectedValue(new Error('MAX unavailable'));
    await harness.message(harness.context({ message: { body: { text: 'Рита' } } }));

    expect(persons.getByMaxUserId(555)).toMatchObject({ name: 'Рита', binding_status: 'pending' });
    expect(harness.replies).toContain(
      'Здравствуйте, Рита! Заявка отправлена владельцу. Я напишу, когда её подтвердят.',
    );
    await harness.started(harness.context({ startPayload: invite.code }));
    expect(harness.replies.at(-1)).toBe('Ваша заявка уже ожидает подтверждения владельца.');
  });

  it('keeps the invite and session when profile creation rolls back', async () => {
    const invite = createInvite(db, ownerId);
    const harness = bindingHarness();
    await harness.started(harness.context({ startPayload: invite.code }));
    db.exec("CREATE TRIGGER fail_binding BEFORE INSERT ON persons BEGIN SELECT RAISE(ABORT, 'binding failed'); END");

    await harness.action(
      harness.context({ callback: { callback_id: 'c1', payload: 'bind-name:y' } }),
    );

    expect(findUsableInvite(db, invite.code)).not.toBeNull();
    expect(persons.getByMaxUserId(555)).toBeUndefined();
    expect(
      db.prepare('SELECT stage FROM binding_sessions WHERE max_user_id = 555').get(),
    ).toEqual({ stage: 'confirm_name' });
  });

  it('reactivates a rejected profile when it applies again', async () => {
    const rejected = persons.create({
      name: 'Иван',
      max_user_id: 555,
      binding_status: 'pending',
    });
    persons.softDelete(rejected.id);
    const invite = createInvite(db, ownerId);
    const harness = bindingHarness();
    await harness.started(harness.context({ startPayload: invite.code }));
    await harness.action(
      harness.context({ callback: { callback_id: 'c1', payload: 'bind-name:y' } }),
    );

    expect(persons.list(true)).toHaveLength(2);
    expect(persons.get(rejected.id)).toMatchObject({ active: 1, binding_status: 'pending' });
  });
});
