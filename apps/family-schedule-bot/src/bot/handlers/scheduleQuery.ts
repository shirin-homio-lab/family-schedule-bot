import type { Bot } from '@maxhub/max-bot-api';
import type { Db } from '../../storage/db.js';
import type { GroupsRepo } from '../../storage/repositories/groups.js';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
import type { Sender } from '../sender.js';
import {
  buildGroupScope,
  buildPersonalScope,
  buildMainMenu,
  buildQueryResponse,
} from '../query.js';
import { logger } from '../../config/logger.js';

interface Deps {
  db: Db;
  groups: GroupsRepo;
  persons: PersonsRepo;
  sender: Sender;
}

// В группах клиент MAX присылает команду с упоминанием: «@bot_name /start»
// (без markup, поэтому очистка упоминания в SDK не срабатывает). Принимаем оба вида.
export function commandPattern(name: string): RegExp {
  return new RegExp(`^(?:@\\S+\\s+)?\\/${name}(?:@\\w+)?$`, 'i');
}

interface CtxLike {
  callback?: { callback_id: string; payload?: string };
  chatId?: number | null;
  user?: { user_id?: number } | null;
}

export function registerMenu(bot: Bot, deps: Deps): void {
  const showMenu = async (ctx: { chatId?: number | null }) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    const group = deps.groups.getByChatId(chatId);
    const menu = buildMainMenu(group ? buildGroupScope(deps.db, group.id, group.timezone).buttons : undefined);
    await deps.sender.sendKeyboard(chatId, menu.text, menu.rows ?? []);
  };
  bot.hears(commandPattern('start'), showMenu);
}

export function registerScheduleQuery(bot: Bot, deps: Deps): void {
  const handle = async (ctx: CtxLike) => {
    const payload = ctx.callback?.payload ?? '';
    const chatId = ctx.chatId;
    if (!chatId || !ctx.callback) return;

    try {
      const group = deps.groups.getByChatId(chatId);
      if (group) {
        if (!group.active || !group.owner_present) {
          logger.info({ chatId }, 'schedule query in group without owner ignored');
          return;
        }
        const response = buildQueryResponse(
          deps.db,
          buildGroupScope(deps.db, group.id, group.timezone),
          payload,
        );
        await deps.sender.answerCallback(ctx.callback.callback_id, chatId);
        await deps.sender.sendKeyboard(chatId, response.text, response.rows ?? []);
        return;
      }

      const userId = ctx.user?.user_id;
      const viewer = userId ? deps.persons.getByMaxUserId(userId) : undefined;
      if (!viewer || viewer.active !== 1 || viewer.binding_status !== 'active') {
        logger.info({ userId, chatId }, 'schedule query from unbound user ignored');
        return;
      }
      const response = buildQueryResponse(deps.db, buildPersonalScope(deps.db, viewer), payload);
      await deps.sender.answerCallback(ctx.callback.callback_id, chatId);
      await deps.sender.sendKeyboard(chatId, response.text, response.rows ?? []);
    } catch (err) {
      logger.error({ err: String(err), payload }, 'schedule query failed');
      await deps.sender.answerCallback(
        ctx.callback.callback_id,
        chatId,
        'Не смог собрать расписание, попробуйте чуть позже',
      );
    }
  };

  bot.action(/^q:/, handle);
  bot.action(/^p:/, handle);
}
