import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
import type { FastifyInstance } from 'fastify';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Статический shell мини-приложения не содержит семейных данных и отдаётся
// всем: вебвью MAX не сохраняет cookie из fetch, поэтому гейтить документ
// нельзя. Реальная защита — в Admin API (initData владельца или сессионная
// cookie); постороннему приложение показывает пустой экран.
export function registerStatic(app: FastifyInstance, distDir: string): void {
  app.get('/*', async (req, reply) => {
    const url = req.url.split('?')[0];
    if (url.startsWith('/api/') || url === '/webhook' || url === '/healthz') {
      return reply.code(404).send({ error: 'not_found' });
    }
    const rel = normalize(url === '/' ? '/index.html' : url).replace(/^([/\\])+/, '');
    const file = join(distDir, rel);
    if (!file.startsWith(normalize(distDir))) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    if (existsSync(file)) {
      return reply
        .type(MIME[extname(file)] ?? 'application/octet-stream')
        .send(readFileSync(file));
    }
    const index = join(distDir, 'index.html');
    if (existsSync(index)) {
      return reply.type('text/html; charset=utf-8').send(readFileSync(index));
    }
    return reply
      .code(404)
      .send({ error: 'admin_not_built', message: 'Соберите админку: npm run build в apps/family-schedule-admin' });
  });
}
