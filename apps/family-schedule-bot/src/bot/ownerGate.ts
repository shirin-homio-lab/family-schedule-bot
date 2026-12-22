import type { Bot } from '@maxhub/max-bot-api';
import type { PersonsRepo } from '../storage/repositories/persons.js';
import { logger } from '../config/logger.js';

// Состоит ли владелец в группе. Любая ошибка API трактуется как «нельзя
// вычислить» => false: бот молчит в группах, чей состав не подтверждён.
export async function isOwnerPresent(
  bot: Bot,
  persons: PersonsRepo,
  chatId: number,
): Promise<boolean> {
  const ownerId = persons.getOwner()?.max_user_id;
  if (!ownerId) return false;
  try {
    const { members } = await bot.api.getChatMembers(chatId, { user_ids: [ownerId] });
    return members.some((member) => member.user_id === ownerId);
  } catch (err) {
    logger.warn({ err: String(err), chatId }, 'owner presence check failed, treating as absent');
    return false;
  }
}
