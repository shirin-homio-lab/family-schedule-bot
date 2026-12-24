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

    expect(runMigrations(db, migrationsDir)).toEqual([
      '006_spec_compliance.sql',
      '007_recurrence_times.sql',
      '008_digest_filters.sql',
      '009_groups_owner_gate.sql',
      '010_dialog_sessions.sql',
      '011_owner_notice_job.sql',
    ]);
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

  it('copies event times into recurrences in migration 007', () => {
    const db = openDatabase(':memory:');
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const file of [
      '001_persons_groups.sql',
      '002_events.sql',
      '003_holidays.sql',
      '004_visibility.sql',
      '005_confirmations_invites_jobs.sql',
      '006_spec_compliance.sql',
    ]) {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString(),
      );
    }
    db.prepare(
      "INSERT INTO persons (id, name, created_at, updated_at) VALUES ('person-1', 'Маша', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')",
    ).run();
    db.prepare(
      "INSERT INTO events (id, person_id, title, type, kind, start_time, end_time) VALUES ('event-1', 'person-1', 'Тренировка', 'training', 'recurring', '18:00', '19:00')",
    ).run();
    db.prepare(
      "INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES ('recurrence-1', 'event-1', 0, 'any')",
    ).run();

    expect(runMigrations(db, migrationsDir)).toEqual([
      '007_recurrence_times.sql',
      '008_digest_filters.sql',
      '009_groups_owner_gate.sql',
      '010_dialog_sessions.sql',
      '011_owner_notice_job.sql',
    ]);
    expect(
      db.prepare('SELECT start_time, end_time FROM event_recurrences WHERE id = ?').get('recurrence-1'),
    ).toEqual({ start_time: '18:00', end_time: '19:00' });
  });
});

describe('009_groups_owner_gate migration', () => {
  function baseThrough008() {
    const db = openDatabase(':memory:');
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
    for (const file of [
      '001_persons_groups.sql',
      '002_events.sql',
      '003_holidays.sql',
      '004_visibility.sql',
      '005_confirmations_invites_jobs.sql',
      '006_spec_compliance.sql',
      '007_recurrence_times.sql',
      '008_digest_filters.sql',
    ]) {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
        file,
        new Date().toISOString(),
      );
    }
    return db;
  }

  it('keeps existing groups delivering while new groups start pending', () => {
    const db = baseThrough008();
    db.prepare("INSERT INTO groups (id, max_chat_id) VALUES ('g-existing', 100)").run();

    expect(runMigrations(db, migrationsDir)).toEqual([
      '009_groups_owner_gate.sql',
      '010_dialog_sessions.sql',
      '011_owner_notice_job.sql',
    ]);

    const existing = db.prepare('SELECT active, owner_present FROM groups WHERE id = ?').get('g-existing');
    expect(existing).toEqual({ active: 1, owner_present: 1 });

    const repo = new GroupsRepo(db);
    const created = repo.upsertByChatId(200);
    expect(created.owner_present).toBe(0);

    repo.setOwnerPresent(200, true);
    expect(db.prepare('SELECT owner_present, active FROM groups WHERE max_chat_id = 200').get()).toEqual({
      owner_present: 1,
      active: 1,
    });

    repo.setOwnerPresent(200, false);
    expect(db.prepare('SELECT owner_present, active FROM groups WHERE max_chat_id = 200').get()).toEqual({
      owner_present: 0,
      active: 1,
    });
  });
});
