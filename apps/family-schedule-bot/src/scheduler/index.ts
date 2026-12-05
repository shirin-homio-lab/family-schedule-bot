import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import type { Group } from '../storage/repositories/groups.js';
import { addDays, localToUtcIso, todayInTz } from '../core/time.js';
import { ensureConfirmationJobs } from '../core/confirmations.js';
import { logger } from '../config/logger.js';

export interface ScheduledJob {
  id: string;
  type: 'digest' | 'evening_reminder' | 'confirmation_request' | 'holiday_reminder';
  payload: string;
  run_at: string;
  dedupe_key: string;
  status: string;
  attempts: number;
}

export type JobExecutor = (job: ScheduledJob) => Promise<void>;

const TICK_MS = 30_000;
const MAX_ATTEMPTS = 5;
const STALE_MS = 24 * 3600 * 1000;

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private db: Db,
    private execute: JobExecutor,
  ) {}

  ensureJobsForDate(group: Group, localDate: string): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES (?, ?, ?, ?, ?)`,
    );
    if (group.digest_enabled) {
      insert.run(
        randomUUID(),
        'digest',
        JSON.stringify({ groupId: group.id, date: localDate }),
        localToUtcIso(localDate, group.digest_time, group.timezone),
        `digest:${group.id}:${localDate}`,
      );
    }
    if (group.reminder_enabled) {
      const tomorrow = addDays(localDate, 1);
      insert.run(
        randomUUID(),
        'evening_reminder',
        JSON.stringify({ groupId: group.id, date: tomorrow }),
        localToUtcIso(localDate, group.reminder_time, group.timezone),
        `reminder:${group.id}:${localDate}`,
      );
    }
  }

  ensureJobs(now: Date = new Date()): void {
    const groups = this.db.prepare('SELECT * FROM groups WHERE active = 1').all() as Group[];
    for (const group of groups) {
      this.ensureJobsForDate(group, todayInTz(group.timezone, now));
    }
    ensureConfirmationJobs(this.db, now);
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.ensureJobs(now);
      const staleBefore = new Date(now.getTime() - STALE_MS).toISOString();
      this.db
        .prepare("UPDATE scheduled_jobs SET status = 'failed' WHERE status = 'pending' AND run_at < ?")
        .run(staleBefore);

      const due = this.db
        .prepare("SELECT * FROM scheduled_jobs WHERE status = 'pending' AND run_at <= ? ORDER BY run_at")
        .all(now.toISOString()) as ScheduledJob[];

      for (const job of due) {
        try {
          await this.execute(job);
          this.db.prepare("UPDATE scheduled_jobs SET status = 'done' WHERE id = ?").run(job.id);
        } catch (err) {
          const attempts = job.attempts + 1;
          const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
          this.db
            .prepare('UPDATE scheduled_jobs SET attempts = ?, status = ? WHERE id = ?')
            .run(attempts, status, job.id);
          logger.error({ err: String(err), jobId: job.id, type: job.type, attempts }, 'job failed');
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
    logger.info('scheduler started');
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
