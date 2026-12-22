import { beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { registerStatic } from '../../src/admin-api/static.js';
import { issueSession } from '../../src/admin-api/auth.js';
import type { AppConfig } from '../../src/config/index.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const TOKEN = 'test-bot-token';
const OWNER_ID = 111;

let app: FastifyInstance;
let db: Db;
let distDir: string;
let ownerCookie: string;

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db, migrationsDir);
  const persons = new PersonsRepo(db);
  persons.create({
    name: 'Владелец',
    max_user_id: OWNER_ID,
    binding_status: 'active',
    is_owner: true,
  });

  distDir = mkdtempSync(join(tmpdir(), 'admin-dist-'));
  mkdirSync(join(distDir, 'app', 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'app', 'index.html'), '<html>admin app</html>');
  writeFileSync(join(distDir, 'app', 'assets', 'app.js'), 'console.log(1)');

  const cfg = { maxBotToken: TOKEN } as AppConfig;
  ownerCookie = `${issueSession(cfg, OWNER_ID)}`;

  app = Fastify();
  registerStatic(app, { distDir, cfg, persons });
  await app.ready();
});

describe('admin static stealth', () => {
  it('serves an empty stub at the root to anyone', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('Семейное расписание');
    expect(res.body).not.toContain('admin app');
    expect(res.body).toContain('/bootstrap.js');
  });

  it('serves the bootstrap script to anyone', async () => {
    const res = await app.inject({ method: 'GET', url: '/bootstrap.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/javascript');
    expect(res.body).toContain('/api/admin/session');
  });

  it('returns 404 for the app and assets without a session', async () => {
    const root = await app.inject({ method: 'GET', url: '/app' });
    expect(root.statusCode).toBe(404);
    const asset = await app.inject({ method: 'GET', url: '/app/assets/app.js' });
    expect(asset.statusCode).toBe(404);
  });

  it('rejects a forged session cookie', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/app',
      headers: { cookie: `fsb_sess=9999999999.deadbeef` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('serves the app and assets to the owner with a session cookie', async () => {
    const root = await app.inject({
      method: 'GET',
      url: '/app',
      headers: { cookie: `fsb_sess=${ownerCookie}` },
    });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('admin app');

    const asset = await app.inject({
      method: 'GET',
      url: '/app/assets/app.js',
      headers: { cookie: `fsb_sess=${ownerCookie}` },
    });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toContain('text/javascript');
  });

  it('does not leak files outside the app directory', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/app/../secret.txt',
      headers: { cookie: `fsb_sess=${ownerCookie}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('returns 404 for any other path', async () => {
    for (const url of ['/favicon.ico', '/assets/app.js', '/index.html', '/login']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
    }
  });
});
