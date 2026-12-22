import { describe, expect, it, vi } from 'vitest';
import type { Bot } from '@maxhub/max-bot-api';
import { isOwnerPresent } from '../../src/bot/ownerGate.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';

function makeBot(getChatMembers: unknown): Bot {
  return { api: { getChatMembers } } as unknown as Bot;
}

function makePersons(ownerUserId: number | null): PersonsRepo {
  return { getOwner: () => ({ max_user_id: ownerUserId }) } as unknown as PersonsRepo;
}

describe('isOwnerPresent', () => {
  it('returns true when the owner is in the member list', async () => {
    const bot = makeBot(async () => ({ members: [{ user_id: 42 }] }));
    await expect(isOwnerPresent(bot, makePersons(42), 100)).resolves.toBe(true);
  });

  it('returns false when the member list does not include the owner', async () => {
    const bot = makeBot(async () => ({ members: [{ user_id: 7 }] }));
    await expect(isOwnerPresent(bot, makePersons(42), 100)).resolves.toBe(false);
  });

  it('returns false when the members API fails', async () => {
    const bot = makeBot(async () => {
      throw new Error('chat.denied');
    });
    await expect(isOwnerPresent(bot, makePersons(42), 100)).resolves.toBe(false);
  });

  it('returns false when the owner profile has no max_user_id', async () => {
    const bot = makeBot(vi.fn());
    await expect(isOwnerPresent(bot, makePersons(null), 100)).resolves.toBe(false);
    expect(bot.api.getChatMembers).not.toHaveBeenCalled();
  });
});
