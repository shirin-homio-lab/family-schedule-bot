import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config/index.js';
import type { PersonsRepo } from '../storage/repositories/persons.js';

export const SESSION_COOKIE = 'fsb_sess';
const SESSION_TTL_SEC = 24 * 3600;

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

function sessionSecret(cfg: AppConfig): Buffer {
  return createHmac('sha256', 'WebAppData').update(cfg.maxBotToken).digest();
}

// sess = "<expiryUnix>.<hmac(secret, ownerId.expiryUnix)>"
export function issueSession(cfg: AppConfig, ownerId: number, ttlSec = SESSION_TTL_SEC): string {
  const expiry = Math.floor(Date.now() / 1000) + ttlSec;
  const body = `${ownerId}.${expiry}`;
  const mac = createHmac('sha256', sessionSecret(cfg)).update(body).digest('hex');
  return `${expiry}.${mac}`;
}

export function verifySession(cfg: AppConfig, value: string | undefined, ownerId: number): boolean {
  if (!value) return false;
  const dot = value.indexOf('.');
  if (dot <= 0) return false;
  const expiry = Number(value.slice(0, dot));
  if (!Number.isFinite(expiry) || expiry * 1000 <= Date.now()) return false;
  const mac = value.slice(dot + 1);
  const expected = createHmac('sha256', sessionSecret(cfg))
    .update(`${ownerId}.${expiry}`)
    .digest('hex');
  const a = Buffer.from(mac, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function sessionCookieHeader(cfg: AppConfig, ownerId: number): string {
  return `${SESSION_COOKIE}=${issueSession(cfg, ownerId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`;
}

function readCookie(req: FastifyRequest, name: string): string | undefined {
  const raw = req.headers.cookie;
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

// Постороннему сервис не выдаёт ни данных, ни факта существования:
// любой отказ — 404, без различия причин.
export function makeAdminGuard(cfg: AppConfig, persons: PersonsRepo) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const owner = persons.getOwner();
    if (owner?.max_user_id && verifySession(cfg, readCookie(req, SESSION_COOKIE), owner.max_user_id)) {
      return;
    }

    const initData = req.headers['x-max-initdata'];
    if (typeof initData === 'string' && initData.length > 0) {
      const result = validateInitData(initData, cfg.maxBotToken);
      if (result.ok && owner && owner.max_user_id === result.userId) {
        void reply.header('set-cookie', sessionCookieHeader(cfg, result.userId));
        return;
      }
    }

    await reply.code(404).send({ error: 'not_found' });
  };
}
