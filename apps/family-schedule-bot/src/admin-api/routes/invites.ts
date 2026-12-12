import type { FastifyInstance } from 'fastify';
import type { Db } from '../../storage/db.js';
import type { PersonsRepo } from '../../storage/repositories/persons.js';
import type { Sender } from '../../bot/sender.js';
import { createInvite, listInvites, revokeInvite } from '../../core/invites.js';

export interface BotInfoHolder {
  username?: string;
}

function inviteUrl(botInfo: BotInfoHolder, code: string): string | null {
  return botInfo.username ? `https://max.ru/${botInfo.username}?start=${code}` : null;
}

export function registerInvitesRoutes(
  app: FastifyInstance,
  db: Db,
  persons: PersonsRepo,
  botInfo: BotInfoHolder,
): void {
  app.post('/api/invites', async (req, reply) => {
    const owner = persons.getOwner();
    if (!owner) return reply.code(500).send({ error: 'no_owner' });
    const body = (req.body ?? {}) as { ttl_hours?: number };
    const ttl = Number.isFinite(body.ttl_hours) && body.ttl_hours! > 0 ? body.ttl_hours! : 72;
    const invite = createInvite(db, owner.id, ttl);
    return reply.code(201).send({
      id: invite.id,
      code: invite.code,
      url: inviteUrl(botInfo, invite.code),
      expires_at: invite.expires_at,
    });
  });

  app.get('/api/invites', async () =>
    listInvites(db).map((i) => ({
      id: i.id,
      code: i.code,
      url: inviteUrl(botInfo, i.code),
      expires_at: i.expires_at,
      status: i.status,
    })),
  );

  app.delete('/api/invites/:id', async (req) => {
    const { id } = req.params as { id: string };
    revokeInvite(db, id);
    return { ok: true };
  });
}

export function registerBindingsRoutes(
  app: FastifyInstance,
  persons: PersonsRepo,
  sender: Sender,
): void {
  app.get('/api/bindings/pending', async () =>
    persons
      .list(true)
      .filter((p) => p.binding_status === 'pending' && p.active === 1)
      .map((p) => ({
        person_id: p.id,
        suggested_name: p.name,
        max_user_id: p.max_user_id,
        max_profile_name: p.max_profile_name,
        code: p.invite_code,
      })),
  );

  app.post('/api/bindings/:id/approve', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { name?: string };
    const person = persons.get(id);
    if (!person || person.binding_status !== 'pending') {
      return reply.code(404).send({ error: 'not_found' });
    }
    if (body.name !== undefined && (body.name.length < 1 || body.name.length > 64)) {
      return reply.code(422).send({ error: 'validation', message: 'name must be 1-64 characters' });
    }
    const updated = persons.update(id, {
      binding_status: 'active',
      ...(body.name ? { name: body.name } : {}),
    });
    if (updated.max_user_id) {
      void sender.sendText(
        updated.max_user_id,
        `Готово, ${updated.name}! Владелец подтвердил доступ. Напишите /menu, чтобы посмотреть расписание.`,
      );
    }
    return { ok: true, name: updated.name };
  });

  app.post('/api/bindings/:id/reject', async (req, reply) => {
    const { id } = req.params as { id: string };
    const person = persons.get(id);
    if (!person || person.binding_status !== 'pending') {
      return reply.code(404).send({ error: 'not_found' });
    }
    persons.softDelete(id);
    if (person.max_user_id) {
      void sender.sendText(
        person.max_user_id,
        'К сожалению, владелец отклонил заявку. Если это ошибка — свяжитесь с ним.',
      );
    }
    return { ok: true };
  });
}
