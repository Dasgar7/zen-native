/**
 * Our own Telegram bot (long polling, no webhook).
 *
 * Flow:
 *   /start <token> -> the bot binds this chat to the pending sign in and sends a
 *                     reply keyboard button that asks for the phone number.
 *   contact        -> contact.user_id must equal the sender id, and the number
 *                     must match the one typed in the app. Only then does the
 *                     bot send the 6-digit code in this chat.
 */
import type { PhoneCodeService } from './codes.js';

export type TelegramUser = { id: number; is_bot?: boolean; first_name?: string };

export type TelegramUpdate = {
  update_id: number;
  message?: {
    message_id: number;
    from?: TelegramUser;
    chat: { id: number; type: string };
    text?: string;
    contact?: { phone_number: string; first_name?: string; user_id?: number };
  };
};

export type ReplyKeyboard = {
  keyboard: Array<Array<{ text: string; request_contact?: boolean }>>;
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  input_field_placeholder?: string;
};

/** The small part of the Bot API we use. Tests replace it with a fake. */
export interface BotApi {
  sendMessage(chatId: number, text: string, keyboard?: ReplyKeyboard | { remove_keyboard: true }): Promise<void>;
}

export type BotLogger = { info: (msg: string) => void; warn: (msg: string) => void; error: (msg: string) => void };

const SHARE_BUTTON: ReplyKeyboard = {
  keyboard: [[{ text: 'Share my phone number', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
  input_field_placeholder: 'Press the button below',
};

const REMOVE_KEYBOARD = { remove_keyboard: true as const };

export function shareNumberKeyboard(): ReplyKeyboard {
  return SHARE_BUTTON;
}

/** Handles one update. Returns nothing; the fake API records the replies. */
export class BotHandler {
  constructor(
    private readonly api: BotApi,
    private readonly codes: PhoneCodeService,
    private readonly log: BotLogger = { info: () => undefined, warn: () => undefined, error: () => undefined },
  ) {}

  async handle(update: TelegramUpdate): Promise<void> {
    const message = update.message;
    if (!message || !message.from) return;
    const chatId = message.chat.id;
    const senderId = message.from.id;

    // A shared contact answers "which number is this?".
    if (message.contact) {
      await this.handleContact(chatId, senderId, message.contact);
      return;
    }

    const text = (message.text || '').trim();
    if (!text) return;

    if (text.startsWith('/start')) {
      const token = text.slice('/start'.length).trim().split(/\s+/)[0] || '';
      await this.handleStart(chatId, token);
      return;
    }

    if (text.startsWith('/')) {
      await this.api.sendMessage(chatId, 'Open the link from the Zen app to sign in.');
      return;
    }

    await this.api.sendMessage(chatId, 'Use the button below to share the phone number you typed in the Zen app.', SHARE_BUTTON);
  }

  private async handleStart(chatId: number, token: string) {
    if (!token) {
      await this.api.sendMessage(chatId, 'Open the link from the Zen app to sign in. It looks like t.me/ZenVerifyBot?start=...');
      return;
    }
    const bound = this.codes.bindChat(token, chatId);
    if (!bound.ok) {
      await this.api.sendMessage(chatId, 'That sign in link expired. Go back to the app and ask for a new one.');
      return;
    }
    this.log.info(`Bot bound a chat to a pending phone sign in (${this.codes.describe(token) ?? 'masked'}).`);
    await this.api.sendMessage(
      chatId,
      'To finish signing in, share the phone number you typed in the Zen app.\n\nPress the button below. Telegram shows the number on your account so the app knows it is really you.',
      SHARE_BUTTON,
    );
  }

  private async handleContact(
    chatId: number,
    senderId: number,
    contact: { phone_number: string; user_id?: number },
  ) {
    const result = this.codes.contact(chatId, senderId, contact.user_id, contact.phone_number);

    switch (result.status) {
      case 'sent':
        await this.api.sendMessage(
          chatId,
          `Your Zen code is ${result.code}.\n\nType it in the app. It works for 5 minutes.`,
          REMOVE_KEYBOARD,
        );
        this.log.info('Bot sent a sign in code after the contact matched.');
        return;
      case 'mismatch':
        await this.api.sendMessage(
          chatId,
          'That number does not match the number you typed in the Zen app.\n\nShare the number you typed, or go back to the app and change it.',
          SHARE_BUTTON,
        );
        return;
      case 'expired':
        await this.api.sendMessage(
          chatId,
          'That sign in link expired. Go back to the app and ask for a new one.',
          REMOVE_KEYBOARD,
        );
        return;
      default:
        await this.api.sendMessage(
          chatId,
          'I do not know which sign in this is. Open the link from the Zen app again.',
          REMOVE_KEYBOARD,
        );
    }
  }
}

type ApiResponse<T> = { ok: boolean; result?: T; description?: string; error_code?: number };

/** Real Bot API over HTTPS. */
export class HttpBotApi implements BotApi {
  constructor(private readonly token: string, readonly username: string, private readonly base = 'https://api.telegram.org') {}

  private url(method: string) {
    return `${this.base}/bot${this.token}/${method}`;
  }

  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    const res = await fetch(this.url(method), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json = (await res.json().catch(() => null)) as ApiResponse<T> | null;
    if (!json || !json.ok) {
      throw new Error(`Telegram bot ${method} failed: ${json?.description || `HTTP ${res.status}`}`);
    }
    return json.result as T;
  }

  async sendMessage(chatId: number, text: string, keyboard?: ReplyKeyboard | { remove_keyboard: true }) {
    await this.call('sendMessage', {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  }

  async getMe() {
    return this.call<{ id: number; username: string }>('getMe', {});
  }

  async getUpdates(offset: number, timeoutSeconds = 30) {
    return this.call<TelegramUpdate[]>(
      'getUpdates',
      { offset, timeout: timeoutSeconds, allowed_updates: ['message'] },
      (timeoutSeconds + 15) * 1000,
    );
  }
}

/**
 * Tells Telegram to POST updates to `webhookUrl` instead of holding them for
 * getUpdates. When `secret` is not empty Telegram also sends it back in
 * X-Telegram-Bot-Api-Secret-Token. Never removes the webhook. Returns false and
 * logs a warning when Telegram refuses, so the server can still start.
 */
export async function setBotWebhook(
  token: string,
  webhookUrl: string,
  secret: string,
  log: BotLogger,
  base = 'https://api.telegram.org',
): Promise<boolean> {
  try {
    const res = await fetch(`${base}/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: ['message'],
        ...(secret ? { secret_token: secret } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as ApiResponse<boolean> | null;
    if (!res.ok || !json?.ok) {
      log.warn(`Telegram setWebhook failed: ${json?.description || `HTTP ${res.status}`}. Updates may not reach ${webhookUrl}.`);
      return false;
    }
    log.info(`Telegram webhook set to ${webhookUrl} (allowed updates: message).`);
    return true;
  } catch (err) {
    log.warn(`Telegram setWebhook failed: ${err instanceof Error ? err.message : String(err)}. Updates may not reach ${webhookUrl}.`);
    return false;
  }
}

/**
 * Long polling is only for bots without a webhook. Telegram refuses getUpdates
 * while a webhook is active, so polling would fail on every round.
 */
export function shouldPollBot(env: { telegramMode: string; telegramWebhookUrl?: string }): boolean {
  return env.telegramMode === 'bot' && !env.telegramWebhookUrl;
}

/**
 * Long polling loop. Starts at once and stops when `signal` aborts. Errors are
 * logged and the loop waits a moment, so a network blip does not kill the bot.
 */
export async function runBotPolling(
  api: HttpBotApi,
  handler: BotHandler,
  log: BotLogger,
  signal?: AbortSignal,
): Promise<void> {
  const me = await api.getMe();
  log.info(`Telegram bot @${me.username} is running (long polling).`);

  let offset = 0;
  while (!signal?.aborted) {
    try {
      const updates = await api.getUpdates(offset, 25);
      for (const update of updates) {
        offset = Math.max(offset, update.update_id + 1);
        try {
          await handler.handle(update);
        } catch (err) {
          log.warn(`Bot update failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      if (signal?.aborted) return;
      log.warn(`Bot polling error: ${err instanceof Error ? err.message : String(err)}`);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}
