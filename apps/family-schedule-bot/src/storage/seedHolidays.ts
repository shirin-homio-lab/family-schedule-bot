import { readFileSync } from 'node:fs';
import type { Db } from './db.js';

interface HolidaySeed {
  date: string;
  name: string;
}

export function seedHolidaysIfEmpty(db: Db, seedFile: string): number {
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM holidays').get() as { cnt: number };
  if (row.cnt > 0) return 0;
  const items = JSON.parse(readFileSync(seedFile, 'utf8')) as HolidaySeed[];
  const insert = db.prepare('INSERT OR IGNORE INTO holidays (date, name) VALUES (?, ?)');
  let count = 0;
  for (const item of items) {
    insert.run(item.date, item.name);
    count += 1;
  }
  return count;
}
