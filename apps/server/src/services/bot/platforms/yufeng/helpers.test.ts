import { describe, expect, it } from 'vitest';

import { deriveYufengWebhookSecret, verifyYufengSecretToken } from './helpers';

describe('deriveYufengWebhookSecret', () => {
  it('returns a 43-char base64url string (v6 口令规格)', () => {
    const secret = deriveYufengWebhookSecret('bot-token-1', 'server-key');
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('is deterministic per (serverKey, botToken) pair', () => {
    expect(deriveYufengWebhookSecret('tok', 'k1')).toBe(deriveYufengWebhookSecret('tok', 'k1'));
    expect(deriveYufengWebhookSecret('tok', 'k1')).not.toBe(deriveYufengWebhookSecret('tok', 'k2'));
    expect(deriveYufengWebhookSecret('tok', 'k1')).not.toBe(
      deriveYufengWebhookSecret('tok2', 'k1'),
    );
  });
});

describe('verifyYufengSecretToken (timing-safe compare)', () => {
  const expected = deriveYufengWebhookSecret('bot-token-1', 'server-key');

  it('accepts the derived secret', () => {
    expect(verifyYufengSecretToken(expected, expected)).toBe(true);
  });

  it('rejects a wrong secret and a missing header', () => {
    expect(verifyYufengSecretToken('A'.repeat(43), expected)).toBe(false);
    expect(verifyYufengSecretToken(null, expected)).toBe(false);
    expect(verifyYufengSecretToken(undefined, expected)).toBe(false);
    expect(verifyYufengSecretToken('', expected)).toBe(false);
  });

  it('rejects secrets of different length without throwing', () => {
    expect(verifyYufengSecretToken('short', expected)).toBe(false);
  });
});
