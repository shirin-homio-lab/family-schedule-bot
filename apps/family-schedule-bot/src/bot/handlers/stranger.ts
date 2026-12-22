import type { Bot } from '@maxhub/max-bot-api';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
import type { GroupsRepo } from '../../storage/repositories/groups.js';
import { logger } from '../../config/logger.js';

interface Deps {
  persons: PersonsRepo;
  groups: GroupsRepo;
}

function isBound(person: { active: number; binding_status: string } | undefined): boolean {
  return !!person && person.active === 1 && person.binding_status === 'active';
}

// Посторонним — тишина: никаких ответов и откликов на кнопки, как будто бот
// не запущен. Обращения журналируются на сервере (FR-028, stealth).
export function registerStrangerGuard(bot: Bot, deps: Deps): void {
  bot.on('message_created', async (ctx, next) => {
    const recipient = (ctx.message as { recipient?: { chat_type?: string } } | undefined)
      ?.recipient;
    const chatType = String(recipient?.chat_type ?? '').toLowerCase();
    if (chatType !== 'dialog') return next();

    const user = ctx.user as { user_id?: number } | null | undefined;
    const userId = user?.user_id;
    const person = userId ? deps.persons.getByMaxUserId(userId) : undefined;
    if (isBound(person)) {
      return next();
    }

    logger.info({ userId }, 'message from unbound user ignored');
    // Посторонним цепочку не продолжаем (FR-028).
  });

  bot.on('message_callback', async (ctx, next) => {
    const chatId = ctx.chatId;
    if (!chatId) return;
    if (deps.groups.getByChatId(chatId)) return next();

    const user = ctx.user as { user_id?: number } | null | undefined;
    const userId = user?.user_id;
    const person = userId ? deps.persons.getByMaxUserId(userId) : undefined;
    if (isBound(person)) {
      return next();
    }

    logger.info({ userId, chatId }, 'callback from unbound user ignored');
    // Не отвечаем на callback: для постороннего бот выглядит незапущенным.
  });
}
