import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { registerHealthz } from '../../src/admin-api/healthz.js';

describe('healthz', () => {
  it('answers only loopback clients and hides from the outside', async () => {
    const app = Fastify();
    registerHealthz(app);
    await app.ready();

    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) {
      const res = await app.inject({ method: 'GET', url: '/healthz', remoteAddress: ip });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok' });
    }

    for (const ip of ['89.185.82.131', '10.0.0.5', '192.168.1.1']) {
      const res = await app.inject({ method: 'GET', url: '/healthz', remoteAddress: ip });
      expect(res.statusCode).toBe(404);
    }
  });
});
