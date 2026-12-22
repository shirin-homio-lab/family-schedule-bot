import type { Bot } from '@maxhub/max-bot-api';
import type { Db } from '../../storage/db.js';
import type { PersonsRepo, Person } from '../../storage/repositories/persons.js';
import type { Sender } from '../sender.js';
import { findUsableInvite, useInvite } from '../../core/invites.js';
import { buildMainMenu } from '../query.js';
import { logger } from '../../config/logger.js';

interface Deps {
  db: Db;
  persons: PersonsRepo;
  sender: Sender;
}

interface UserLike {
  user_id?: number;
  name?: string;
  first_name?: string;
  last_name?: string;
}

interface BindingSession {
  max_user_id: number;
  invite_code: string;
  max_profile_name: string | null;
  suggested_name: string | null;
  stage: 'confirm_name' | 'enter_name';
}

function profileName(user: UserLike | null | undefined): string {
  if (!user) return 'Новый участник';
  const composed = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return (user.name ?? composed) || 'Новый участник';
}

function getSession(db: Db, userId: number): BindingSession | undefined {
  return db.prepare('SELECT * FROM binding_sessions WHERE max_user_id = ?').get(userId) as
    | BindingSession
    | undefined;
}

function saveSession(
  db: Db,
  userId: number,
  code: string,
  name: string,
  stage: BindingSession['stage'] = 'confirm_name',
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO binding_sessions (max_user_id, invite_code, max_profile_name, suggested_name, stage, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(max_user_id) DO UPDATE SET invite_code = excluded.invite_code,
       max_profile_name = excluded.max_profile_name, suggested_name = excluded.suggested_name,
       stage = excluded.stage, updated_at = excluded.updated_at`,
  ).run(userId, code, name, name, stage, now, now);
}

async function notifyOwner(deps: Deps, applicant: Person, profile: string): Promise<void> {
  const owner = deps.persons.getOwner();
  if (!owner?.max_user_id) return;
  await deps.sender.sendKeyboard(
    owner.max_user_id,
    `Новая заявка на привязку: **${applicant.name}** (профиль MAX: ${profile}). Проверьте и подтвердите.`,
    [
      [
        { text: 'Подтвердить', payload: `bind:a:${applicant.id}` },
        { text: 'Отклонить', payload: `bind:r:${applicant.id}` },
      ],
    ],
  );
}

async function notifyOwnerSafely(deps: Deps, applicant: Person, profile: string): Promise<void> {
  try {
    await notifyOwner(deps, applicant, profile);
  } catch (err) {
    logger.error({ err: String(err), personId: applicant.id }, 'owner binding notification failed');
  }
}

function submitBinding(deps: Deps, session: BindingSession, name: string): Person {
  deps.db.exec('BEGIN');
  try {
    const invite = findUsableInvite(deps.db, session.invite_code);
    if (!invite || !useInvite(deps.db, invite.id, session.max_user_id)) {
      throw new Error('Invite is no longer usable');
    }
    const existing = deps.persons.getByMaxUserId(session.max_user_id);
    let applicant: Person;
    if (existing) {
      deps.db.prepare(
        `UPDATE persons SET name = ?, binding_status = 'pending', active = 1,
         max_profile_name = ?, invite_code = ?, updated_at = ? WHERE id = ?`,
      ).run(
        name,
        session.max_profile_name,
        session.invite_code,
        new Date().toISOString(),
        existing.id,
      );
      applicant = deps.persons.get(existing.id)!;
    } else {
      applicant = deps.persons.create({
        name,
        max_user_id: session.max_user_id,
        binding_status: 'pending',
        max_profile_name: session.max_profile_name,
        invite_code: session.invite_code,
      });
    }
    deps.db.prepare('DELETE FROM binding_sessions WHERE max_user_id = ?').run(session.max_user_id);
    deps.db.exec('COMMIT');
    return applicant;
  } catch (err) {
    deps.db.exec('ROLLBACK');
    throw err;
  }
}

export function registerBinding(bot: Bot, deps: Deps): void {
  bot.on('bot_started', async (ctx) => {
    const chatId = ctx.chatId;
    const user = ctx.user as UserLike | null | undefined;
    const userId = user?.user_id;
    if (!chatId || !userId) return;

    const existing = deps.persons.getByMaxUserId(userId);
    if (existing && existing.active === 1 && existing.binding_status === 'active') {
      const menu = buildMainMenu();
      await deps.sender.sendText(chatId, `С возвращением, ${existing.name}!`);
      await deps.sender.sendKeyboard(chatId, menu.text, menu.rows ?? []);
      return;
    }

    if (existing && existing.active === 1 && existing.binding_status === 'pending') {
      await ctx.reply('Ваша заявка уже ожидает подтверждения владельца.');
      return;
    }

    const code = (ctx as { startPayload?: string }).startPayload;
    const invite = code ? findUsableInvite(deps.db, code) : null;
    if (!invite) {
      logger.info({ userId }, 'bot_started without usable invite ignored');
      return;
    }

    const name = profileName(user);
    saveSession(deps.db, userId, invite.code, name);
    await deps.sender.sendKeyboard(
      chatId,
      `Здравствуйте! Ваше имя в профиле MAX: **${name}**. Использовать его в семейном расписании?`,
      [
        [
          { text: 'Да, использовать', payload: 'bind-name:y' },
          { text: 'Указать другое имя', payload: 'bind-name:n' },
        ],
      ],
    );
  });

  bot.action(/^bind-name:(y|n)$/, async (ctx) => {
    const chatId = ctx.chatId;
    const userId = (ctx.user as UserLike | null | undefined)?.user_id;
    const callback = ctx.callback;
    if (!chatId || !userId || !callback) return;
    const session = getSession(deps.db, userId);
    if (!session) {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Начните привязку по ссылке ещё раз.');
      return;
    }

    if (callback.payload === 'bind-name:n') {
      saveSession(deps.db, userId, session.invite_code, session.max_profile_name ?? 'Новый участник', 'enter_name');
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Напишите имя для расписания.');
      return;
    }

    let applicant: Person;
    try {
      applicant = submitBinding(deps, session, session.suggested_name ?? 'Новый участник');
    } catch (err) {
      logger.error({ err: String(err), userId }, 'binding request failed');
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Не удалось отправить заявку. Начните по ссылке ещё раз.');
      return;
    }
    await deps.sender.answerCallback(callback.callback_id, chatId, 'Заявка отправлена владельцу.');
    logger.info({ personId: applicant.id }, 'binding request created');
    await notifyOwnerSafely(deps, applicant, session.max_profile_name ?? applicant.name);
  });

  bot.on('message_created', async (ctx, next) => {
    const userId = (ctx.user as UserLike | null | undefined)?.user_id;
    const chatId = ctx.chatId;
    if (!userId || !chatId) return next();
    const session = getSession(deps.db, userId);
    if (!session || session.stage !== 'enter_name') return next();

    const message = ctx.message as { body?: { text?: string } } | undefined;
    const name = message?.body?.text?.trim() ?? '';
    if (!name || name.length > 64) {
      await ctx.reply('Введите имя длиной от 1 до 64 символов.');
      return;
    }

    let applicant: Person;
    try {
      applicant = submitBinding(deps, session, name);
    } catch (err) {
      logger.error({ err: String(err), userId }, 'binding request failed');
      await ctx.reply('Не удалось отправить заявку. Начните по ссылке ещё раз.');
      return;
    }
    await ctx.reply(`Здравствуйте, ${name}! Заявка отправлена владельцу. Я напишу, когда её подтвердят.`);
    logger.info({ personId: applicant.id }, 'binding request created');
    await notifyOwnerSafely(deps, applicant, session.max_profile_name ?? name);
  });

  bot.action(/^bind:(a|r):(.+)$/, async (ctx) => {
    const chatId = ctx.chatId;
    const userId = (ctx.user as UserLike | null | undefined)?.user_id;
    const callback = ctx.callback;
    if (!chatId || !callback) return;

    const owner = deps.persons.getOwner();
    if (!owner || owner.max_user_id !== userId) {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Только владелец может это делать.');
      return;
    }

    const match = callback.payload?.match(/^bind:(a|r):(.+)$/);
    if (!match) return;
    const [, action, personId] = match;
    const applicant = deps.persons.get(personId);
    if (!applicant) {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Заявка уже обработана.');
      return;
    }

    if (action === 'a') {
      deps.persons.update(personId, { binding_status: 'active' });
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Привязка подтверждена');
      if (applicant.max_user_id) {
        const menu = buildMainMenu();
        await deps.sender.sendText(
          applicant.max_user_id,
          `Готово, ${applicant.name}! Владелец подтвердил доступ. Теперь вам доступно семейное расписание.`,
        );
        await deps.sender.sendKeyboard(applicant.max_user_id, menu.text, menu.rows ?? []);
      }
    } else {
      deps.persons.softDelete(personId);
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Заявка отклонена');
      if (applicant.max_user_id) {
        await deps.sender.sendText(
          applicant.max_user_id,
          'К сожалению, владелец отклонил заявку. Если это ошибка — свяжитесь с ним.',
        );
      }
    }
    logger.info({ personId, action }, 'binding request processed');
  });
}
