import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import type { GroupsRepo, Group, GroupButtons } from '../../storage/repositories/groups.js';
import { parseGroupButtons } from '../../storage/repositories/groups.js';
import type { Scheduler } from '../../scheduler/index.js';
import { isValidTimezone } from '../../core/time.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

interface SettingsBody {
  timezone?: string;
  digest_enabled?: boolean;
  digest_time?: string;
  digest_on_empty?: boolean;
  reminder_enabled?: boolean;
  reminder_time?: string;
  buttons?: Partial<GroupButtons>;
}

function serialize(g: Group) {
  return {
    timezone: g.timezone,
    digest_enabled: g.digest_enabled === 1,
    digest_time: g.digest_time,
    digest_on_empty: g.digest_on_empty === 1,
    reminder_enabled: g.reminder_enabled === 1,
    reminder_time: g.reminder_time,
    buttons: parseGroupButtons(g.buttons),
  };
}

export function registerGroupSettingsRoutes(
  app: FastifyInstance,
  db: Db,
  groups: GroupsRepo,
  scheduler: Scheduler,
): void {
  app.get('/api/group-settings', async (_req, reply) => {
    const group = groups.getActive();
    if (!group) return reply.code(404).send({ error: 'no_active_group' });
    return serialize(group);
  });

  app.patch('/api/group-settings', async (req, reply) => {
    const group = groups.getActive();
    if (!group) return reply.code(404).send({ error: 'no_active_group' });
    const body = req.body as SettingsBody;
    if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
      return reply.code(422).send({ error: 'validation', message: 'invalid IANA timezone' });
    }
    if (
      body.buttons !== undefined &&
      (typeof body.buttons !== 'object' ||
        body.buttons === null ||
        Array.isArray(body.buttons) ||
        Object.entries(body.buttons).some(
          ([key, value]) => !(key in parseGroupButtons(group.buttons)) || typeof value !== 'boolean',
        ))
    ) {
      return reply.code(422).send({ error: 'validation', message: 'invalid buttons settings' });
    }
    for (const key of ['digest_time', 'reminder_time'] as const) {
      if (body[key] !== undefined && !HHMM.test(body[key]!)) {
        return reply.code(422).send({ error: 'validation', message: `${key} must be HH:MM` });
      }
    }

    const scheduleChanged =
      (body.timezone !== undefined && body.timezone !== group.timezone) ||
      (body.digest_enabled !== undefined && (body.digest_enabled ? 1 : 0) !== group.digest_enabled) ||
      (body.digest_time !== undefined && body.digest_time !== group.digest_time) ||
      (body.reminder_enabled !== undefined &&
        (body.reminder_enabled ? 1 : 0) !== group.reminder_enabled) ||
      (body.reminder_time !== undefined && body.reminder_time !== group.reminder_time);

    const updated = groups.update(group.id, {
      ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
      ...(body.digest_enabled !== undefined ? { digest_enabled: body.digest_enabled ? 1 : 0 } : {}),
      ...(body.digest_time !== undefined ? { digest_time: body.digest_time } : {}),
      ...(body.digest_on_empty !== undefined ? { digest_on_empty: body.digest_on_empty ? 1 : 0 } : {}),
      ...(body.reminder_enabled !== undefined
        ? { reminder_enabled: body.reminder_enabled ? 1 : 0 }
        : {}),
      ...(body.reminder_time !== undefined ? { reminder_time: body.reminder_time } : {}),
      ...(body.buttons !== undefined
        ? { buttons: { ...parseGroupButtons(group.buttons), ...body.buttons } }
        : {}),
    });

    if (scheduleChanged) {
      db.prepare(
        `DELETE FROM scheduled_jobs WHERE status = 'pending'
         AND type IN ('digest', 'evening_reminder') AND payload LIKE ?`,
      ).run(`%"groupId":"${group.id}"%`);
      scheduler.ensureJobs();
    }
    return serialize(updated);
  });
}
