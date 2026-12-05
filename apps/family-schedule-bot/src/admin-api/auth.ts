import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config/index.js';
import type { PersonsRepo } from '../storage/repositories/persons.js';

export function validateInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 3600,
): { ok: boolean; userId?: number } {
  const params = new URLSearchParams(initData);
  const hashes = params.getAll('hash');
  if (hashes.length !== 1) return { ok: false };
  const receivedHash = hashes[0];
  params.delete('hash');

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) return { ok: false };
  if (Math.floor(Date.now() / 1000) - authDate > maxAgeSeconds) return { ok: false };

  const launchParams = [...params]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');

  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = createHmac('sha256', secretKey).update(launchParams).digest('hex');

  const a = Buffer.from(computedHash, 'hex');
  const b = Buffer.from(receivedHash, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false };

  try {
    const user = JSON.parse(params.get('user') ?? '{}') as { id?: unknown };
    if (typeof user.id !== 'number') return { ok: false };
    return { ok: true, userId: user.id };
  } catch {
    return { ok: false };
  }
}

export function makeAdminGuard(cfg: AppConfig, persons: PersonsRepo) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const initData = req.headers['x-max-initdata'];
    if (typeof initData !== 'string' || initData.length === 0) {
      await reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    const result = validateInitData(initData, cfg.maxBotToken);
    if (!result.ok) {
      await reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    const owner = persons.getOwner();
    if (!owner || owner.max_user_id !== result.userId) {
      await reply.code(403).send({ error: 'forbidden' });
      return;
    }
  };
}
