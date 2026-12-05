import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import {
  visibleTargetsForViewer,
  hiddenEventIdsForViewer,
  replacePersonalVisibility,
} from '../../core/personalVisibility.js';

export function registerPersonalVisibilityRoutes(app: FastifyInstance, db: Db): void {
  app.get('/api/visibility/personal/:viewerId', async (req, reply) => {
    const { viewerId } = req.params as { viewerId: string };
    const viewer = db.prepare('SELECT id FROM persons WHERE id = ? AND active = 1').get(viewerId);
    if (!viewer) return reply.code(404).send({ error: 'not_found' });

    const allPersons = db
      .prepare('SELECT id, name FROM persons WHERE active = 1 ORDER BY created_at')
      .all() as { id: string; name: string }[];
    const visibleIds = new Set(visibleTargetsForViewer(db, viewerId).map((p) => p.id));
    const hidden = hiddenEventIdsForViewer(db, viewerId);
    const events = db
      .prepare(
        `SELECT e.id, e.title, p.name AS person_name FROM events e
         JOIN persons p ON p.id = e.person_id
         WHERE e.active = 1 AND p.active = 1 ORDER BY p.created_at, e.title`,
      )
      .all() as { id: string; title: string; person_name: string }[];

    return {
      targets: allPersons
        .filter((p) => p.id !== viewerId)
        .map((p) => ({ person_id: p.id, name: p.name, visible: visibleIds.has(p.id) })),
      hidden_events: [...hidden],
      all_events: events,
    };
  });

  app.put('/api/visibility/personal/:viewerId', async (req, reply) => {
    const { viewerId } = req.params as { viewerId: string };
    const viewer = db.prepare('SELECT id FROM persons WHERE id = ? AND active = 1').get(viewerId);
    if (!viewer) return reply.code(404).send({ error: 'not_found' });
    const body = req.body as {
      targets?: { person_id: string; visible: boolean }[];
      hidden_events?: string[];
    };
    if (!Array.isArray(body.targets) || !Array.isArray(body.hidden_events)) {
      return reply
        .code(422)
        .send({ error: 'validation', message: 'targets and hidden_events arrays are required' });
    }
    replacePersonalVisibility(db, viewerId, body.targets, body.hidden_events);
    return { ok: true };
  });
}
