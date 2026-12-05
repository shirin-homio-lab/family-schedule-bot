import type { Db } from '../storage/db.js';
import type { Person } from '../storage/repositories/persons.js';

export function visiblePersonIdsForGroup(db: Db, groupId: string): string[] {
  const rows = db
    .prepare(
      `SELECT p.id FROM persons p
       LEFT JOIN group_visibility gv ON gv.person_id = p.id AND gv.group_id = ?
       WHERE p.active = 1 AND p.in_digest = 1 AND COALESCE(gv.visible, 1) = 1
       ORDER BY p.created_at`,
    )
    .all(groupId) as { id: string }[];
  return rows.map((r) => r.id);
}

export function visiblePersonsForGroup(db: Db, groupId: string): Person[] {
  return db
    .prepare(
      `SELECT p.* FROM persons p
       LEFT JOIN group_visibility gv ON gv.person_id = p.id AND gv.group_id = ?
       WHERE p.active = 1 AND COALESCE(gv.visible, 1) = 1
       ORDER BY p.created_at`,
    )
    .all(groupId) as Person[];
}
