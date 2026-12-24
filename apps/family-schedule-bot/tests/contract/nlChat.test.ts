import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Bot } from '@maxhub/max-bot-api';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo, type Person } from '../../src/storage/repositories/persons.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { DialogsRepo } from '../../src/storage/repositories/dialogs.js';
import { registerNlChat, type NlDeps } from '../../src/bot/handlers/nlChat.js';
import { registerStrangerGuard } from '../../src/bot/handlers/stranger.js';
import type { LlmGateway, LlmMessage } from '../../src/llm/gateway.js';
import { weekdayOf, todayInTz } from '../../src/core/time.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let groups: GroupsRepo;
let dialogs: DialogsRepo;
let owner: Person;
let masha: Person;
let misha: Person;
let sentTexts: string[];
let sentKeyboards: { text: string; rows: { text: string; payload: string }[][] }[];
let callbackAnswers: string[];
let gatewayCalls: LlmMessage[][];

function textUpdate(chatId: number, userId: number, text: string, chatType = 'dialog') {
  return {
    update_type: 'message_created',
    timestamp: Date.now(),
    user: { user_id: userId },
    message: {
      body: { mid: 'm1', text },
      recipient: { chat_id: chatId, chat_type: chatType },
      sender: { user_id: userId },
    },
  } as never;
}

function callbackUpdate(chatId: number, userId: number, payload: string) {
  return {
    update_type: 'message_callback',
    timestamp: Date.now(),
    callback: { callback_id: 'cb1', payload, user: { user_id: userId } },
    message: { recipient: { chat_id: chatId } },
  } as never;
}

function gatewayWith(replies: string[]): LlmGateway {
  let i = 0;
  return {
    chat: async (messages: LlmMessage[]) => {
      gatewayCalls.push(messages);
      return replies[Math.min(i++, replies.length - 1)];
    },
  } as unknown as LlmGateway;
}

function makeDeps(gateway: LlmGateway | null): NlDeps {
  const sender = {
    sendText: async (_chatId: number, text: string) => void sentTexts.push(text),
    sendKeyboard: async (_chatId: number, text: string, rows: never) =>
      void sentKeyboards.push({ text, rows: rows as never }),
    answerCallback: async (_id: string, _chatId: number, text?: string) =>
      void callbackAnswers.push(text ?? ''),
  } as never;
  return {
    db,
    persons,
    groups,
    dialogs,
    sender,
    gateway,
    writerTemperature: 0.7,
  };
}

function registeredBot(gateway: LlmGateway | null): Bot {
  const bot = new Bot('token');
  registerStrangerGuard(bot, { persons, groups });
  registerNlChat(bot, makeDeps(gateway));
  return bot;
}

async function dispatch(bot: Bot, update: never): Promise<void> {
  await (bot as unknown as { handleUpdate: (u: never) => Promise<void> }).handleUpdate(update);
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  groups = new GroupsRepo(db);
  dialogs = new DialogsRepo(db);
  owner = persons.create({ name: 'Папа', binding_status: 'active', is_owner: true, max_user_id: 1 });
  masha = persons.create({ name: 'Маша', binding_status: 'active', max_user_id: 2 });
  misha = persons.create({ name: 'Миша', binding_status: 'active', max_user_id: 3 });
  sentTexts = [];
  sentKeyboards = [];
  callbackAnswers = [];
  gatewayCalls = [];
});

describe('nl dispatcher gates (2.2 / 6.2)', () => {
  it('without LLM config answers neutrally and never calls the provider', async () => {
    const bot = registeredBot(null);
    await dispatch(bot, textUpdate(100, 2, 'что у Маши завтра?'));
    expect(sentTexts).toEqual([
      'Я пока не умею отвечать на свободный текст. Используйте кнопки — с ними я точно справлюсь.',
    ]);
    expect(gatewayCalls).toHaveLength(0);
  });

  it('a stranger gets silence and their text never reaches the LLM', async () => {
    const bot = registeredBot(gatewayWith(['{"kind":"query"}']));
    await dispatch(bot, textUpdate(100, 999, 'что завтра?'));
    expect(sentTexts).toHaveLength(0);
    expect(sentKeyboards).toHaveLength(0);
    expect(gatewayCalls).toHaveLength(0);
  });

  it('ignores free text in a group without owner present', async () => {
    const group = groups.upsertByChatId(500);
    groups.setOwnerPresent(500, false);
    void group;
    const bot = registeredBot(gatewayWith(['{"kind":"query"}']));
    await dispatch(bot, textUpdate(500, 2, 'что завтра?', 'chat'));
    expect(gatewayCalls).toHaveLength(0);
    expect(sentTexts).toHaveLength(0);
  });
});

describe('nl query flow (6.2)', () => {
  it('answers a question through parser and writer with scoped data only', async () => {
    const today = todayInTz('Europe/Moscow');
    const eventId = randomUUID();
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
       VALUES (?, ?, 'Секция', 'training', 'recurring', 0, '17:00', '18:00')`,
    ).run(eventId, masha.id);
    db.prepare(
      'INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, ?)',
    ).run(randomUUID(), eventId, weekdayOf(today), 'any');

    const bot = registeredBot(
      gatewayWith([
        JSON.stringify({ kind: 'query', person: 'Маша', date: today }),
        'Сегодня у Маши секция с 17:00 до 18:00.',
      ]),
    );
    await dispatch(bot, textUpdate(100, 1, 'что у Маши сегодня?'));

    expect(gatewayCalls).toHaveLength(2); // парсер + формулировщик
    expect(sentTexts).toEqual(['Сегодня у Маши секция с 17:00 до 18:00.']);
    const writerPrompt = gatewayCalls[1][0].content;
    expect(writerPrompt).toContain('Секция');
    expect(writerPrompt).not.toContain('Миша');
  });

  it('replies honestly when the asked person is hidden from the viewer', async () => {
    db.prepare(
      'INSERT INTO personal_visibility (viewer_person_id, target_person_id, visible) VALUES (?, ?, 0)',
    ).run(misha.id, masha.id);
    const bot = registeredBot(
      gatewayWith([JSON.stringify({ kind: 'query', person: 'Маша' })]),
    );
    await dispatch(bot, textUpdate(100, 3, 'что у Маши?'));
    expect(sentTexts).toEqual(['Не нашёл «Маша» в доступном расписании.']);
  });

  it('uses a template answer when the writer provider fails', async () => {
    let calls = 0;
    const gateway = {
      chat: async (messages: LlmMessage[]) => {
        gatewayCalls.push(messages);
        calls += 1;
        if (calls === 1) return JSON.stringify({ kind: 'query', person: 'Маша' });
        throw new Error('writer down');
      },
    } as unknown as LlmGateway;
    const bot = registeredBot(gateway);
    await dispatch(bot, textUpdate(100, 1, 'что у Маши?'));
    expect(sentTexts[0]).toContain('🌤️ Событий нет.');
  });
});

describe('nl mutation flow (6.2)', () => {
  const createIntent = JSON.stringify({
    kind: 'create',
    person: 'Миша',
    event: 'секция',
    date: '2026-12-24',
    newStart: '17:00',
    newEnd: '18:00',
    eventType: 'training',
  });

  it('creates an event after draft confirmation and reports to the owner', async () => {
    const bot = registeredBot(gatewayWith([createIntent]));
    await dispatch(bot, textUpdate(100, 1, 'у Миши завтра секция 17-18'));

    expect(sentKeyboards).toHaveLength(1);
    expect(sentKeyboards[0].text).toContain('Миша');
    const applyPayload = sentKeyboards[0].rows[0][0].payload;
    expect(applyPayload).toMatch(/^nl:a:/);

    await dispatch(bot, callbackUpdate(100, 1, applyPayload));
    expect(callbackAnswers).toContain('✅ Готово.');
    const created = db
      .prepare("SELECT title FROM events WHERE person_id = ? AND active = 1")
      .all(misha.id) as { title: string }[];
    expect(created.map((e) => e.title)).toEqual(['Секция']);
    // Владелец инициировал — уведомления владельцу нет.
    expect(sentTexts.filter((t) => t.startsWith('⚡'))).toHaveLength(0);
  });

  it('member changes are reported to the owner in personal chat', async () => {
    const bot = registeredBot(gatewayWith([createIntent.replace('"Миша"', '"Миша"')]));
    // Миша создаёт событие себе («у меня» — person отсутствует).
    const memberIntent = JSON.stringify({
      kind: 'create',
      event: 'секция',
      date: '2026-12-24',
      newStart: '17:00',
      newEnd: '18:00',
      eventType: 'training',
    });
    const bot2 = registeredBot(gatewayWith([memberIntent]));
    void bot;
    await dispatch(bot2, textUpdate(100, 3, 'у меня завтра секция 17-18'));
    const applyPayload = sentKeyboards[0].rows[0][0].payload;
    await dispatch(bot2, callbackUpdate(100, 3, applyPayload));

    const notices = sentTexts.filter((t) => t.startsWith('⚡'));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('Миша');
    expect(notices[0]).toContain('добавил событие «Секция»');
  });

  it('a member gets a clear refusal when touching someone else schedule', async () => {
    const eventId = randomUUID();
    db.prepare(
      `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
       VALUES (?, ?, 'Секция', 'training', 'recurring', 0, '17:00', '18:00')`,
    ).run(eventId, masha.id);
    const bot = registeredBot(
      gatewayWith([JSON.stringify({ kind: 'cancel', person: 'Маша', event: 'секция' })]),
    );
    await dispatch(bot, textUpdate(100, 3, 'отмени секцию Маши'));
    expect(sentTexts).toEqual(['Это расписание Маша — ты можешь менять только своё.']);
    expect(db.prepare('SELECT active FROM events WHERE id = ?').get(eventId)).toEqual({ active: 1 });
  });

  it('cancel button closes the draft without touching the schedule', async () => {
    const bot = registeredBot(gatewayWith([createIntent]));
    await dispatch(bot, textUpdate(100, 1, 'у Миши завтра секция 17-18'));
    const cancelPayload = sentKeyboards[0].rows[0][1].payload;
    await dispatch(bot, callbackUpdate(100, 1, cancelPayload));
    expect(callbackAnswers[0]).toContain('Отменено');
    expect(db.prepare('SELECT COUNT(*) AS c FROM events').get()).toEqual({ c: 0 });
  });

  it('an expired dialog button is rejected without applying anything', async () => {
    const bot = registeredBot(gatewayWith([createIntent]));
    await dispatch(bot, textUpdate(100, 1, 'у Миши завтра секция 17-18'));
    const applyPayload = sentKeyboards[0].rows[0][0].payload;

    const sessionId = applyPayload.split(':')[2];
    db.prepare("UPDATE dialog_sessions SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(
      sessionId,
    );

    await dispatch(bot, callbackUpdate(100, 1, applyPayload));
    expect(callbackAnswers[0]).toContain('Диалог завершён');
    expect(db.prepare('SELECT COUNT(*) AS c FROM events').get()).toEqual({ c: 0 });
  });

  it('button taps are recorded in dialog history as user turns', async () => {
    const bot = registeredBot(gatewayWith([createIntent]));
    await dispatch(bot, textUpdate(100, 1, 'у Миши завтра секция 17-18'));
    const applyPayload = sentKeyboards[0].rows[0][0].payload;
    await dispatch(bot, callbackUpdate(100, 1, applyPayload));
    const sessionId = applyPayload.split(':')[2];
    const history = dialogs.listMessages(sessionId);
    expect(history.some((m) => m.role === 'user' && m.text === 'Применить')).toBe(true);
  });
});
