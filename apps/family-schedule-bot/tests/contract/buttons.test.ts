import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { buildMainMenu, buildQueryResponse, buildGroupScope, MAIN_MENU_ROWS } from '../../src/bot/query.js';
import { todayInTz, weekdayOf } from '../../src/core/time.js';
import { registerGroupLifecycle } from '../../src/bot/handlers/groupLifecycle.js';
import type { Bot } from '@maxhub/max-bot-api';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

function respond(db: Db, groupId: string, payload: string) {
  return buildQueryResponse(db, buildGroupScope(db, groupId, 'Europe/Moscow'), payload);
}

let db: Db;
let persons: PersonsRepo;
let groups: GroupsRepo;
let groupId: string;
let mashaId: string;
let papaId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  groups = new GroupsRepo(db);
  groupId = groups.upsertByChatId(100).id;
  mashaId = persons.create({ name: 'Маша', binding_status: 'active' }).id;
  papaId = persons.create({ name: 'Папа', binding_status: 'active' }).id;

  const today = todayInTz('Europe/Moscow');
  const wd = weekdayOf(today);
  const eventId = randomUUID();
  db.prepare(
    `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
     VALUES (?, ?, 'Плавание', 'club', 'recurring', 0, '17:00', '18:30')`,
  ).run(eventId, mashaId);
  db.prepare(
    'INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, ?)',
  ).run(randomUUID(), eventId, wd, 'any');
});

describe('commandPattern (групповые упоминания MAX)', () => {
  it('matches plain, mention-suffixed and mention-prefixed commands', async () => {
    const { commandPattern } = await import('../../src/bot/handlers/scheduleQuery.js');
    const re = commandPattern('start');
    expect(re.test('/start')).toBe(true);
    expect(re.test('/start@se15266037_bot')).toBe(true);
    expect(re.test('@se15266037_bot /start')).toBe(true);
    expect(re.test('/startx')).toBe(false);
    expect(re.test('обычный текст')).toBe(false);
  });
});

describe('bot UX contract (contracts/bot-ux.md)', () => {
  it('main menu matches the contract', () => {
    const menu = buildMainMenu();
    expect(menu.rows).toEqual(MAIN_MENU_ROWS);
    const flat = menu.rows!.flat().map((b) => b.text);
    expect(flat).toEqual(['Сегодня', 'Завтра', 'Неделя', 'Выбрать члена семьи']);
  });

  it('q:today returns today summary with all visible persons', () => {
    const response = respond(db, groupId, 'q:today');
    expect(response.text).toContain('**📅 Сегодня,');
    expect(response.text).toContain('**Маша**');
    expect(response.text).toContain('Плавание — 17:00–18:30');
  });

  it('q:pick lists only visible persons', () => {
    db.prepare('INSERT INTO group_visibility (group_id, person_id, visible) VALUES (?, ?, 0)').run(
      groupId,
      papaId,
    );
    const response = respond(db, groupId, 'q:pick');
    const names = response.rows!.flat().map((b) => b.text);
    expect(names).toContain('Маша');
    expect(names).not.toContain('Папа');
  });

  it('person flow: p:<id> → period buttons → person week summary', () => {
    const pick = respond(db, groupId, `p:${mashaId}`);
    expect(pick.text).toContain('Маша');
    const week = respond(db, groupId, `q:week:${mashaId}`);
    expect(week.text).toContain('Плавание');
    expect(week.text).not.toContain('**Папа**');
  });

  it('hides hidden person schedule even by direct payload', () => {
    db.prepare('INSERT INTO group_visibility (group_id, person_id, visible) VALUES (?, ?, 0)').run(
      groupId,
      papaId,
    );
    const response = respond(db, groupId, `p:${papaId}`);
    expect(response.text).toBe('Этот человек недоступен.');
  });

  it('hides disabled buttons and rejects their direct payloads', () => {
    groups.update(groupId, {
      buttons: { today: true, tomorrow: false, week: true, member_picker: false },
    });

    const scope = buildGroupScope(db, groupId, 'Europe/Moscow');
    const menu = buildMainMenu(scope.buttons);
    expect(menu.rows!.flat().map((button) => button.payload)).toEqual(['q:today', 'q:week']);
    expect(respond(db, groupId, 'q:tomorrow').text).toBe('Эта кнопка отключена.');
    expect(respond(db, groupId, 'q:pick').text).toBe('Эта кнопка отключена.');
    expect(respond(db, groupId, `p:${mashaId}`).text).toBe('Эта кнопка отключена.');
  });

  it('includes the configured menu in the group greeting', async () => {
    groups.update(groupId, {
      buttons: { today: true, tomorrow: false, week: true, member_picker: false },
    });
    persons.create({
      name: 'Владелец',
      role_label: 'владелец',
      max_user_id: 42,
      binding_status: 'active',
      is_owner: true,
    });
    let addedHandler: ((ctx: unknown) => Promise<void>) | undefined;
    const sent: unknown[] = [];
    const bot = {
      on: (event: string, handler: (ctx: unknown) => Promise<void>) => {
        if (event === 'bot_added') addedHandler = handler;
      },
      api: {
        getChatMembers: async () => ({ members: [{ user_id: 42 }] }),
      },
    } as unknown as Bot;
    const sender = {
      sendKeyboard: async (chatId: number, text: string, rows: unknown[]) => {
        sent.push({ chatId, text, rows });
      },
    } as never;
    registerGroupLifecycle(bot, { groups, persons, sender });

    await addedHandler!({ chatId: 100, user: { user_id: 42 } });

    const serializedReply = JSON.stringify(sent[0]);
    expect(serializedReply).toContain('q:today');
    expect(serializedReply).not.toContain('q:tomorrow');
    expect(serializedReply).not.toContain('q:pick');
  });

  it('empty day returns friendly text', () => {
    db.prepare('UPDATE events SET active = 0').run();
    const response = respond(db, groupId, 'q:today');
    expect(response.text).toContain('Событий нет');
  });
});
