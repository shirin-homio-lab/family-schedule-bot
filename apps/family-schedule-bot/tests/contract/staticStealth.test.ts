import { beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { registerStatic } from '../../src/admin-api/static.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

let app: FastifyInstance;
let distDir: string;

beforeEach(async () => {
  distDir = mkdtempSync(join(tmpdir(), 'admin-dist-'));
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<html>admin app shell</html>');
  writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log(1)');

  app = Fastify();
  registerStatic(app, distDir);
  await app.ready();
});

describe('admin static serving', () => {
  it('serves the app shell to anyone (shell contains no family data)', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('admin app shell');

    const asset = await app.inject({ method: 'GET', url: '/assets/app.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toContain('text/javascript');
  });

  it('falls back to the shell for unknown non-API paths', async () => {
    const res = await app.inject({ method: 'GET', url: '/some/deep/path' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('admin app shell');
  });

  it('returns 404 for API, webhook and healthz paths', async () => {
    for (const url of ['/api/admin/session', '/api/anything', '/webhook', '/healthz']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('never serves files outside the dist directory', async () => {
    const outside = join(tmpdir(), 'secret-outside.txt');
    writeFileSync(outside, 'TOP-SECRET-CONTENT');
    // Fastify нормализует ../ в пути; кодированные слеши — единственный
    // способ попытки обойти маршрутизацию. В любом случае секрет не должен
    // попасть в ответ.
    for (const url of ['/..%2f..%2f..%2fsecret-outside.txt', '/%2e%2e/secret-outside.txt', '/..\\..\\secret-outside.txt']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body).not.toContain('TOP-SECRET-CONTENT');
    }
  });

  it('reports when the admin app is not built', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'admin-dist-empty-'));
    const bare = Fastify();
    registerStatic(bare, empty);
    await bare.ready();
    const res = await bare.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe('admin_not_built');
  });
});
