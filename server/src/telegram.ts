/**
 * Telegram Gateway adapter (the paid delivery service).
 *
 * Docs followed: https://core.telegram.org/gateway/api
 *   POST https://gatewayapi.telegram.org/sendVerificationMessage
 *   Authorization: Bearer <gateway api token>
 *   { phone_number, code, ttl, payload }
 * Kept next to the bot path so TELEGRAM_MODE=gateway still works.
 */
export type SendInput = { phone: string; code: string; ttlSeconds: number; payload?: string };

export type SendResult = { providerRequestId?: string };

export interface CodeSender {
  readonly kind: 'gateway' | 'dev';
  sendCode(input: SendInput): Promise<SendResult>;
  /** Optional: tell Telegram that the user entered a correct code (conversion tracking). */
  reportVerified?(providerRequestId: string, code: string): Promise<void>;
}

export class CodeDeliveryError extends Error {
  constructor(message: string, readonly providerError?: string) {
    super(message);
  }
}

type GatewayResponse = {
  ok: boolean;
  error?: string;
  result?: { request_id?: string; delivery_status?: { status?: string } };
};

const ENDPOINT = 'https://gatewayapi.telegram.org';

async function callGateway(token: string, method: string, body: Record<string, unknown>): Promise<GatewayResponse> {
  const res = await fetch(`${ENDPOINT}/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => null)) as GatewayResponse | null;
  if (!json) throw new CodeDeliveryError('Telegram Gateway returned an unreadable answer.');
  if (!json.ok) throw new CodeDeliveryError('Telegram Gateway refused the message.', json.error);
  return json;
}

export class TelegramGatewaySender implements CodeSender {
  readonly kind = 'gateway' as const;
  constructor(private readonly token: string) {}

  async sendCode(input: SendInput): Promise<SendResult> {
    const res = await callGateway(this.token, 'sendVerificationMessage', {
      phone_number: input.phone,
      code: input.code,
      ttl: Math.min(3600, Math.max(30, input.ttlSeconds)),
      ...(input.payload ? { payload: input.payload } : {}),
    });
    return { providerRequestId: res.result?.request_id };
  }

  async reportVerified(providerRequestId: string, code: string): Promise<void> {
    await callGateway(this.token, 'checkVerificationStatus', { request_id: providerRequestId, code });
  }
}

/** Development mode: the code is written to the server log only. */
export class LoggingCodeSender implements CodeSender {
  readonly kind = 'dev' as const;
  async sendCode(input: SendInput): Promise<SendResult> {
    console.log(`[zen-auth][dev] code ${input.code} for ${input.phone} (expires in ${input.ttlSeconds}s)`);
    return {};
  }
}
