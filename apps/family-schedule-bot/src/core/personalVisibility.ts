import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';

export function visibleTargetsForViewer(db: Db, viewerId: string): Person[] {
  return db
    .prepare(
      `SELECT p.* FROM persons p
       LEFT JOIN personal_visibility pv
         ON pv.target_person_id = p.id AND pv.viewer_person_id = ?
       WHERE p.active = 1 AND (p.id = ? OR COALESCE(pv.visible, 1) = 1)
       ORDER BY p.created_at`,
    )
    .all(viewerId, viewerId) as Person[];
}

export function hiddenEventIdsForViewer(db: Db, viewerId: string): Set<string> {
  const rows = db
    .prepare('SELECT event_id FROM hidden_events WHERE viewer_person_id = ?')
    .all(viewerId) as { event_id: string }[];
  return new Set(rows.map((r) => r.event_id));
}

export function replacePersonalVisibility(
  db: Db,
  viewerId: string,
  targets: { person_id: string; visible: boolean }[],
  hiddenEventIds: string[],
): void {
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM personal_visibility WHERE viewer_person_id = ?').run(viewerId);
    const upsert = db.prepare(
      'INSERT INTO personal_visibility (viewer_person_id, target_person_id, visible) VALUES (?, ?, ?)',
    );
    for (const t of targets) {
      upsert.run(viewerId, t.person_id, t.visible ? 1 : 0);
    }
    db.prepare('DELETE FROM hidden_events WHERE viewer_person_id = ?').run(viewerId);
    const hide = db.prepare(
      'INSERT OR IGNORE INTO hidden_events (viewer_person_id, event_id) VALUES (?, ?)',
    );
    for (const eventId of hiddenEventIds) {
      hide.run(viewerId, eventId);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
