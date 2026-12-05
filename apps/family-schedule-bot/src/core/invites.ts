import { randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';

export interface Invite {
  id: string;
  code: string;
  created_by: string;
  expires_at: string;
  status: 'active' | 'used' | 'revoked' | 'expired';
  used_by_max_user_id: number | null;
}

const DEFAULT_TTL_HOURS = 72;

export function createInvite(db: Db, createdBy: string, ttlHours = DEFAULT_TTL_HOURS): Invite {
  const id = randomUUID();
  const code = randomBytes(6).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlHours * 3600_000).toISOString();
  db.prepare(
    "INSERT INTO invites (id, code, created_by, expires_at, status) VALUES (?, ?, ?, ?, 'active')",
  ).run(id, code, createdBy, expiresAt);
  return db.prepare('SELECT * FROM invites WHERE id = ?').get(id) as Invite;
}

export function findUsableInvite(db: Db, code: string): Invite | null {
  const invite = db.prepare('SELECT * FROM invites WHERE code = ?').get(code) as Invite | undefined;
  if (!invite) return null;
  if (invite.status !== 'active') return null;
  if (invite.expires_at <= new Date().toISOString()) {
    db.prepare("UPDATE invites SET status = 'expired' WHERE id = ?").run(invite.id);
    return null;
  }
  return invite;
}

export function useInvite(db: Db, inviteId: string, maxUserId: number): boolean {
  const res = db
    .prepare(
      "UPDATE invites SET status = 'used', used_by_max_user_id = ? WHERE id = ? AND status = 'active'",
    )
    .run(maxUserId, inviteId) as { changes?: number };
  return (res?.changes ?? 0) === 1;
}

export function revokeInvite(db: Db, inviteId: string): void {
  db.prepare("UPDATE invites SET status = 'revoked' WHERE id = ? AND status = 'active'").run(
    inviteId,
  );
}

export function listInvites(db: Db): Invite[] {
  const now = new Date().toISOString();
  db.prepare("UPDATE invites SET status = 'expired' WHERE status = 'active' AND expires_at <= ?").run(
    now,
  );
  return db.prepare('SELECT * FROM invites ORDER BY expires_at DESC').all() as Invite[];
}
