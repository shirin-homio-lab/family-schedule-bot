import { describe, expect, it, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase, runMigrations, type Db } from '../../src/storage/db.js';
import { PersonsRepo } from '../../src/storage/repositories/persons.js';
import { makeAdminGuard } from '../../src/admin-api/auth.js';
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
    expect(stranger.statusCode).toBe(403);
  });

  it('rejects a non-owner with 403 and no data', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(222) },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
  });

  it('rejects a tampered hash with 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID, { token: 'wrong-token' }) },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects missing initData with 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/probe' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects stale auth_date with 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/probe',
      headers: { 'x-max-initdata': makeInitData(OWNER_ID, { stale: true }) },
    });
    expect(res.statusCode).toBe(401);
  });
});
