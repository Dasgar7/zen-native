/**
 * Phone numbers. The app sends a country code and the local digits; the server
 * stores and sends only E.164 ("+14155550123").
 */

export class InvalidPhoneError extends Error {
  constructor(message = 'Enter a valid phone number.') {
    super(message);
  }
}

export function toE164(countryCode: string, nationalNumber: string): string {
  const cc = countryCode.replace(/\D/g, '');
  const national = nationalNumber.replace(/\D/g, '').replace(/^0+/, '');
  if (!cc || cc.length > 3) throw new InvalidPhoneError('Pick a country code.');
  if (!national) throw new InvalidPhoneError('Enter your phone number.');
  const e164 = `+${cc}${national}`;
  if (e164.length < 9 || e164.length > 16) throw new InvalidPhoneError('That phone number looks too short or too long.');
  return e164;
}

export function normalizeE164(value: string): string {
  const trimmed = value.trim().replace(/[\s()\-.]/g, '');
  if (!/^\+[1-9]\d{6,14}$/.test(trimmed)) throw new InvalidPhoneError();
  return trimmed;
}

/** Digits only, for comparison: drop "+", spaces and the "00" prefix. */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, '').replace(/^0+/, '');
}

/** "+1 415 555 0123" -> "+1 415 ••• 0123" for logs and messages. */
export function maskPhone(e164: string): string {
  if (e164.length < 6) return e164;
  return `${e164.slice(0, e164.length - 4).replace(/\d(?=\d{2})/g, '•')}${e164.slice(-4)}`;
}
