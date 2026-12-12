import { randomUUID } from 'node:crypto';
import type { Db } from '../db.js';

export interface Person {
  id: string;
  name: string;
  role_label: string;
  timezone: string;
  max_user_id: number | null;
  binding_status: 'pending' | 'active';
  is_owner: number;
  in_digest: number;
  active: number;
  max_profile_name: string | null;
  invite_code: string | null;
  created_at: string;
  updated_at: string;
}

export interface PersonInput {
  name: string;
  role_label?: string;
  timezone?: string;
  max_user_id?: number | null;
  binding_status?: 'pending' | 'active';
  is_owner?: boolean;
  in_digest?: boolean;
  max_profile_name?: string | null;
  invite_code?: string | null;
}

export class PersonsRepo {
  constructor(private db: Db) {}

  create(input: PersonInput): Person {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO persons (id, name, role_label, timezone, max_user_id, binding_status, is_owner, in_digest, active, max_profile_name, invite_code, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.role_label ?? '',
        input.timezone ?? 'Europe/Moscow',
        input.max_user_id ?? null,
        input.binding_status ?? 'pending',
        input.is_owner ? 1 : 0,
        input.in_digest === false ? 0 : 1,
        input.max_profile_name ?? null,
        input.invite_code ?? null,
        now,
        now,
      );
    return this.get(id)!;
  }

  get(id: string): Person | undefined {
    return this.db.prepare('SELECT * FROM persons WHERE id = ?').get(id) as Person | undefined;
  }

  getByMaxUserId(maxUserId: number): Person | undefined {
    return this.db.prepare('SELECT * FROM persons WHERE max_user_id = ?').get(maxUserId) as
      | Person
      | undefined;
  }

  getOwner(): Person | undefined {
    return this.db.prepare('SELECT * FROM persons WHERE is_owner = 1').get() as Person | undefined;
  }

  list(includeInactive = false): Person[] {
    const sql = includeInactive
      ? 'SELECT * FROM persons ORDER BY created_at'
      : 'SELECT * FROM persons WHERE active = 1 ORDER BY created_at';
    return this.db.prepare(sql).all() as Person[];
  }

  listActiveBound(): Person[] {
    return this.db
      .prepare("SELECT * FROM persons WHERE active = 1 AND binding_status = 'active' ORDER BY created_at")
      .all() as Person[];
  }

  update(id: string, patch: Partial<PersonInput>): Person {
    const current = this.get(id);
    if (!current) throw new Error(`Person not found: ${id}`);
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE persons SET name = ?, role_label = ?, timezone = ?, max_user_id = ?,
         binding_status = ?, in_digest = ?, max_profile_name = ?, invite_code = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        next.name,
        next.role_label,
        next.timezone,
        next.max_user_id,
        next.binding_status,
        typeof next.in_digest === 'boolean' ? (next.in_digest ? 1 : 0) : next.in_digest,
        next.max_profile_name,
        next.invite_code,
        new Date().toISOString(),
        id,
      );
    return this.get(id)!;
  }

  softDelete(id: string): void {
    this.db
      .prepare('UPDATE persons SET active = 0, updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
    this.db.prepare('UPDATE events SET active = 0 WHERE person_id = ?').run(id);
  }
}
