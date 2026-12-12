import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/index.js';
import type { Db } from '../storage/db.js';
import type { PersonsRepo } from '../storage/repositories/persons.js';
import type { GroupsRepo } from '../storage/repositories/groups.js';
import type { Scheduler } from '../scheduler/index.js';
import { makeAdminGuard } from './auth.js';
import { registerMembersRoutes } from './routes/members.js';
import { registerEventsRoutes } from './routes/events.js';
import { registerVisibilityRoutes } from './routes/visibility.js';
import { registerGroupSettingsRoutes } from './routes/groupSettings.js';
import { registerHolidaysRoutes } from './routes/holidays.js';
import { registerScheduleRoutes } from './routes/schedule.js';
import {
  registerInvitesRoutes,
  registerBindingsRoutes,
  type BotInfoHolder,
} from './routes/invites.js';
import { registerPersonalVisibilityRoutes } from './routes/personalVisibility.js';
import { registerConfirmationRulesRoutes } from './routes/confirmationRules.js';
import type { Sender } from '../bot/sender.js';

export interface AdminDeps {
  cfg: AppConfig;
  db: Db;
  persons: PersonsRepo;
  groups: GroupsRepo;
  scheduler: Scheduler;
  sender: Sender;
  botInfo: BotInfoHolder;
}

export function registerAdminApi(app: FastifyInstance, deps: AdminDeps): void {
  const guard = makeAdminGuard(deps.cfg, deps.persons);
  app.register(async (api) => {
    api.addHook('preHandler', guard);
    api.get('/api/admin/session', async () => ({ ok: true, role: 'owner' }));
    registerMembersRoutes(api, deps.persons);
    registerEventsRoutes(api, deps.db);
    registerVisibilityRoutes(api, deps.db, deps.groups);
    registerGroupSettingsRoutes(api, deps.db, deps.groups, deps.scheduler);
    registerHolidaysRoutes(api, deps.db);
    registerScheduleRoutes(api, deps.db);
    registerInvitesRoutes(api, deps.db, deps.persons, deps.botInfo);
    registerBindingsRoutes(api, deps.persons, deps.sender);
    registerPersonalVisibilityRoutes(api, deps.db);
    registerConfirmationRulesRoutes(api, deps.db, deps.sender);
  });
}
