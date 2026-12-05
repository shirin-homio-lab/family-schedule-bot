import type { Bot } from '@maxhub/max-bot-api';
import type { PersonsRepo } from '../../storage/repositories/persons.js';

export function registerStrangerGuard(bot: Bot, persons: PersonsRepo): void {
  const refused = new Set<number>();

  bot.on('message_created', async (ctx, next) => {
    const recipient = (ctx.message as { recipient?: { chat_type?: string } } | undefined)
      ?.recipient;
    const chatType = String(recipient?.chat_type ?? '').toLowerCase();
    if (chatType !== 'dialog') return next();

    const user = ctx.user as { user_id?: number } | null | undefined;
    const userId = user?.user_id;
    const person = userId ? persons.getByMaxUserId(userId) : undefined;
    if (person && person.active === 1 && person.binding_status === 'active') {
      return next();
    }

    if (userId && !refused.has(userId)) {
      refused.add(userId);
      await ctx.reply('Этот бот — семейный, доступ по приглашению владельца.');
    }
    // Посторонним цепочку не продолжаем (FR-028).
  });
}
