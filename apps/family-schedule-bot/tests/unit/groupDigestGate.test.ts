import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { Bot } from '@maxhub/max-bot-api';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { GroupsRepo } from '../../src/storage/repositories/groups.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import type { Sender } from '../../src/bot/sender.js';
import { createJobExecutor } from '../../src/scheduler/jobs.js';
import type { ScheduledJob } from '../../src/scheduler/index.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const OWNER_ID = 42;

let db: Db;
let groups: GroupsRepo;
let persons: PersonsRepo;
let sendText: ReturnType<typeof vi.fn>;
let getChatMembers: ReturnType<typeof vi.fn>;

function digestJob(groupId: string, date: string): ScheduledJob {
  return {
    id: 'job-1',
    type: 'digest',
    payload: JSON.stringify({ groupId, date }),
    run_at: new Date().toISOString(),
    available_at: null,
    dedupe_key: 'k',
    status: 'pending',
    attempts: 0,
  };
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  groups = new GroupsRepo(db);
  persons = new PersonsRepo(db);
  persons.create({
    name: 'Владелец',
    role_label: 'владелец',
    max_user_id: OWNER_ID,
    binding_status: 'active',
    is_owner: true,
  });
  sendText = vi.fn(async () => {});
  getChatMembers = vi.fn(async () => ({ members: [{ user_id: OWNER_ID }] }));
});

async function runDigest(groupId: string): Promise<void> {
  const bot = { api: { getChatMembers } } as unknown as Bot;
  const sender = { sendText } as unknown as Sender;
  const executor = createJobExecutor({ db, sender, bot, persons, groups });
  // 2026-12-23 — среда (weekday 3), входит в digest_weekdays по умолчанию
  await executor(digestJob(groupId, '2026-12-23'));
}

describe('digest owner gate', () => {
  it('sends the digest when the owner is still in the group', async () => {
    const group = groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);
    groups.update(group.id, { digest_on_empty: true });

    await runDigest(group.id);
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1 });
  });

  it('skips the digest and demotes the group when the owner is gone', async () => {
    const group = groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);
    getChatMembers.mockResolvedValue({ members: [{ user_id: 7 }] });

    await runDigest(group.id);
    expect(sendText).not.toHaveBeenCalled();
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 0 });
  });

  it('skips the digest when the members API fails', async () => {
    const group = groups.upsertByChatId(100);
    groups.setOwnerPresent(100, true);
    getChatMembers.mockRejectedValue(new Error('chat.denied'));

    await runDigest(group.id);
    expect(sendText).not.toHaveBeenCalled();
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 0 });
  });

  it('resumes a pending group when the owner is back', async () => {
    const group = groups.upsertByChatId(100);
    groups.update(group.id, { digest_on_empty: true });

    await runDigest(group.id);
    expect(sendText).toHaveBeenCalledTimes(1);
    expect(groups.getByChatId(100)).toMatchObject({ owner_present: 1 });
  });
});
