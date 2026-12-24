import { randomUUID } from 'node:crypto';
import type { Db } from '../db.js';

export const DIALOG_SESSION_TTL_MS = 15 * 60 * 1000;
export const DIALOG_HISTORY_DEPTH = 10;

export interface DialogSession {
  id: string;
  chat_id: number;
  person_id: string;
  kind: 'clarify' | 'draft';
  intent_json: string;
  status: 'active' | 'done' | 'expired';
  created_at: string;
  updated_at: string;
  expires_at: string;
}

export interface DialogMessage {
  role: 'user' | 'assistant';
  text: string;
}

export class DialogsRepo {
  constructor(private db: Db) {}

  startSession(
    chatId: number,
    personId: string,
    kind: DialogSession['kind'],
    intent: unknown,
    now: Date = new Date(),
    ttlMs: number = DIALOG_SESSION_TTL_MS,
  ): DialogSession {
    // Один активный диалог на пару (чат, участник): новый вытесняет старый.
    this.db
      .prepare(
        "UPDATE dialog_sessions SET status = 'expired' WHERE chat_id = ? AND person_id = ? AND status = 'active'",
      )
      .run(chatId, personId);
    const id = randomUUID();
    const iso = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    this.db
      .prepare(
        `INSERT INTO dialog_sessions (id, chat_id, person_id, kind, intent_json, status, created_at, updated_at, expires_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(id, chatId, personId, kind, JSON.stringify(intent ?? {}), iso, iso, expiresAt);
    return this.getById(id)!;
  }

  getById(id: string): DialogSession | undefined {
    return this.db.prepare('SELECT * FROM dialog_sessions WHERE id = ?').get(id) as
      | DialogSession
      | undefined;
  }

  getActive(chatId: number, personId: string, now: Date = new Date()): DialogSession | undefined {
    return this.db
      .prepare(
        `SELECT * FROM dialog_sessions
         WHERE chat_id = ? AND person_id = ? AND status = 'active' AND expires_at > ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(chatId, personId, now.toISOString()) as DialogSession | undefined;
  }

  // Активная, но протухшая сессия — для честного отказа «диалог завершён».
  getExpired(chatId: number, personId: string, now: Date = new Date()): DialogSession | undefined {
    return this.db
      .prepare(
        `SELECT * FROM dialog_sessions
         WHERE chat_id = ? AND person_id = ? AND status = 'active' AND expires_at <= ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(chatId, personId, now.toISOString()) as DialogSession | undefined;
  }

  updateIntent(
    id: string,
    intent: unknown,
    now: Date = new Date(),
    ttlMs: number = DIALOG_SESSION_TTL_MS,
  ): void {
    this.db
      .prepare(
        "UPDATE dialog_sessions SET intent_json = ?, updated_at = ?, expires_at = ? WHERE id = ? AND status = 'active'",
      )
      .run(
        JSON.stringify(intent ?? {}),
        now.toISOString(),
        new Date(now.getTime() + ttlMs).toISOString(),
        id,
      );
  }

  appendMessage(
    sessionId: string,
    role: DialogMessage['role'],
    text: string,
    now: Date = new Date(),
  ): void {
    this.db
      .prepare(
        'INSERT INTO dialog_messages (id, session_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(randomUUID(), sessionId, role, text, now.toISOString());
    this.db
      .prepare(
        `DELETE FROM dialog_messages WHERE session_id = ? AND id NOT IN (
           SELECT id FROM dialog_messages WHERE session_id = ? ORDER BY created_at DESC LIMIT ?
         )`,
      )
      .run(sessionId, sessionId, DIALOG_HISTORY_DEPTH);
  }

  listMessages(sessionId: string): DialogMessage[] {
    return this.db
      .prepare(
        'SELECT role, text FROM dialog_messages WHERE session_id = ? ORDER BY created_at',
      )
      .all(sessionId) as DialogMessage[];
  }

  close(id: string, status: 'done' | 'expired', now: Date = new Date()): void {
    this.db
      .prepare('UPDATE dialog_sessions SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now.toISOString(), id);
  }

  deleteExpired(now: Date = new Date()): number {
    const res = this.db
      .prepare("DELETE FROM dialog_sessions WHERE status = 'active' AND expires_at <= ?")
      .run(now.toISOString()) as { changes?: number };
    return res?.changes ?? 0;
  }
}
