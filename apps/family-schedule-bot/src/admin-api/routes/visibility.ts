import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import type { GroupsRepo } from '../../storage/repositories/groups.js';

export function registerVisibilityRoutes(
  app: FastifyInstance,
  db: Db,
  groups: GroupsRepo,
): void {
  app.get('/api/visibility/group', async (_req, reply) => {
    const group = groups.getActive();
    if (!group) return reply.code(404).send({ error: 'no_active_group' });
    const rows = db
      .prepare(
        `SELECT p.id AS person_id, p.name, COALESCE(gv.visible, 1) AS visible
         FROM persons p
         LEFT JOIN group_visibility gv ON gv.person_id = p.id AND gv.group_id = ?
         WHERE p.active = 1 ORDER BY p.created_at`,
      )
      .all(group.id) as { person_id: string; name: string; visible: number }[];
    return rows.map((r) => ({ person_id: r.person_id, name: r.name, visible: r.visible === 1 }));
  });

  app.put('/api/visibility/group', async (req, reply) => {
    const group = groups.getActive();
    if (!group) return reply.code(404).send({ error: 'no_active_group' });
    const body = req.body as { person_id: string; visible: boolean }[];
    if (!Array.isArray(body)) {
      return reply.code(422).send({ error: 'validation', message: 'body must be an array' });
    }
    const upsert = db.prepare(
      `INSERT INTO group_visibility (group_id, person_id, visible) VALUES (?, ?, ?)
       ON CONFLICT(group_id, person_id) DO UPDATE SET visible = excluded.visible`,
    );
    db.exec('BEGIN');
    try {
      for (const item of body) {
        upsert.run(group.id, item.person_id, item.visible ? 1 : 0);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { ok: true };
  });
}
