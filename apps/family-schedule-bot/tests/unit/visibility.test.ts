import { describe, expect, it, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { visiblePersonsForGroup, visiblePersonIdsForGroup } from '../../src/core/visibility.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

let db: Db;
let persons: PersonsRepo;
let groups: GroupsRepo;
let groupId: string;
let mashaId: string;
let papaId: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  persons = new PersonsRepo(db);
  groups = new GroupsRepo(db);
  groupId = groups.upsertByChatId(100).id;
  mashaId = persons.create({ name: 'Маша', binding_status: 'active' }).id;
  papaId = persons.create({ name: 'Папа', binding_status: 'active' }).id;
});

describe('group visibility', () => {
  it('shows all active persons by default (no rules)', () => {
    expect(visiblePersonsForGroup(db, groupId).map((p) => p.name)).toEqual(['Маша', 'Папа']);
  });

  it('hides person with visible=0 from lists and digest ids', () => {
    db.prepare('INSERT INTO group_visibility (group_id, person_id, visible) VALUES (?, ?, 0)').run(
      groupId,
      papaId,
    );
    expect(visiblePersonsForGroup(db, groupId).map((p) => p.name)).toEqual(['Маша']);
    expect(visiblePersonIdsForGroup(db, groupId)).toEqual([mashaId]);
  });

  it('excludes inactive persons even with visible=1', () => {
    db.prepare('INSERT INTO group_visibility (group_id, person_id, visible) VALUES (?, ?, 1)').run(
      groupId,
      papaId,
    );
    persons.softDelete(papaId);
    expect(visiblePersonsForGroup(db, groupId).map((p) => p.name)).toEqual(['Маша']);
  });

  it('excludes persons with in_digest=0 from digest ids but keeps them in pickers', () => {
    db.prepare('UPDATE persons SET in_digest = 0 WHERE id = ?').run(papaId);
    expect(visiblePersonIdsForGroup(db, groupId)).toEqual([mashaId]);
    expect(visiblePersonsForGroup(db, groupId).map((p) => p.name)).toEqual(['Маша', 'Папа']);
  });
});
