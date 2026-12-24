import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations } from '../../src/storage/db.js';
import { DialogsRepo, DIALOG_HISTORY_DEPTH } from '../../src/storage/repositories/dialogs.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

function freshDb() {
  const db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  return db;
}

describe('dialogs repo', () => {
  it('starts a session and reads it back as active', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const now = new Date('2026-12-23T12:00:00Z');

    const session = dialogs.startSession(100, 'person-1', 'draft', { kind: 'edit' }, now);

    expect(session.status).toBe('active');
    expect(dialogs.getActive(100, 'person-1', now)?.id).toBe(session.id);
    expect(dialogs.getActive(100, 'person-2', now)).toBeUndefined();
  });

  it('expires sessions by TTL and reports them as expired, not active', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const start = new Date('2026-12-23T12:00:00Z');
    const session = dialogs.startSession(100, 'person-1', 'draft', {}, start);

    const later = new Date(start.getTime() + 16 * 60 * 1000);
    expect(dialogs.getActive(100, 'person-1', later)).toBeUndefined();
    expect(dialogs.getExpired(100, 'person-1', later)?.id).toBe(session.id);
  });

  it('replaces the previous active session for the same chat and person', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const now = new Date('2026-12-23T12:00:00Z');

    const first = dialogs.startSession(100, 'person-1', 'clarify', { n: 1 }, now);
    const second = dialogs.startSession(100, 'person-1', 'draft', { n: 2 }, now);

    expect(dialogs.getActive(100, 'person-1', now)?.id).toBe(second.id);
    expect(dialogs.getById(first.id)?.status).toBe('expired');
  });

  it('updates intent and extends expiry', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const start = new Date('2026-12-23T12:00:00Z');
    const session = dialogs.startSession(100, 'person-1', 'draft', { step: 1 }, start);

    const touched = new Date(start.getTime() + 10 * 60 * 1000);
    dialogs.updateIntent(session.id, { step: 2 }, touched);
    dialogs.appendMessage(session.id, 'user', 'выбор кнопки', touched);

    const updated = dialogs.getById(session.id)!;
    expect(JSON.parse(updated.intent_json)).toEqual({ step: 2 });
    expect(updated.expires_at > session.expires_at).toBe(true);
    expect(dialogs.listMessages(session.id)).toEqual([{ role: 'user', text: 'выбор кнопки' }]);
  });

  it('trims message history to the depth limit', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const now = new Date('2026-12-23T12:00:00Z');
    const session = dialogs.startSession(100, 'person-1', 'clarify', {}, now);

    for (let i = 0; i < DIALOG_HISTORY_DEPTH + 5; i += 1) {
      dialogs.appendMessage(session.id, i % 2 === 0 ? 'user' : 'assistant', `m${i}`, now);
    }

    const messages = dialogs.listMessages(session.id);
    expect(messages).toHaveLength(DIALOG_HISTORY_DEPTH);
    expect(messages[0].text).toBe('m5');
  });

  it('closes sessions and deletes expired ones with their messages', () => {
    const db = freshDb();
    const dialogs = new DialogsRepo(db);
    const start = new Date('2026-12-23T12:00:00Z');
    const session = dialogs.startSession(100, 'person-1', 'draft', {}, start);
    dialogs.appendMessage(session.id, 'user', 'привет', start);

    dialogs.close(session.id, 'done', start);
    expect(dialogs.getActive(100, 'person-1', start)).toBeUndefined();

    const stale = dialogs.startSession(100, 'person-1', 'draft', {}, start);
    dialogs.appendMessage(stale.id, 'user', 'старое', start);
    const later = new Date(start.getTime() + 16 * 60 * 1000);
    expect(dialogs.deleteExpired(later)).toBe(1);
    expect(dialogs.getById(stale.id)).toBeUndefined();
    expect(
      db.prepare('SELECT COUNT(*) AS c FROM dialog_messages WHERE session_id = ?').get(stale.id),
    ).toEqual({ c: 0 });
  });
});
