import { cpSync, rmSync, existsSync } from 'node:fs';

// Двухслойная раздача: мини-приложение администратора живёт в admin-dist/app
// и отдаётся только по сессионной cookie владельца; корень и bootstrap.js
// сервер отдаёт из встроенной заглушки (src/admin-api/static.ts).
rmSync('admin-dist', { recursive: true, force: true });
const copies = [
  ['apps/family-schedule-bot/dist', 'dist'],
  ['apps/family-schedule-bot/migrations', 'migrations'],
  ['apps/family-schedule-bot/seeds', 'seeds'],
  ['apps/family-schedule-admin/dist', 'admin-dist/app'],
];

for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.error(`prepare-dist: missing ${from} — build step failed?`);
    process.exit(1);
  }
  cpSync(from, to, { recursive: true });
  console.log(`prepare-dist: ${from} -> ${to}`);
}
