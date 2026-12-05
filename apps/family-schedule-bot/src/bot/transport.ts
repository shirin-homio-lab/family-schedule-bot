import { Bot } from '@maxhub/max-bot-api';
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
    const handler = bot.webhookCallback({ domain: cfg.domain, secret: cfg.maxWebhookSecret });
    app.post('/webhook', (req, reply) => {
      handler(req.raw, reply.raw);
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
