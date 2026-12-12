import { Bot } from '@maxhub/max-bot-api';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config/index.js';
import { logger } from '../config/logger.js';

export function createBot(cfg: AppConfig): Bot {
  const bot = new Bot(cfg.maxBotToken);
  bot.catch((err, ctx) => {
    logger.error(
      { err: String(err), updateType: ctx?.updateType },
      'unhandled bot error (update skipped)',
    );
  });
  return bot;
}

export async function startTransport(
  bot: Bot,
  cfg: AppConfig,
  app: FastifyInstance,
): Promise<{ username?: string }> {
  const me = await bot.api.getMyInfo();
  logger.info({ botUserId: me.user_id, name: me.name }, 'authorized in MAX');
  const info = { username: (me as { username?: string }).username };

  try {
    await bot.api.setMyCommands([
      { name: 'menu', description: 'Меню семейного расписания' },
      { name: 'start', description: 'Запустить бота' },
    ]);
    logger.info('bot commands registered');
  } catch (err) {
    logger.error({ err: String(err) }, 'failed to register bot commands');
  }

  if (cfg.transport === 'webhook') {
    const url = `https://${cfg.domain}/webhook`;
    app.post('/webhook', async (req, reply) => {
      const received = Buffer.from(String(req.headers['x-max-bot-api-secret'] ?? ''));
      const expected = Buffer.from(cfg.maxWebhookSecret);
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        return reply.code(404).type('text/plain').send('Not Found');
      }
      await reply.type('text/plain').send('OK');
      const handleUpdate = (bot as unknown as {
        handleUpdate: (update: unknown) => Promise<void>;
      }).handleUpdate;
      void handleUpdate(req.body);
    });
    await bot.api.subscribe(url, cfg.maxWebhookSecret);
    logger.info({ url }, 'webhook subscription registered');
    return info;
  }

  bot.start({ mode: 'polling' }).catch((err) => {
    logger.error({ err: String(err) }, 'polling stopped with error');
  });
  logger.info('long polling started (dev mode)');
  return info;
}
