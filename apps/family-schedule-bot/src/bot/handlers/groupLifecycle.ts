import type { Bot } from '@maxhub/max-bot-api';
import type { GroupsRepo } from '../../storage/repositories/groups.js';
import { logger } from '../../config/logger.js';

export function registerGroupLifecycle(bot: Bot, groups: GroupsRepo): void {
  bot.on('bot_added', async (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    groups.upsertByChatId(chatId);
    logger.info({ chatId }, 'bot added to group');
    await ctx.reply(
      'Привет! Я бот семейного расписания. Каждое утро буду присылать сюда план дня, а вечером — план на завтра. Расписание настраивает владелец в админке.\n\nВажно: сделайте меня администратором группы — иначе я не смогу видеть команды и кнопки в этой беседе.',
    );
  });

  bot.on('bot_removed', (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    groups.deactivate(chatId);
    logger.info({ chatId }, 'bot removed from group, mailing stopped');
  });
}
