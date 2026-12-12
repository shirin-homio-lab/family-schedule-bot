import { Keyboard, type Bot } from '@maxhub/max-bot-api';
import { parseGroupButtons, type GroupsRepo } from '../../storage/repositories/groups.js';
import { buildMainMenu } from '../query.js';
import { logger } from '../../config/logger.js';

export function registerGroupLifecycle(bot: Bot, groups: GroupsRepo): void {
  bot.on('bot_added', async (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    const group = groups.upsertByChatId(chatId);
    logger.info({ chatId }, 'bot added to group');
    const menu = buildMainMenu(parseGroupButtons(group.buttons));
    await ctx.reply(
      'Привет! Я бот семейного расписания. Каждое утро буду присылать сюда план дня, а вечером — план на завтра. Расписание настраивает владелец в админке.\n\nВажно: сделайте меня администратором группы — иначе я не смогу видеть команды и кнопки в этой беседе.',
      {
        attachments: [
          Keyboard.inlineKeyboard(
            (menu.rows ?? []).map((row) =>
              row.map((button) => Keyboard.button.callback(button.text, button.payload)),
            ),
          ),
        ],
      } as never,
    );
  });

  bot.on('bot_removed', (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    groups.deactivate(chatId);
    logger.info({ chatId }, 'bot removed from group, mailing stopped');
  });
}
