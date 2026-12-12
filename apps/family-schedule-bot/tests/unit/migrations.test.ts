import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { openDatabase, runMigrations } from '../../src/storage/db.js';
import { GroupsRepo, parseGroupButtons } from '../../src/storage/repositories/groups.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');

describe('006_spec_compliance migration', () => {
  it('upgrades a database created by migrations 001-005', () => {
    const db = openDatabase(':memory:');
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const file of [
      '001_persons_groups.sql',
      '002_events.sql',
      '003_holidays.sql',
      '004_visibility.sql',
      '005_confirmations_invites_jobs.sql',
    ]) {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString(),
      );
    }

    expect(runMigrations(db, migrationsDir)).toEqual(['006_spec_compliance.sql']);
    expect(
      db.prepare("SELECT 1 FROM pragma_table_info('scheduled_jobs') WHERE name = 'available_at'").get(),
    ).toBeDefined();
    expect(
      db
        .prepare("SELECT 1 FROM pragma_table_info('confirmation_rules') WHERE name = 'response_deadline_hours'")
        .get(),
    ).toBeDefined();
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'binding_sessions'").get()).toBeDefined();

    const groups = new GroupsRepo(db);
    const group = groups.upsertByChatId(100);
    expect(parseGroupButtons(group.buttons)).toEqual({
      today: true,
      tomorrow: true,
      week: true,
      member_picker: true,
    });
  });
});
