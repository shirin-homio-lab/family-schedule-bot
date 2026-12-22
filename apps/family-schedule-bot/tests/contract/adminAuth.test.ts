import { describe, expect, it, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { makeAdminGuard, issueSession, SESSION_COOKIE } from '../../src/admin-api/auth.js';
import type { AppConfig } from '../../src/config/index.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../migrations');
const TOKEN = 'test-bot-token';
const OWNER_ID = 111;

function makeInitData(userId: number, opts: { stale?: boolean; token?: string } = {}): string {
  const params = new URLSearchParams();
  const authDate = Math.floor(Date.now() / 1000) - (opts.stale ? 7200 : 0);
  params.set('auth_date', String(authDate));
  params.set('query_id', 'q1');
  params.set('user', JSON.stringify({ id: userId, first_name: 'Test' }));
  const launchParams = [...params]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const key = createHmac('sha256', 'WebAppData')
    .update(opts.token ?? TOKEN)
    .digest();
  params.set('hash', createHmac('sha256', key).update(launchParams).digest('hex'));
  return params.toString();
}

let app: FastifyInstance;
let db: Db;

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
  const cfg = { maxBotToken: TOKEN } as AppConfig;
  app = Fastify();
  const guard = makeAdminGuard(cfg, persons);
  app.register(async (api) => {
    api.addHook('preHandler', guard);
    api.get('/api/probe', async () => ({ ok: true }));
    api.get('/api/admin/session', async () => ({ ok: true, role: 'owner' }));
  });
  await app.ready();
});

describe('admin api auth (SC-005)', () => {
  it('allows the owner with valid initData', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID) },
    });
    expect(res.statusCode).toBe(200);
  });

  it('returns an owner session only to the owner', async () => {
    const owner = await app.inject({
      method: 'GET',
      url: '/api/admin/session',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID) },
    });
    expect(owner.statusCode).toBe(200);
    expect(owner.json()).toEqual({ ok: true, role: 'owner' });
    const stranger = await app.inject({
      method: 'GET',
      url: '/api/admin/session',
      headers: { 'x-max-initdata': makeInitData(222) },
    });
    expect(stranger.statusCode).toBe(404);
  });

  it('answers 404 for any unauthorized request without revealing the service', async () => {
    const stranger = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(222) },
    });
    expect(stranger.statusCode).toBe(404);
    expect(stranger.json()).toEqual({ error: 'not_found' });

    const tampered = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID, { token: 'wrong-token' }) },
    });
    expect(tampered.statusCode).toBe(404);

    const missing = await app.inject({ method: 'GET', url: '/api/probe' });
    expect(missing.statusCode).toBe(404);

    const stale = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID, { stale: true }) },
    });
    expect(stale.statusCode).toBe(404);
  });

  it('issues a session cookie to the owner and accepts it afterwards', async () => {
    const first = await app.inject({
      method: 'GET',
      url: '/api/admin/session',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID) },
    });
    expect(first.statusCode).toBe(200);
    const setCookie = first.headers['set-cookie'];
    expect(setCookie).toBeDefined();
    const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(';')[0];
    expect(cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);

    const followUp = await app.inject({ method: 'GET', url: '/api/probe', headers: { cookie } });
    expect(followUp.statusCode).toBe(200);
  });

  it('rejects a tampered or expired session cookie with 404', async () => {
    const cfg = { maxBotToken: TOKEN } as AppConfig;
    const expired = `${SESSION_COOKIE}=${issueSession(cfg, OWNER_ID, -10)}`;
    const res = await app.inject({ method: 'GET', url: '/api/probe', headers: { cookie: expired } });
    expect(res.statusCode).toBe(404);

    const forged = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { cookie: `${SESSION_COOKIE}=9999999999.deadbeef` },
    });
    expect(forged.statusCode).toBe(404);
  });
});
