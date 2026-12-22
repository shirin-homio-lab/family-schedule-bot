import type { Bot } from '@maxhub/max-bot-api';
import { parseGroupButtons, type GroupsRepo } from '../../storage/repositories/groups.js';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
import type { Sender } from '../sender.js';
import { buildMainMenu } from '../query.js';
import { isOwnerPresent } from '../ownerGate.js';
import { logger } from '../../config/logger.js';

interface Deps {
  groups: GroupsRepo;
  persons: PersonsRepo;
  sender: Sender;
}

const GREETING_TEXT =
  'Привет! Я бот семейного расписания. Каждое утро буду присылать сюда план дня, а вечером — план на завтра. Расписание настраивает владелец в админке.\n\nВажно: сделайте меня администратором группы — иначе я не смогу видеть команды и кнопки в этой беседе.';

// Бот «живёт» в группе только при подтверждённом присутствии владельца.
// Нельзя вычислить состав (ошибка/запрет API) => считаем владельца отсутствующим.
export function registerGroupLifecycle(bot: Bot, deps: Deps): void {
  const ownerId = () => deps.persons.getOwner()?.max_user_id ?? null;

  const greet = async (chatId: number): Promise<void> => {
    const group = deps.groups.getByChatId(chatId);
    if (!group) return;
    const menu = buildMainMenu(parseGroupButtons(group.buttons));
    await deps.sender.sendKeyboard(chatId, GREETING_TEXT, menu.rows ?? []);
  };

  const activateIfOwnerPresent = async (chatId: number, greetOnActivate: boolean): Promise<void> => {
    const present = await isOwnerPresent(bot, deps.persons, chatId);
    deps.groups.setOwnerPresent(chatId, present);
    if (!present) {
      logger.info({ chatId }, 'group without owner: bot stays silent');
      return;
    }
    logger.info({ chatId }, 'group with owner confirmed');
    if (greetOnActivate) await greet(chatId);
  };

  bot.on('bot_added', async (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    deps.groups.upsertByChatId(chatId);
    const addedBy = (ctx.user as { user_id?: number } | null | undefined)?.user_id;
    if (addedBy && addedBy === ownerId()) {
      deps.groups.setOwnerPresent(chatId, true);
      logger.info({ chatId, addedBy }, 'bot added by owner');
      await greet(chatId);
      return;
    }
    await activateIfOwnerPresent(chatId, true);
  });

  bot.on('user_added', async (ctx) => {
    const chatId = ctx.chatId;
    const userId = (ctx.user as { user_id?: number } | null | undefined)?.user_id;
    if (!chatId || !userId || userId !== ownerId()) return;
    if (!deps.groups.getByChatId(chatId)) return;
    deps.groups.setOwnerPresent(chatId, true);
    logger.info({ chatId }, 'owner joined group, delivery resumed');
  });

  bot.on('user_removed', async (ctx) => {
    const chatId = ctx.chatId;
    const userId = (ctx.user as { user_id?: number } | null | undefined)?.user_id;
    if (!chatId || !userId || userId !== ownerId()) return;
    if (!deps.groups.getByChatId(chatId)) return;
    deps.groups.setOwnerPresent(chatId, false);
    logger.info({ chatId }, 'owner left group, delivery paused');
  });

  // Права админа могли быть выданы после добавления: пока их не было,
  // проверка состава могла не пройти — пробуем активировать заново.
  // Событие ещё не в типах SDK 0.3.1, поэтому ловим через предикат.
  bot.on(
    (ctx): ctx is typeof ctx =>
      (ctx as { update_type?: string }).update_type === 'bot_admin_permissions_changed',
    async (ctx) => {
      const chatId = ctx.chatId;
      if (!chatId) return;
      const group = deps.groups.getByChatId(chatId);
      if (!group || group.owner_present) return;
      await activateIfOwnerPresent(chatId, true);
    },
  );

  bot.on('bot_removed', (ctx) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    deps.groups.deactivate(chatId);
    logger.info({ chatId }, 'bot removed from group, mailing stopped');
  });
}
