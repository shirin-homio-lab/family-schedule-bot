import { randomUUID } from 'node:crypto';
import type { Db } from '../db.js';

export interface Group {
  id: string;
  max_chat_id: number;
  timezone: string;
  digest_enabled: number;
  digest_time: string;
  digest_on_empty: number;
  reminder_enabled: number;
  reminder_time: string;
  active: number;
}

export class GroupsRepo {
  constructor(private db: Db) {}

  upsertByChatId(maxChatId: number): Group {
    const existing = this.getByChatId(maxChatId);
    if (existing) {
      this.db.prepare('UPDATE groups SET active = 1 WHERE id = ?').run(existing.id);
      return this.getByChatId(maxChatId)!;
    }
    const id = randomUUID();
    this.db.prepare('INSERT INTO groups (id, max_chat_id) VALUES (?, ?)').run(id, maxChatId);
    return this.getByChatId(maxChatId)!;
  }

  getByChatId(maxChatId: number): Group | undefined {
    return this.db.prepare('SELECT * FROM groups WHERE max_chat_id = ?').get(maxChatId) as
      | Group
      | undefined;
  }

  getActive(): Group | undefined {
    return this.db
      .prepare('SELECT * FROM groups WHERE active = 1 ORDER BY rowid LIMIT 1')
      .get() as Group | undefined;
  }

  listActive(): Group[] {
    return this.db.prepare('SELECT * FROM groups WHERE active = 1').all() as Group[];
  }

  deactivate(maxChatId: number): void {
    this.db.prepare('UPDATE groups SET active = 0 WHERE max_chat_id = ?').run(maxChatId);
  }

  update(
    id: string,
    patch: Partial<
      Pick<
        Group,
        | 'timezone'
        | 'digest_enabled'
        | 'digest_time'
        | 'digest_on_empty'
        | 'reminder_enabled'
        | 'reminder_time'
      >
    >,
  ): Group {
    const current = this.db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as
      | Group
      | undefined;
    if (!current) throw new Error(`Group not found: ${id}`);
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE groups SET timezone = ?, digest_enabled = ?, digest_time = ?, digest_on_empty = ?,
         reminder_enabled = ?, reminder_time = ? WHERE id = ?`,
      )
      .run(
        next.timezone,
        next.digest_enabled,
        next.digest_time,
        next.digest_on_empty,
        next.reminder_enabled,
        next.reminder_time,
        id,
      );
    return this.db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as Group;
  }
}
