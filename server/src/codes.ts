/**
 * Phone sign in.
 *
 * 1. The app asks for a start token. The user opens t.me/<bot>?start=<token>.
 * 2. The bot binds that chat to the pending record and asks for the number.
 * 3. The bot compares the shared contact with the number typed in the app and,
 *    when they match, sends a 6-digit code in the chat.
 * 4. The app sends the code back and gets a session.
 *
 * Limits: one start per number per 60 s, 5 starts per number per hour, codes
 * live 5 minutes and allow 5 attempts. Start links live 10 minutes.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { maskPhone, phoneDigits } from './phone.js';
import { CodeDeliveryError, type CodeSender } from './telegram.js';

export const CODE_TTL_SECONDS = 5 * 60;
export const CODE_ATTEMPTS = 5;
export const RESEND_AFTER_SECONDS = 60;
export const SENDS_PER_HOUR = 5;
export const LINK_TTL_SECONDS = 10 * 60;

export type TelegramMode = 'bot' | 'gateway' | 'dev';
export type LinkStatus = 'waiting' | 'code_sent' | 'number_mismatch' | 'expired';

export type StartResult = {
  token: string;
  phone: string;
  verifyLink: string;
  expiresIn: number;
  resendAfterSeconds: number;
  codeLength: number;
  devCode?: string;
};

export type VerifyStatus = 'ok' | 'invalid' | 'expired' | 'max_attempts' | 'not_found';
export type VerifyResult = { status: VerifyStatus; phone?: string };

export type ContactResult =
  | { status: 'sent'; code: string; phone: string }
  | { status: 'mismatch' | 'expired' | 'unknown' };

type Pending = {
  token: string;
  phone: string;
  status: LinkStatus;
  chatId?: number;
  codeHash?: Buffer;
  codeExpiresAt?: number;
  attempts: number;
  linkExpiresAt: number;
};

const TOKEN_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`Too many requests. Try again in ${Math.ceil(retryAfterSeconds)} seconds.`);
  }
}

export type ServiceOptions = {
  mode: TelegramMode;
  botUsername: string;
  secret: string;
  now?: () => number;
  /** Only used in gateway mode. */
  sender?: CodeSender;
};

export class PhoneCodeService {
  private byToken = new Map<string, Pending>();
  private currentByPhone = new Map<string, string>();
  private tokenByChat = new Map<number, string>();
  private sendsByPhone = new Map<string, number[]>();
  private readonly mode: TelegramMode;
  private readonly botUsername: string;
  private readonly secret: string;
  private readonly now: () => number;
  private readonly sender?: CodeSender;

  constructor(options: ServiceOptions) {
    this.mode = options.mode;
    this.botUsername = options.botUsername;
    this.secret = options.secret;
    this.now = options.now ?? (() => Date.now());
    this.sender = options.sender;
  }

  private hash(code: string) {
    return createHmac('sha256', this.secret).update(code).digest();
  }

  private randomCode() {
    return String(randomInt(0, 1_000_000)).padStart(6, '0');
  }

  private randomToken() {
    let out = '';
    for (let i = 0; i < 8; i++) out += TOKEN_ALPHABET[randomInt(0, TOKEN_ALPHABET.length)];
    return out;
  }

  private prune(phone: string) {
    const since = this.now() - 60 * 60 * 1000;
    const list = (this.sendsByPhone.get(phone) || []).filter(t => t > since);
    this.sendsByPhone.set(phone, list);
    return list;
  }

  private isExpired(pending: Pending) {
    return this.now() >= pending.linkExpiresAt;
  }

  private clear(pending: Pending) {
    this.byToken.delete(pending.token);
    if (this.currentByPhone.get(pending.phone) === pending.token) this.currentByPhone.delete(pending.phone);
    if (pending.chatId !== undefined && this.tokenByChat.get(pending.chatId) === pending.token) {
      this.tokenByChat.delete(pending.chatId);
    }
  }

  /** Makes a start link. In dev and gateway mode the code goes out at once. */
  async start(phone: string): Promise<StartResult> {
    const sends = this.prune(phone);
    const now = this.now();
    const last = sends[sends.length - 1];
    if (last !== undefined && now - last < RESEND_AFTER_SECONDS * 1000) {
      throw new RateLimitedError((RESEND_AFTER_SECONDS * 1000 - (now - last)) / 1000);
    }
    if (sends.length >= SENDS_PER_HOUR) {
      const oldest = sends[0] ?? now;
      throw new RateLimitedError((oldest + 60 * 60 * 1000 - now) / 1000);
    }

    // Only one live sign in per number: a new start replaces the old one.
    const previous = this.currentByPhone.get(phone);
    if (previous) {
      const old = this.byToken.get(previous);
      if (old) this.clear(old);
    }

    const token = this.randomToken();
    const pending: Pending = {
      token,
      phone,
      status: 'waiting',
      attempts: 0,
      linkExpiresAt: now + LINK_TTL_SECONDS * 1000,
    };
    this.byToken.set(token, pending);
    this.currentByPhone.set(phone, token);
    sends.push(now);
    this.sendsByPhone.set(phone, sends);

    const base = {
      token,
      phone,
      verifyLink: `https://t.me/${this.botUsername}?start=${token}`,
      expiresIn: LINK_TTL_SECONDS,
      resendAfterSeconds: RESEND_AFTER_SECONDS,
      codeLength: 6,
    };

    if (this.mode === 'bot') return base;

    // Dev and gateway send the code without the link, so the flow still works.
    const code = this.randomCode();
    pending.codeHash = this.hash(code);
    pending.codeExpiresAt = now + CODE_TTL_SECONDS * 1000;
    pending.status = 'code_sent';

    if (this.mode === 'gateway' && this.sender) {
      try {
        await this.sender.sendCode({ phone, code, ttlSeconds: CODE_TTL_SECONDS, payload: token });
      } catch (err) {
        this.clear(pending);
        this.sendsByPhone.set(phone, sends.filter(t => t !== now));
        if (err instanceof CodeDeliveryError) {
          const reason = err.providerError === 'PHONE_NUMBER_INVALID'
            ? 'Telegram says that phone number is not valid.'
            : err.providerError === 'PHONE_NUMBER_NOT_REGISTERED'
              ? 'That number has no Telegram account yet. Install Telegram first, then try again.'
              : 'Telegram could not deliver the code. Try again in a moment.';
          throw new CodeDeliveryError(reason, err.providerError);
        }
        throw err;
      }
      return base;
    }

    // Dev mode: the code is only written to the log.
    console.log(`[zen-auth][dev] code ${code} for ${phone} (expires in ${CODE_TTL_SECONDS}s)`);
    return { ...base, devCode: code };
  }

  status(token: string): LinkStatus {
    const pending = this.byToken.get(token);
    if (!pending) return 'expired';
    if (this.isExpired(pending)) {
      this.clear(pending);
      return 'expired';
    }
    return pending.status;
  }

  phoneForToken(token: string): string | undefined {
    return this.byToken.get(token)?.phone;
  }

  /** The bot got /start <token>. Bind the chat and keep waiting for the number. */
  bindChat(token: string, chatId: number): { ok: true; phone: string } | { ok: false; reason: 'expired' } {
    const pending = this.byToken.get(token);
    if (!pending || this.isExpired(pending)) {
      if (pending) this.clear(pending);
      return { ok: false, reason: 'expired' };
    }
    pending.chatId = chatId;
    this.tokenByChat.set(chatId, token);
    return { ok: true, phone: pending.phone };
  }

  /**
   * The bot got a shared contact. contactUserId must equal the sender id, so a
   * forwarded contact card cannot be used. The number must match the one typed
   * in the app. Only then is the code made and returned for the bot to send.
   */
  contact(chatId: number, senderId: number, contactUserId: number | undefined, contactPhone: string): ContactResult {
    const token = this.tokenByChat.get(chatId);
    if (!token) return { status: 'unknown' };
    const pending = this.byToken.get(token);
    if (!pending) return { status: 'unknown' };
    if (this.isExpired(pending)) {
      this.clear(pending);
      return { status: 'expired' };
    }
    if (contactUserId === undefined || contactUserId !== senderId) {
      pending.status = 'number_mismatch';
      return { status: 'mismatch' };
    }

    // Telegram does not always send the "+" or the same separators, so
    // compare digits only: no "+", no spaces, no leading zeros, no "00".
    const sharedDigits = phoneDigits(contactPhone);
    if (sharedDigits !== phoneDigits(pending.phone)) {
      console.warn(
        `[zen-auth] shared number ${maskPhone(sharedDigits)} does not match ${maskPhone(pending.phone)}`,
      );
      pending.status = 'number_mismatch';
      return { status: 'mismatch' };
    }

    const code = this.randomCode();
    pending.codeHash = this.hash(code);
    pending.codeExpiresAt = this.now() + CODE_TTL_SECONDS * 1000;
    pending.attempts = 0;
    pending.status = 'code_sent';
    return { status: 'sent', code, phone: pending.phone };
  }

  /** Check the code the user typed. Look up by phone, or by the start token. */
  verify(phoneOrToken: string, code: string): VerifyResult {
    const token = this.currentByPhone.get(phoneOrToken) || (this.byToken.has(phoneOrToken) ? phoneOrToken : undefined);
    const pending = token ? this.byToken.get(token) : undefined;
    if (!pending) return { status: 'not_found' };
    if (this.isExpired(pending)) {
      this.clear(pending);
      return { status: 'expired' };
    }
    if (pending.status !== 'code_sent' || !pending.codeHash) return { status: 'not_found' };
    if (this.now() >= (pending.codeExpiresAt ?? 0)) {
      this.clear(pending);
      return { status: 'expired' };
    }
    if (pending.attempts >= CODE_ATTEMPTS) return { status: 'max_attempts' };
    pending.attempts += 1;

    const given = this.hash(code);
    const ok = given.length === pending.codeHash.length && timingSafeEqual(given, pending.codeHash);
    if (!ok) {
      const status: VerifyStatus = pending.attempts >= CODE_ATTEMPTS ? 'max_attempts' : 'invalid';
      return { status };
    }

    this.clear(pending);
    return { status: 'ok', phone: pending.phone };
  }

  /** Used by tests and logs: the number a token belongs to, masked. */
  describe(token: string): string | undefined {
    const pending = this.byToken.get(token);
    return pending ? maskPhone(pending.phone) : undefined;
  }
}
