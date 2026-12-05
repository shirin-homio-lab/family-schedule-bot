import { pino } from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  redact: {
    paths: [
      'token',
      'secret',
      'authorization',
      'headers.authorization',
      'maxBotToken',
      'maxWebhookSecret',
      'initData',
    ],
    censor: '[redacted]',
  },
});

export type Logger = typeof logger;
