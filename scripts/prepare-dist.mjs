import { cpSync, rmSync, existsSync } from 'node:fs';

// Статический shell не содержит данных и отдаётся всем; защита — в Admin API.
const copies = [
  ['apps/family-schedule-bot/dist', 'dist'],
  ['apps/family-schedule-bot/migrations', 'migrations'],
  ['apps/family-schedule-bot/seeds', 'seeds'],
  ['apps/family-schedule-admin/dist', 'admin-dist'],
];

for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.error(`prepare-dist: missing ${from} — build step failed?`);
    process.exit(1);
  }
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
  console.log(`prepare-dist: ${from} -> ${to}`);
}
