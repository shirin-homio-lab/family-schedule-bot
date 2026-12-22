import type { FastifyInstance } from 'fastify';

// Healthcheck виден только локальным подключениям (мониторинг, Docker
// HEALTHCHECK); снаружи — 404, как у незапущенного сервиса.
export function registerHealthz(app: FastifyInstance): void {
  app.get('/healthz', async (req, reply) => {
    const ip = req.ip;
    if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
      return reply.code(404).send({ error: 'not_found' });
    }
    return { status: 'ok' };
  });
}
