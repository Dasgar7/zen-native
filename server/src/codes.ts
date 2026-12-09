/**
 * One-time phone codes: 5 minute lifetime, 5 attempts, one send per 60 seconds
 * and at most 5 sends per number per hour. Pending codes live in memory; that is
 * enough for a single instance and keeps the demo dependency free.
 */
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { maskPhone } from './phone.js';
import { CodeDeliveryError, type CodeSender } from './telegram.js';

export const CODE_TTL_SECONDS = 5 * 60;
export const CODE_ATTEMPTS = 5;
export const RESEND_AFTER_SECONDS = 60;
export const SENDS_PER_HOUR = 5;

export type StartResult = {
  requestId: string;
  phone: string;
  expiresAt: string;
  resendAfterSeconds: number;
  codeLength: number;
  devCode?: string;
};

export type VerifyStatus = 'ok' | 'invalid' | 'expired' | 'max_attempts' | 'not_found';
export type VerifyResult = { status: VerifyStatus; phone?: string };

type Pending = {
  requestId: string;
  phone: string;
  codeHash: Buffer;
  expiresAt: number;
  attempts: number;
  providerRequestId?: string;
};

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(regenerateMessage(retryAfterSeconds));
  }
}

function regenerateMessage(seconds: number) {
  return `Too many requests. Try again in ${Math.ceil(seconds)} seconds.`;
}

export class PhoneCodeService {
  private pendingByRequest = new Map<string, Pending>();
  private currentByPhone = new Map<string, string>();
  private sendsByPhone = new Map<string, number[]>();

  constructor(
    private readonly sender: CodeSender,
    private readonly secret: string,
    private readonly devMode: boolean,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private hash(code: string) {
    return createHmac('sha256', this.secret).update(code).digest();
  }

  private prune(phone: string) {
    const since = this.now() - 60 * 60 * 1000;
    const list = (this.sendsByPhone.get(phone) || []).filter(t => t > since);
    this.sendsByPhone.set(phone, list);
    return list;
  }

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

    // Only one live code per number: a new request replaces the old one.
    const previous = this.currentByPhone.get(phone);
    if (previous) this.pendingByRequest.delete(previous);

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const requestId = `req_${randomUUID().replace(/-/g, '')}`;
    const expiresAt = now + CODE_TTL_SECONDS * 1000;
    const pending: Pending = { requestId, phone, codeHash: this.hash(code), expiresAt, attempts: 0 };

    this.pendingByRequest.set(requestId, pending);
    this.currentByPhone.set(phone, requestId);
    sends.push(now);
    this.sendsByPhone.set(phone, sends);

    try {
      const sent = await this.sender.sendCode({ phone, code, ttlSeconds: CODE_TTL_SECONDS, payload: requestId });
      pending.providerRequestId = sent.providerRequestId;
    } catch (err) {
      this.pendingByRequest.delete(requestId);
      if (this.currentByPhone.get(phone) === requestId) this.currentByPhone.delete(phone);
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

    return {
      requestId,
      phone,
      expiresAt: new Date(expiresAt).toISOString(),
      resendAfterSeconds: RESEND_AFTER_SECONDS,
      codeLength: 6,
      ...(this.devMode ? { devCode: code } : {}),
    };
  }

  async verify(requestId: string, code: string): Promise<VerifyResult> {
    const pending = this.pendingByRequest.get(requestId);
    if (!pending) return { status: 'not_found' };
    if (this.now() >= pending.expiresAt) {
      this.clear(pending);
      return { status: 'expired' };
    }
    if (pending.attempts >= CODE_ATTEMPTS) {
      return { status: 'max_attempts' };
    }
    pending.attempts += 1;

    const given = this.hash(code);
    const ok = given.length === pending.codeHash.length && timingSafeEqual(given, pending.codeHash);
    if (!ok) {
      const status: VerifyStatus = pending.attempts >= CODE_ATTEMPTS ? 'max_attempts' : 'invalid';
      return { status };
    }

    this.clear(pending);
    if (pending.providerRequestId && this.sender.reportVerified) {
      this.sender.reportVerified(pending.providerRequestId, code).catch(() => undefined);
    }
    return { status: 'ok', phone: pending.phone };
  }

  /** Used by tests and logs: the number a request belongs to, masked. */
  describe(requestId: string): string | undefined {
    const pending = this.pendingByRequest.get(requestId);
    return pending ? maskPhone(pending.phone) : undefined;
  }

  private clear(pending: Pending) {
    this.pendingByRequest.delete(pending.requestId);
    if (this.currentByPhone.get(pending.phone) === pending.requestId) this.currentByPhone.delete(pending.phone);
  }
}
