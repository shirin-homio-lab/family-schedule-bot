import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import type { Sender } from '../../bot/sender.js';
import { recreateConfirmationRequests } from '../../core/confirmations.js';
import { formatDateRu } from '../../core/time.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

interface RuleBody {
  person_id?: string;
  rule_type?: string;
  weekday?: number | null;
  time_of_day?: string;
  days_before?: number | null;
  response_deadline_hours?: number | null;
  active?: boolean;
}

function validateRule(body: RuleBody, partial: boolean): string | null {
  if (!partial || body.rule_type !== undefined) {
    if (!['weekend_duty', 'holidays'].includes(body.rule_type ?? '')) {
      return 'rule_type must be weekend_duty or holidays';
    }
  }
  if (!partial || body.time_of_day !== undefined) {
    if (!body.time_of_day || !HHMM.test(body.time_of_day)) return 'time_of_day must be HH:MM';
  }
  const type = body.rule_type;
  if (type === 'weekend_duty' || (partial && body.weekday !== undefined)) {
    if (body.weekday !== null && body.weekday !== undefined) {
      if (!Number.isInteger(body.weekday) || body.weekday < 0 || body.weekday > 6) {
        return 'weekday must be 0-6';
      }
    } else if (!partial && type === 'weekend_duty') {
      return 'weekday is required for weekend_duty';
    }
  }
  if (!partial && type === 'holidays' && (!Number.isInteger(body.days_before) || body.days_before! < 1)) {
    return 'days_before (>=1) is required for holidays';
  }
  if (
    body.response_deadline_hours !== undefined &&
    body.response_deadline_hours !== null &&
    (!Number.isInteger(body.response_deadline_hours) || body.response_deadline_hours < 1)
  ) {
    return 'response_deadline_hours must be a positive integer or null';
  }
  return null;
}

export function registerConfirmationRulesRoutes(
  app: FastifyInstance,
  db: Db,
  sender: Sender,
): void {
  app.get('/api/confirmation-rules', async (req) => {
    const { person_id } = req.query as { person_id?: string };
    const rows = person_id
      ? db.prepare('SELECT * FROM confirmation_rules WHERE person_id = ?').all(person_id)
      : db.prepare('SELECT * FROM confirmation_rules').all();
    return rows;
  });

  app.post('/api/confirmation-rules', async (req, reply) => {
    const body = req.body as RuleBody;
    if (!body.person_id || !db.prepare('SELECT id FROM persons WHERE id = ? AND active = 1').get(body.person_id)) {
      return reply.code(422).send({ error: 'validation', message: 'person_id must exist' });
    }
    const error = validateRule(body, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });
    const id = randomUUID();
    db.prepare(
      `INSERT INTO confirmation_rules (id, person_id, rule_type, weekday, time_of_day, days_before, response_deadline_hours, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    ).run(
      id,
      body.person_id,
      body.rule_type,
      body.rule_type === 'weekend_duty' ? body.weekday : null,
      body.time_of_day,
      body.rule_type === 'holidays' ? body.days_before : null,
      body.response_deadline_hours ?? null,
    );
    return reply.code(201).send(db.prepare('SELECT * FROM confirmation_rules WHERE id = ?').get(id));
  });

  app.patch('/api/confirmation-rules/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const current = db.prepare('SELECT * FROM confirmation_rules WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!current) return reply.code(404).send({ error: 'not_found' });
    const body = req.body as RuleBody;
    const merged: RuleBody = {
      rule_type: (body.rule_type ?? current.rule_type) as string,
      weekday: body.weekday !== undefined ? body.weekday : (current.weekday as number | null),
      time_of_day: (body.time_of_day ?? current.time_of_day) as string,
      days_before:
        body.days_before !== undefined ? body.days_before : (current.days_before as number | null),
      response_deadline_hours:
        body.response_deadline_hours !== undefined
          ? body.response_deadline_hours
          : (current.response_deadline_hours as number | null),
    };
    const error = validateRule(merged, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });
    db.prepare(
      `UPDATE confirmation_rules SET rule_type = ?, weekday = ?, time_of_day = ?, days_before = ?,
       response_deadline_hours = ?, active = ? WHERE id = ?`,
    ).run(
      merged.rule_type,
      merged.rule_type === 'weekend_duty' ? merged.weekday : null,
      merged.time_of_day,
      merged.rule_type === 'holidays' ? merged.days_before : null,
      merged.response_deadline_hours,
      (body.active !== undefined ? body.active : current.active === 1) ? 1 : 0,
      id,
    );
    return db.prepare('SELECT * FROM confirmation_rules WHERE id = ?').get(id);
  });

  app.delete('/api/confirmation-rules/:id', async (req) => {
    const { id } = req.params as { id: string };
    db.prepare('DELETE FROM confirmation_rules WHERE id = ?').run(id);
    return { ok: true };
  });

  app.get('/api/pending-days', async (req) => {
    const { person_id } = req.query as { person_id?: string };
    const rows = person_id
      ? db
          .prepare('SELECT * FROM pending_days WHERE person_id = ? ORDER BY date DESC LIMIT 60')
          .all(person_id)
      : db.prepare('SELECT * FROM pending_days ORDER BY date DESC LIMIT 60').all();
    return rows;
  });

  app.post('/api/confirmations/re-request', async (req, reply) => {
    const body = req.body as { person_id?: string };
    if (!body.person_id) {
      return reply.code(422).send({ error: 'validation', message: 'person_id is required' });
    }
    const person = db
      .prepare('SELECT * FROM persons WHERE id = ? AND active = 1')
      .get(body.person_id) as { id: string; name: string; max_user_id: number | null } | undefined;
    if (!person?.max_user_id) {
      return reply.code(422).send({ error: 'validation', message: 'person is not bound to MAX' });
    }
    const createdRequests = recreateConfirmationRequests(db, person.id);
    if (createdRequests.length === 0) {
      return reply.code(422).send({ error: 'validation', message: 'no awaiting days' });
    }
    let sent = 0;
    for (const created of createdRequests) {
      const dates = created.pendingDayIds.map(({ date }) => date);
      const lines = dates.map((d) => `• ${formatDateRu(d)}`);
      const rows = created.pendingDayIds.map(({ id, date }) => [
        { text: `${formatDateRu(date)}: работаю`, payload: `conf:y:${id}` },
        { text: 'не работаю', payload: `conf:n:${id}` },
      ]);
      await sender.sendKeyboard(
        person.max_user_id,
        `**Уточнение расписания (повтор)**\n\nРаботаете ли вы в эти дни?\n${lines.join('\n')}`,
        rows,
      );
      sent += 1;
    }
    return { ok: true, requests_sent: sent };
  });
}
