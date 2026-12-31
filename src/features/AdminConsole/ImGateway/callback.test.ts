import type { AdminConsoleImGatewayCallbackStatus } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import {
  callbackDeliveryView,
  callbackSecretBytes,
  describeCallbackForm,
  formatDeliveryTime,
  formatNextAttempt,
  isCallbackKeyId,
  isCallbackSecret,
  isCallbackUrl,
  toCallbackDraft,
} from './callback';

const secret = Buffer.alloc(32, 3).toString('base64url');
const status: AdminConsoleImGatewayCallbackStatus = {
  configured: true,
  keyId: 'demo-k1',
  lastDelivery: null,
  maskedSecret: '••••••••••••••••n7Qk',
  url: 'http://192.168.63.55:7777/api/im/v2/hub/callback',
};

describe('isCallbackUrl', () => {
  it('accepts an http or https URL with a host', () => {
    expect(isCallbackUrl('http://192.168.63.55:7777/api/im/v2/hub/callback')).toBe(true);
    expect(isCallbackUrl('  https://im.example.com/hub/callback  ')).toBe(true);
  });

  it.each(['', '192.168.63.55:7777/api/im/v2/hub/callback', 'ftp://host/callback', 'http://'])(
    'rejects %s',
    (value) => {
      expect(isCallbackUrl(value)).toBe(false);
    },
  );
});

describe('isCallbackKeyId', () => {
  it('accepts 1–64 letters, digits, underscore or hyphen', () => {
    expect(isCallbackKeyId('demo-k1')).toBe(true);
    expect(isCallbackKeyId('A_b-9')).toBe(true);
    expect(isCallbackKeyId('a'.repeat(64))).toBe(true);
  });

  it.each(['', 'demo key 1', 'demo.k1', 'a'.repeat(65)])('rejects %s', (value) => {
    expect(isCallbackKeyId(value)).toBe(false);
  });
});

describe('callbackSecretBytes', () => {
  it('counts the decoded bytes of a canonical unpadded base64url string', () => {
    expect(callbackSecretBytes('demo-secret-2026')).toBe(12);
    expect(callbackSecretBytes(secret)).toBe(32);
    expect(isCallbackSecret(secret)).toBe(true);
    expect(isCallbackSecret('demo-secret-2026')).toBe(false);
    expect(isCallbackSecret(Buffer.alloc(31, 1).toString('base64url'))).toBe(false);
  });

  it('rejects anything that is not canonical base64url', () => {
    expect(callbackSecretBytes('not base64url at all!')).toBeNull();
    expect(callbackSecretBytes('AB')).toBeNull();
    expect(callbackSecretBytes('')).toBeNull();
  });
});

describe('describeCallbackForm', () => {
  it('shows no error on an untouched empty form and refuses to save it', () => {
    const empty: AdminConsoleImGatewayCallbackStatus = {
      configured: false,
      keyId: null,
      lastDelivery: null,
      maskedSecret: null,
      url: null,
    };
    const form = describeCallbackForm(toCallbackDraft(empty), empty);

    expect(form).toMatchObject({ dirty: false, editingSecret: true, issues: {}, valid: false });
  });

  it('surfaces the three field errors once a save is attempted on the empty form', () => {
    const empty: AdminConsoleImGatewayCallbackStatus = {
      configured: false,
      keyId: null,
      lastDelivery: null,
      maskedSecret: null,
      url: null,
    };
    const form = describeCallbackForm(toCallbackDraft(empty), empty, true);

    expect(form.issues.url).toEqual({ kind: 'url' });
    expect(form.issues.keyId).toEqual({ kind: 'keyId' });
    expect(form.issues.secret).toEqual({ kind: 'secretRequired' });
  });

  it('is clean and valid when configured and untouched', () => {
    const form = describeCallbackForm(toCallbackDraft(status), status);

    expect(form).toMatchObject({ dirty: false, editingSecret: false, issues: {}, valid: true });
  });

  it('reports the three invalid edits with the design wording data', () => {
    const form = describeCallbackForm(
      {
        keyId: 'demo key 1',
        secret: 'demo-secret-2026',
        secretEditing: true,
        url: '192.168.63.55:7777/api/im/v2/hub/callback',
      },
      status,
    );

    expect(form.issues.url).toEqual({ kind: 'url' });
    expect(form.issues.keyId).toEqual({ kind: 'keyId' });
    expect(form.issues.secret).toEqual({ bytes: 12, kind: 'secretBytes' });
    expect(form.valid).toBe(false);
    expect(form.dirty).toBe(true);
  });

  it('shows an error when a configured field is cleared', () => {
    const form = describeCallbackForm({ ...toCallbackDraft(status), url: '' }, status);

    expect(form.issues.url).toEqual({ kind: 'url' });
    expect(form.dirty).toBe(true);
  });

  it('keeps the saved secret when the change input is left empty', () => {
    const form = describeCallbackForm({ ...toCallbackDraft(status), secretEditing: true }, status);

    expect(form).toMatchObject({ dirty: false, editingSecret: true, valid: true });
    expect(form.issues.secret).toBeUndefined();
  });

  it('accepts a new 32-byte secret', () => {
    const form = describeCallbackForm(
      { ...toCallbackDraft(status), secret, secretEditing: true },
      status,
    );

    expect(form).toMatchObject({ dirty: true, issues: {}, valid: true });
  });
});

describe('callbackDeliveryView', () => {
  const base = {
    attempts: 2,
    duplicate: null,
    durationMs: null,
    errorCode: null,
    httpStatus: null,
    lastAttemptAt: null,
    nextAttemptAt: null,
  };

  it('maps no row to none', () => {
    expect(callbackDeliveryView(null)).toEqual({ kind: 'none' });
  });

  it('maps a delivered row to ok', () => {
    expect(
      callbackDeliveryView({
        ...base,
        duplicate: false,
        durationMs: 312,
        httpStatus: 200,
        lastAttemptAt: '2026-12-31T08:20:08.000Z',
        state: 'delivered',
      }),
    ).toEqual({
      at: '2026-12-31T08:20:08.000Z',
      duplicate: false,
      durationMs: 312,
      httpStatus: 200,
      kind: 'ok',
    });
  });

  it('maps a pending row to retrying with the retry number and next attempt', () => {
    expect(
      callbackDeliveryView({
        ...base,
        attempts: 2,
        errorCode: 'task_pending',
        httpStatus: 503,
        nextAttemptAt: '2026-12-31T08:25:12.000Z',
        state: 'pending',
      }),
    ).toEqual({
      attempt: 2,
      errorCode: 'task_pending',
      httpStatus: 503,
      kind: 'retrying',
      nextAttemptAt: '2026-12-31T08:25:12.000Z',
    });
  });

  it('maps stopped and exhausted rows to stopped', () => {
    for (const state of ['stopped', 'exhausted'] as const) {
      expect(
        callbackDeliveryView({
          ...base,
          errorCode: 'invalid_signature',
          httpStatus: 401,
          lastAttemptAt: '2026-12-31T08:18:02.000Z',
          state,
        }),
      ).toEqual({
        at: '2026-12-31T08:18:02.000Z',
        errorCode: 'invalid_signature',
        httpStatus: 401,
        kind: 'stopped',
      });
    }
  });
});

describe('delivery time formatting', () => {
  it('formats the attempt time as MM-DD HH:mm:ss', () => {
    expect(formatDeliveryTime(new Date(2026, 11, 31, 16, 20, 8).toISOString())).toBe(
      '12-31 16:20:08',
    );
    expect(formatDeliveryTime(null)).toBe('');
  });

  it('drops the date for a retry later today and keeps it across days', () => {
    const now = new Date(2026, 11, 31, 16, 20, 0);

    expect(formatNextAttempt(new Date(2026, 11, 31, 16, 25, 12).toISOString(), now)).toBe(
      '16:25:12',
    );
    expect(formatNextAttempt(new Date(2027, 0, 1, 4, 20, 0).toISOString(), now)).toBe(
      '01-01 04:20:00',
    );
    expect(formatNextAttempt(null, now)).toBe('');
  });
});
