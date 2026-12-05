import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function registerHolidaysRoutes(app: FastifyInstance, db: Db): void {
  app.get('/api/holidays', async (req) => {
    const { year } = req.query as { year?: string };
    const rows = year
      ? db.prepare("SELECT date, name FROM holidays WHERE date LIKE ? ORDER BY date").all(`${year}-%`)
      : db.prepare('SELECT date, name FROM holidays ORDER BY date').all();
    return rows;
  });

  app.post('/api/holidays', async (req, reply) => {
    const body = req.body as { date?: string; name?: string };
    if (!body.date || !DATE.test(body.date)) {
      return reply.code(422).send({ error: 'validation', message: 'date must be YYYY-MM-DD' });
    }
    if (!body.name || body.name.length < 1 || body.name.length > 128) {
      return reply.code(422).send({ error: 'validation', message: 'name must be 1-128 characters' });
    }
    db.prepare('INSERT INTO holidays (date, name) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET name = excluded.name').run(
      body.date,
      body.name,
    );
    return reply.code(201).send({ date: body.date, name: body.name });
  });

  app.delete('/api/holidays/:date', async (req) => {
    const { date } = req.params as { date: string };
    db.prepare('DELETE FROM holidays WHERE date = ?').run(date);
    return { ok: true };
  });
}
