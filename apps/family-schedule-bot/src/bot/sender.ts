import type { Bot } from '@maxhub/max-bot-api';
import { Keyboard } from '@maxhub/max-bot-api';
import { logger } from '../config/logger.js';

const MAX_MESSAGE_LENGTH = 4000;
const API_MIN_INTERVAL_MS = 34;
const CALLBACK_MIN_INTERVAL_MS = 550;

export function splitText(text: string, max = MAX_MESSAGE_LENGTH): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let current = '';

  const append = (part: string, separator: string) => {
    const candidate = current ? `${current}${separator}${part}` : part;
    if (candidate.length <= max) {
      current = candidate;
      return;
    }
    if (current) chunks.push(current);
    current = part;
  };

  for (const block of text.split('\n\n')) {
    if (block.length <= max) {
      append(block, '\n\n');
      continue;
    }
    if (current) {
      chunks.push(current);
      current = '';
    }
    for (const line of block.split('\n')) {
      if (line.length <= max) {
        append(line, '\n');
        continue;
      }
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let i = 0; i < line.length; i += max) chunks.push(line.slice(i, i + max));
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class Sender {
  private chain: Promise<unknown> = Promise.resolve();
  private lastApiCallAt = 0;
  private lastCallbackAtByChat = new Map<number, number>();

  constructor(private bot: Bot) {}

  private async throttleApi(): Promise<void> {
    const wait = this.lastApiCallAt + API_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastApiCallAt = Date.now();
  }

  sendText(chatId: number, text: string, extra?: Record<string, unknown>): Promise<void> {
    const run = async () => {
      for (const chunk of splitText(text)) {
        await this.throttleApi();
        await this.bot.api.sendMessageToChat(chatId, chunk, {
          format: 'markdown',
          ...extra,
        } as never);
      }
    };
    const result = this.chain.then(run);
    this.chain = result.catch((err) => {
      logger.error({ err: String(err), chatId }, 'failed to send message');
    });
    return result.then(() => undefined);
  }

  sendKeyboard(
    chatId: number,
    text: string,
    rows: { text: string; payload: string }[][],
  ): Promise<void> {
    const attachments = [
      Keyboard.inlineKeyboard(
        rows.map((row) => row.map((b) => Keyboard.button.callback(b.text, b.payload))),
      ),
    ];
    return this.sendText(chatId, text, { attachments });
  }

  async answerCallback(callbackId: string, chatId: number, text?: string): Promise<void> {
    // MAX API требует message или notification; «молчаливый» ack невозможен и не нужен —
    // ответ на действие пользователя приходит отдельным сообщением.
    if (!text) return;
    const last = this.lastCallbackAtByChat.get(chatId) ?? 0;
    const wait = last + CALLBACK_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastCallbackAtByChat.set(chatId, Date.now());
    try {
      await this.bot.api.answerOnCallback(callbackId, {
        message: { text },
        notification: text,
      } as never);
    } catch (err) {
      logger.error({ err: String(err), chatId }, 'failed to answer callback');
    }
  }

  async idle(): Promise<void> {
    await this.chain;
  }
}
