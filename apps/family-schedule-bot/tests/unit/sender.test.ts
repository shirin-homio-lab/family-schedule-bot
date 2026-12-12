import { describe, expect, it, vi } from 'vitest';
import type { Bot } from '@maxhub/max-bot-api';
import { Sender } from '../../src/bot/sender.js';

describe('Sender errors', () => {
  it('propagates a MAX API failure and keeps the queue usable', async () => {
    const sendMessageToChat = vi
      .fn()
      .mockRejectedValueOnce(new Error('MAX unavailable'))
      .mockResolvedValueOnce(undefined);
    const sender = new Sender({ api: { sendMessageToChat } } as unknown as Bot);

    await expect(sender.sendText(1, 'first')).rejects.toThrow('MAX unavailable');
    await expect(sender.sendText(1, 'second')).resolves.toBeUndefined();
    expect(sendMessageToChat).toHaveBeenCalledTimes(2);
  });
});
