import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';
import type { Sender } from '../bot/sender.js';
import type { AppliedChange } from './apply.js';
import { logger } from '../config/logger.js';

export function buildOwnerNotice(change: AppliedChange, initiatorName: string): string {
  return `⚡ **${initiatorName}** ${change.summary}`;
}

// Сбой доставки не откатывает изменение: уведомление уходит в отложенные
// задачи с повторами (спека family-access: правка переживает сбой уведомления).
export async function reportChangeToOwner(
  db: Db,
  sender: Sender,
  change: AppliedChange,
  initiator: Person,
  now: Date = new Date(),
): Promise<void> {
  if (initiator.is_owner === 1) return;
  const owner = db.prepare('SELECT * FROM persons WHERE is_owner = 1').get() as
    | Person
    | undefined;
  if (!owner || owner.active !== 1 || !owner.max_user_id) {
    logger.info({ initiatorId: initiator.id }, 'owner notice skipped: owner unavailable');
    return;
  }
  const text = buildOwnerNotice(change, initiator.name);
  try {
    await sender.sendText(owner.max_user_id, text);
  } catch (err) {
    logger.error({ err: String(err) }, 'owner notice failed, scheduling retry');
    db.prepare(
      `INSERT INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES (?, 'owner_notice', ?, ?, ?)`,
    ).run(
      randomUUID(),
      JSON.stringify({ chatId: owner.max_user_id, text }),
      new Date(now.getTime() + 30_000).toISOString(),
      `owner-notice:${randomUUID()}`,
    );
  }
}
