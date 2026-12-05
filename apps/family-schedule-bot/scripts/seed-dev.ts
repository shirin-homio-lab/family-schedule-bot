import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations } from '../src/storage/db.js';
import { PersonsRepo } from '../src/storage/repositories/persons.js';
import { todayInTz, weekdayOf } from '../src/core/time.js';
import { randomUUID } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');

const db = openDatabase(process.env.DATABASE_PATH ?? './data/family-schedule.db');
runMigrations(db, join(appRoot, 'migrations'));

const persons = new PersonsRepo(db);
let owner = persons.getOwner();
owner ??= persons.create({
  name: 'Папа',
  role_label: 'папа',
  max_user_id: Number(process.env.OWNER_MAX_USER_ID ?? 1),
  binding_status: 'active',
  is_owner: true,
});

const masha = persons.create({ name: 'Маша', role_label: 'дочь', binding_status: 'active' });

const today = todayInTz('Europe/Moscow');
const wd = weekdayOf(today);
const tomorrow = weekdayOf(today) === 6 ? 0 : wd + 1;

const insertEvent = db.prepare(
  `INSERT INTO events (id, person_id, title, type, kind, all_day, start_time, end_time)
   VALUES (?, ?, ?, ?, 'recurring', ?, ?, ?)`,
);
const insertRec = db.prepare(
  'INSERT INTO event_recurrences (id, event_id, weekday, week_parity) VALUES (?, ?, ?, ?)',
);

const swimming = randomUUID();
insertEvent.run(swimming, masha.id, 'Плавание', 'club', 0, '17:00', '18:30');
insertRec.run(randomUUID(), swimming, wd, 'any');
insertRec.run(randomUUID(), swimming, tomorrow, 'any');

const remote = randomUUID();
insertEvent.run(remote, owner.id, 'Удалёнка', 'remote_work', 1, null, null);
insertRec.run(randomUUID(), remote, tomorrow, 'any');

console.log(`Seeded: owner=${owner.name}, member=${masha.name}, events for weekday ${wd}/${tomorrow}`);
