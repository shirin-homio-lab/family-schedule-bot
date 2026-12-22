import { existsSync, readFileSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/index.js';
import type { PersonsRepo } from '../storage/repositories/persons.js';
import { verifySession, SESSION_COOKIE } from './auth.js';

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

// Пустая страница без признаков сервиса: посторонний видит белый экран.
const STUB_HTML = `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body>
<script src="https://st.max.ru/js/max-web-app.js"></script>
<script src="/bootstrap.js"></script>
</body>
</html>
`;

const BOOTSTRAP_JS = `(function () {
  var initData = window.WebApp && window.WebApp.initData ? window.WebApp.initData : '';
  if (!initData) return;
  fetch('/api/admin/session', { headers: { 'X-Max-InitData': initData } })
    .then(function (res) { if (res.ok) window.location.replace('/app'); })
    .catch(function () {});
})();
`;

function hasSession(req: { headers: Record<string, unknown> }, cfg: AppConfig, persons: PersonsRepo): boolean {
  const owner = persons.getOwner();
  if (!owner?.max_user_id) return false;
  const raw = req.headers.cookie;
  if (typeof raw !== 'string') return false;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    const value = decodeURIComponent(part.slice(eq + 1).trim());
    return verifySession(cfg, value, owner.max_user_id);
  }
  return false;
}

function serveFile(
  reply: { type: (c: string) => { send: (b: string | Buffer) => unknown } },
  file: string,
): unknown {
  return reply.type(MIME[extname(file)] ?? 'application/octet-stream').send(readFileSync(file));
}

interface StaticDeps {
  distDir: string;
  cfg: AppConfig;
  persons: PersonsRepo;
}

// Двухслойная раздача: корень — пустая заглушка для всех, мини-приложение
// администратора — только по сессионной cookie владельца, иначе 404.
export function registerStatic(app: FastifyInstance, deps: StaticDeps): void {
  const { distDir, cfg, persons } = deps;
  const appDir = join(distDir, 'app');

  app.get('/', async (_req, reply) => {
    return reply.type('text/html; charset=utf-8').send(STUB_HTML);
  });

  app.get('/bootstrap.js', async (_req, reply) => {
    return reply.type('text/javascript; charset=utf-8').send(BOOTSTRAP_JS);
  });

  app.get('/app', async (req, reply) => {
    if (!hasSession(req, cfg, persons)) {
      return reply.code(404).type('text/plain').send('Not Found');
    }
    const index = join(appDir, 'index.html');
    if (!existsSync(index)) {
      return reply.code(404).type('text/plain').send('Not Found');
    }
    return serveFile(reply, index);
  });

  app.get('/app/*', async (req, reply) => {
    if (!hasSession(req, cfg, persons)) {
      return reply.code(404).type('text/plain').send('Not Found');
    }
    const rel = normalize(String((req.params as { '*': string })['*'])).replace(/^([/\\])+/, '');
    const file = join(appDir, rel);
    if (!file.startsWith(normalize(appDir)) || !existsSync(file)) {
      return reply.code(404).type('text/plain').send('Not Found');
    }
    return serveFile(reply, file);
  });

  app.get('/*', async (req, reply) => {
    const url = req.url.split('?')[0];
    if (url.startsWith('/api/') || url === '/webhook' || url === '/healthz') {
      return reply.code(404).send({ error: 'not_found' });
    }
    return reply.code(404).type('text/plain').send('Not Found');
  });
}
