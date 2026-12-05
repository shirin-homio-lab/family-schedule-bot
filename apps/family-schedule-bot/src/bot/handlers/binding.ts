import type { Bot } from '@maxhub/max-bot-api';
import type { Db } from '../../storage/db.js';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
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

function profileName(user: UserLike | null | undefined): string {
  if (!user) return 'Новый участник';
  const composed = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return (user.name ?? composed) || 'Новый участник';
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

    const code = (ctx as { startPayload?: string }).startPayload;
    const invite = code ? findUsableInvite(deps.db, code) : null;
    if (!invite || !useInvite(deps.db, invite.id, userId)) {
      await ctx.reply('Этот бот — семейный, доступ по приглашению владельца.');
      return;
    }

    const name = profileName(user);
    let applicant = existing && existing.active === 1 ? existing : null;
    if (applicant) {
      deps.persons.update(applicant.id, { binding_status: 'pending', name });
    } else {
      applicant = deps.persons.create({ name, max_user_id: userId, binding_status: 'pending' });
    }

    await ctx.reply(
      `Здравствуйте, ${name}! Заявка отправлена владельцу. Я напишу, когда её подтвердят.`,
    );

    const owner = deps.persons.getOwner();
    if (owner?.max_user_id) {
      await deps.sender.sendKeyboard(
        owner.max_user_id,
        `Новая заявка на привязку: **${name}** (профиль MAX: ${name}). Проверьте и подтвердите.`,
        [
          [
            { text: 'Подтвердить', payload: `bind:a:${applicant.id}` },
            { text: 'Отклонить', payload: `bind:r:${applicant.id}` },
          ],
        ],
      );
    }
    logger.info({ personId: applicant.id }, 'binding request created');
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
