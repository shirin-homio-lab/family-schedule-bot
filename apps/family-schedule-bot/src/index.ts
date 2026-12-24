import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import { loadConfig } from './config/index.js';
import { logger } from './config/logger.js';
import { openDatabase, runMigrations } from './storage/db.js';
import { seedHolidaysIfEmpty } from './storage/seedHolidays.js';
import { PersonsRepo } from './storage/repositories/persons.js';
import { GroupsRepo } from './storage/repositories/groups.js';
import { DialogsRepo } from './storage/repositories/dialogs.js';
import { createBot, startTransport } from './bot/transport.js';
import { Sender } from './bot/sender.js';
import { registerGroupLifecycle } from './bot/handlers/groupLifecycle.js';
import { registerMenu, registerScheduleQuery } from './bot/handlers/scheduleQuery.js';
import { registerBinding } from './bot/handlers/binding.js';
import { registerStrangerGuard } from './bot/handlers/stranger.js';
import { registerConfirmations } from './bot/handlers/confirmations.js';
import { registerNlChat } from './bot/handlers/nlChat.js';
import { Scheduler } from './scheduler/index.js';
import { createJobExecutor } from './scheduler/jobs.js';
import { createLlmGateway } from './llm/gateway.js';
import { registerAdminApi } from './admin-api/index.js';
import { registerStatic } from './admin-api/static.js';
import { registerHealthz } from './admin-api/healthz.js';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');

async function main(): Promise<void> {
  const cfg = loadConfig();
  const db = openDatabase(cfg.databasePath);
  const applied = runMigrations(db, join(appRoot, 'migrations'));
  if (applied.length) logger.info({ applied }, 'migrations applied');
  const seeded = seedHolidaysIfEmpty(db, join(appRoot, 'seeds', 'holidays-ru-2026.json'));
  if (seeded) logger.info({ seeded }, 'holidays seeded');

  const persons = new PersonsRepo(db);
  if (!persons.getOwner()) {
    persons.create({
      name: 'Владелец',
      role_label: 'владелец',
      max_user_id: cfg.ownerMaxUserId,
      binding_status: 'active',
      is_owner: true,
    });
    logger.info('owner profile created');
  }

  const groups = new GroupsRepo(db);
  const dialogs = new DialogsRepo(db);
  const bot = createBot(cfg);
  const sender = new Sender(bot);

  bot.use((ctx, next) => {
    logger.info(
      {
        updateType: ctx.updateType,
        chatId: ctx.chatId,
        userId: (ctx.user as { user_id?: number } | undefined)?.user_id,
      },
      'update received',
    );
    return next();
  });
  registerGroupLifecycle(bot, { groups, persons, sender });
  registerBinding(bot, { db, persons, sender });
  registerStrangerGuard(bot, { persons, groups });
  registerConfirmations(bot, { db, persons, sender });
  registerMenu(bot, { db, groups, persons, sender });
  registerScheduleQuery(bot, { db, groups, persons, sender });
  registerNlChat(bot, {
    db,
    persons,
    groups,
    dialogs,
    sender,
    gateway: createLlmGateway(cfg.llm),
    writerTemperature: cfg.llm?.writerTemperature ?? 0.7,
  });

  const scheduler = new Scheduler(db, createJobExecutor({ db, sender, bot, persons, groups }), (now) =>
    dialogs.deleteExpired(now),
  );
  scheduler.start();

  const botInfo: { username?: string } = {};
  const app = Fastify({ logger: false });
  // Маскировка: любой некорректный запрос (чужой content-type, битое тело)
  // выглядит как 404 у незапущенного сервиса, а не как ошибка парсинга 415/400.
  app.setErrorHandler((err: unknown, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status === 400 || status === 415) {
      return reply.code(404).send({ error: 'not_found' });
    }
    logger.error({ err: String(err), url: req.url }, 'request failed');
    return reply.code(status).send({ error: 'internal_error' });
  });
  // Снаружи сервис не светит ни одним маршрутом: healthcheck — только с localhost.
  registerHealthz(app);
  registerAdminApi(app, { cfg, db, persons, groups, scheduler, sender, botInfo });
  const adminDist =
    process.env.ADMIN_DIST ??
    (existsSync(join(appRoot, 'admin-dist'))
      ? join(appRoot, 'admin-dist')
      : join(appRoot, '..', 'family-schedule-admin', 'dist'));
  registerStatic(app, adminDist);

  Object.assign(botInfo, await startTransport(bot, cfg, app));
  await app.listen({ port: cfg.port, host: '0.0.0.0' });
  logger.info({ port: cfg.port, transport: cfg.transport }, 'family-schedule-bot started');
}

main().catch((err) => {
  logger.error({ err: String(err) }, 'fatal startup error');
  process.exit(1);
});
