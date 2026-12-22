import { randomUUID } from 'node:crypto';
import type { Db } from '../db.js';

export interface GroupButtons {
  today: boolean;
  tomorrow: boolean;
  week: boolean;
  member_picker: boolean;
}

export const DEFAULT_GROUP_BUTTONS: GroupButtons = {
  today: true,
  tomorrow: true,
  week: true,
  member_picker: true,
};

export function parseGroupButtons(raw: string): GroupButtons {
  try {
    const value = JSON.parse(raw) as Partial<GroupButtons>;
    return Object.fromEntries(
      Object.entries(DEFAULT_GROUP_BUTTONS).map(([key, fallback]) => [
        key,
        typeof value[key as keyof GroupButtons] === 'boolean'
          ? value[key as keyof GroupButtons]
          : fallback,
      ]),
    ) as GroupButtons;
  } catch {
    return { ...DEFAULT_GROUP_BUTTONS };
  }
}

export const DIGEST_EVENT_TYPES = ['club', 'training', 'remote_work', 'work', 'duty', 'other'] as const;
export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export function parseDigestWeekdays(raw: string): number[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((day) => Number.isInteger(day)) as number[] : ALL_WEEKDAYS;
  } catch {
    return ALL_WEEKDAYS;
  }
}

export function parseDigestEventTypes(raw: string): string[] {
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((type): type is string => typeof type === 'string') : [...DIGEST_EVENT_TYPES];
  } catch {
    return [...DIGEST_EVENT_TYPES];
  }
}

export interface Group {
  id: string;
  max_chat_id: number;
  timezone: string;
  digest_enabled: number;
  digest_time: string;
  digest_weekdays: string;
  digest_event_types: string;
  digest_on_empty: number;
  reminder_enabled: number;
  reminder_time: string;
  active: number;
  owner_present: number;
  buttons: string;
}

export class GroupsRepo {
  constructor(private db: Db) {}

  // Чистый upsert: активация — только через setOwnerPresent после проверки
  // состава группы (гейтинг владельца).
  upsertByChatId(maxChatId: number): Group {
    const existing = this.getByChatId(maxChatId);
    if (existing) return existing;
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

  setOwnerPresent(maxChatId: number, present: boolean): void {
    if (present) {
      this.db
        .prepare('UPDATE groups SET owner_present = 1, active = 1 WHERE max_chat_id = ?')
        .run(maxChatId);
    } else {
      this.db.prepare('UPDATE groups SET owner_present = 0 WHERE max_chat_id = ?').run(maxChatId);
    }
  }

  update(
    id: string,
    patch: Partial<
      Pick<
        Group,
        | 'timezone'
        | 'digest_enabled'
        | 'digest_time'
        | 'digest_weekdays'
        | 'digest_event_types'
        | 'digest_on_empty'
        | 'reminder_enabled'
        | 'reminder_time'
      >
    > & { buttons?: GroupButtons },
  ): Group {
    const current = this.db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as
      | Group
      | undefined;
    if (!current) throw new Error(`Group not found: ${id}`);
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE groups SET timezone = ?, digest_enabled = ?, digest_time = ?, digest_weekdays = ?,
         digest_event_types = ?, digest_on_empty = ?, reminder_enabled = ?, reminder_time = ?, buttons = ? WHERE id = ?`,
      )
      .run(
        next.timezone,
        next.digest_enabled,
        next.digest_time,
        next.digest_weekdays,
        next.digest_event_types,
        next.digest_on_empty,
        next.reminder_enabled,
        next.reminder_time,
        typeof next.buttons === 'string' ? next.buttons : JSON.stringify(next.buttons),
        id,
      );
    return this.db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as Group;
  }
}
