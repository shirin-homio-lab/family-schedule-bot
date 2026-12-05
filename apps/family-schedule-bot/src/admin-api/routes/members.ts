import type { FastifyInstance } from 'fastify';
import type { PersonsRepo, Person } from '../../storage/repositories/persons.js';
import { isValidTimezone } from '../../core/time.js';

function serialize(p: Person) {
  return {
    id: p.id,
    name: p.name,
    role_label: p.role_label,
    timezone: p.timezone,
    max_user_id: p.max_user_id,
    binding_status: p.binding_status,
    is_owner: p.is_owner === 1,
    in_digest: p.in_digest === 1,
    active: p.active === 1,
  };
}

interface MemberBody {
  name?: string;
  role_label?: string;
  timezone?: string;
  in_digest?: boolean;
}

function validate(body: MemberBody, requireName: boolean): string | null {
  if (requireName || body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.length < 1 || body.name.length > 64) {
      return 'name must be 1-64 characters';
    }
  }
  if (body.timezone !== undefined && !isValidTimezone(body.timezone)) {
    return 'timezone must be a valid IANA name';
  }
  return null;
}

export function registerMembersRoutes(app: FastifyInstance, persons: PersonsRepo): void {
  app.get('/api/members', async () => persons.list(true).map(serialize));

  app.post('/api/members', async (req, reply) => {
    const body = req.body as MemberBody;
    const error = validate(body, true);
    if (error) return reply.code(422).send({ error: 'validation', message: error });
    const person = persons.create({
      name: body.name!,
      role_label: body.role_label ?? '',
      timezone: body.timezone,
      binding_status: 'active',
      in_digest: body.in_digest,
    });
    return reply.code(201).send(serialize(person));
  });

  app.patch('/api/members/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = persons.get(id);
    if (!existing || existing.active !== 1) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const body = req.body as MemberBody;
    const error = validate(body, false);
    if (error) return reply.code(422).send({ error: 'validation', message: error });
    const updated = persons.update(id, {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.role_label !== undefined ? { role_label: body.role_label } : {}),
      ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
      ...(body.in_digest !== undefined ? { in_digest: body.in_digest } : {}),
    });
    return serialize(updated);
  });

  app.delete('/api/members/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = persons.get(id);
    if (!existing || existing.active !== 1) {
      return reply.code(404).send({ error: 'not_found' });
    }
    if (existing.is_owner === 1) {
      return reply.code(422).send({ error: 'validation', message: 'cannot delete the owner' });
    }
    persons.softDelete(id);
    return { ok: true };
  });
}
