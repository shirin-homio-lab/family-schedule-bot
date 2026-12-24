import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { parseDigestWeekdays, type Group } from '../storage/repositories/groups.js';
import { addDays, localToUtcIso, todayInTz, weekdayOf } from '../core/time.js';
import { ensureConfirmationJobs } from '../core/confirmations.js';
import { logger } from '../config/logger.js';

export interface ScheduledJob {
  id: string;
  type: 'digest' | 'evening_reminder' | 'confirmation_request' | 'holiday_reminder' | 'owner_notice';
  payload: string;
  run_at: string;
  available_at: string | null;
  dedupe_key: string;
  status: string;
  attempts: number;
}

export type JobExecutor = (job: ScheduledJob) => Promise<void>;

const TICK_MS = 30_000;
const MAX_ATTEMPTS = 5;
const MAX_BACKOFF_MS = 30 * 60 * 1000;

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private db: Db,
    private execute: JobExecutor,
    private cleanup?: (now: Date) => void,
  ) {}

  ensureJobsForDate(group: Group, localDate: string): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO scheduled_jobs (id, type, payload, run_at, dedupe_key)
       VALUES (?, ?, ?, ?, ?)`,
    );
    if (group.digest_enabled && parseDigestWeekdays(group.digest_weekdays).includes(weekdayOf(localDate))) {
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

  private isFromAnotherLocalDay(job: ScheduledJob, now: Date): boolean {
    const payload = JSON.parse(job.payload) as { groupId?: string; personId?: string };
    let timezone: string | undefined;
    if (payload.groupId) {
      timezone = (
        this.db.prepare('SELECT timezone FROM groups WHERE id = ?').get(payload.groupId) as
          | { timezone: string }
          | undefined
      )?.timezone;
    } else if (payload.personId) {
      timezone = (
        this.db.prepare('SELECT timezone FROM persons WHERE id = ?').get(payload.personId) as
          | { timezone: string }
          | undefined
      )?.timezone;
    } else if (job.type === 'holiday_reminder') {
      timezone = (
        this.db.prepare('SELECT timezone FROM persons WHERE is_owner = 1').get() as
          | { timezone: string }
          | undefined
      )?.timezone;
    }
    return timezone
      ? todayInTz(timezone, new Date(job.run_at)) !== todayInTz(timezone, now)
      : false;
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      this.ensureJobs(now);
      this.cleanup?.(now);
      this.db
        .prepare("UPDATE confirmation_requests SET status = 'expired' WHERE status = 'sent' AND deadline <= ?")
        .run(now.toISOString());
      const due = this.db
        .prepare(
          `SELECT * FROM scheduled_jobs
           WHERE status = 'pending' AND run_at <= ?
             AND (available_at IS NULL OR available_at <= ?)
           ORDER BY run_at`,
        )
        .all(now.toISOString(), now.toISOString()) as ScheduledJob[];

      for (const job of due) {
        if (this.isFromAnotherLocalDay(job, now)) {
          this.db.prepare("UPDATE scheduled_jobs SET status = 'failed' WHERE id = ?").run(job.id);
          continue;
        }
        try {
          await this.execute(job);
          this.db
            .prepare("UPDATE scheduled_jobs SET status = 'done', available_at = NULL WHERE id = ?")
            .run(job.id);
        } catch (err) {
          const attempts = job.attempts + 1;
          const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
          const backoffMs = Math.min(30_000 * 2 ** (attempts - 1), MAX_BACKOFF_MS);
          const availableAt =
            status === 'pending' ? new Date(now.getTime() + backoffMs).toISOString() : null;
          this.db
            .prepare('UPDATE scheduled_jobs SET attempts = ?, status = ?, available_at = ? WHERE id = ?')
            .run(attempts, status, availableAt, job.id);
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
