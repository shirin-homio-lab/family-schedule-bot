import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { createInvite, findUsableInvite, useInvite, revokeInvite, listInvites } from '../../src/core/invites.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let ownerId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  ownerId = persons.create({ name: 'Владелец', binding_status: 'active', is_owner: true }).id;
});

describe('invites and binding (FR-026, FR-029)', () => {
  it('creates an invite with a deeplink-safe code and TTL', () => {
    const invite = createInvite(db, ownerId, 72);
    expect(invite.code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(invite.status).toBe('active');
    expect(new Date(invite.expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('accepts a usable invite and marks it used atomically', () => {
    const invite = createInvite(db, ownerId);
    const found = findUsableInvite(db, invite.code);
    expect(found).not.toBeNull();
    expect(useInvite(db, found!.id, 555)).toBe(true);
    expect(useInvite(db, found!.id, 556)).toBe(false);
    expect(findUsableInvite(db, invite.code)).toBeNull();
  });

  it('rejects expired invites', () => {
    const invite = createInvite(db, ownerId, -1);
    expect(findUsableInvite(db, invite.code)).toBeNull();
    const row = db.prepare('SELECT status FROM invites WHERE id = ?').get(invite.id) as {
      status: string;
    };
    expect(row.status).toBe('expired');
  });

  it('rejects revoked invites', () => {
    const invite = createInvite(db, ownerId);
    revokeInvite(db, invite.id);
    expect(findUsableInvite(db, invite.code)).toBeNull();
  });

  it('lists invites with computed statuses', () => {
    createInvite(db, ownerId);
    createInvite(db, ownerId, -1);
    const statuses = listInvites(db).map((i) => i.status);
    expect(statuses).toContain('active');
    expect(statuses).toContain('expired');
  });

  it('binding flow: pending person → approve → active', () => {
    const invite = createInvite(db, ownerId);
    const found = findUsableInvite(db, invite.code)!;
    useInvite(db, found.id, 777);
    const applicant = persons.create({
      name: 'Брат',
      max_user_id: 777,
      binding_status: 'pending',
    });
    expect(persons.get(applicant.id)!.binding_status).toBe('pending');
    persons.update(applicant.id, { binding_status: 'active', name: 'Брат Андрей' });
    const approved = persons.get(applicant.id)!;
    expect(approved.binding_status).toBe('active');
    expect(approved.name).toBe('Брат Андрей');
    expect(persons.getByMaxUserId(777)!.id).toBe(applicant.id);
  });
});
