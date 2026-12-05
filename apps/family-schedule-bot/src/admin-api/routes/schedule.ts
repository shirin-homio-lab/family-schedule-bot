import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import { getDaySchedule } from '../../core/schedule.js';
import { addDays } from '../../core/time.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function registerScheduleRoutes(app: FastifyInstance, db: Db): void {
  app.get('/api/schedule', async (req, reply) => {
    const { person_id, from, to } = req.query as { person_id?: string; from?: string; to?: string };
    if (!from || !to || !DATE.test(from) || !DATE.test(to)) {
      return reply.code(422).send({ error: 'validation', message: 'from and to (YYYY-MM-DD) are required' });
    }
    if (to < from || addDays(from, 31) < to) {
      return reply.code(422).send({ error: 'validation', message: 'range must be 0-31 days' });
    }
    const personIds = person_id ? [person_id] : undefined;
    const days: { date: string; items: unknown[] }[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      days.push({ date, items: getDaySchedule(db, date, personIds ? { personIds } : {}) });
    }
    return { days };
  });
}
