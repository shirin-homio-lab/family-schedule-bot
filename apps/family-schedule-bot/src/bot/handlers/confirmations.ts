import type { Bot } from '@maxhub/max-bot-api';
import type { Db } from '../../storage/db.js';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
import type { Sender } from '../sender.js';
import { resolvePendingDay } from '../../core/confirmations.js';
import { formatDateRu } from '../../core/time.js';
import { logger } from '../../config/logger.js';

interface Deps {
  db: Db;
  persons: PersonsRepo;
  sender: Sender;
}

export function registerConfirmations(bot: Bot, deps: Deps): void {
  bot.action(/^conf:([yn]):(.+)$/, async (ctx) => {
    const chatId = ctx.chatId;
    const callback = ctx.callback;
    const userId = (ctx.user as { user_id?: number } | null | undefined)?.user_id;
    if (!chatId || !callback) return;

    const match = callback.payload?.match(/^conf:([yn]):(.+)$/);
    if (!match) return;
    const [, answer, pendingDayId] = match;

    const person = userId ? deps.persons.getByMaxUserId(userId) : undefined;
    const pendingDay = deps.db
      .prepare('SELECT * FROM pending_days WHERE id = ?')
      .get(pendingDayId) as { person_id: string; date: string; status: string } | undefined;

    if (!person || !pendingDay || pendingDay.person_id !== person.id) {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Этот запрос не для вас.');
      return;
    }

    if (pendingDay.status !== 'awaiting') {
      await deps.sender.answerCallback(callback.callback_id, chatId, 'Ответ уже принят.');
      return;
    }

    const work = answer === 'y';
    const resolved = resolvePendingDay(deps.db, pendingDayId, work);
    if (!resolved) {
      await deps.sender.answerCallback(
        callback.callback_id,
        chatId,
        'Срок ответа истёк или ответ уже принят.',
      );
      return;
    }
    logger.info({ pendingDayId, work }, 'pending day resolved');
    await deps.sender.answerCallback(
      callback.callback_id,
      chatId,
      `✅ Принято: ${formatDateRu(pendingDay.date)} — ${work ? 'работаете' : 'не работаете'}`,
    );
  });
}
