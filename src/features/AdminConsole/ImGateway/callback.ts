import type {
  AdminConsoleImGatewayCallbackDelivery,
  AdminConsoleImGatewayCallbackStatus,
} from '@lobechat/types';
import { IM_CALLBACK_MAX_RETRIES } from '@lobechat/types';
import dayjs from 'dayjs';

/**
 * The callback card's client-side rules.
 *
 * These mirror the server's authority (`business-server/adminConsole/imGateway.ts`)
 * so a bad value shows its error before a request is made; the server still
 * validates every write.
 */

const CALLBACK_URL_MAX = 2048;
const CALLBACK_KEY_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `http://` or `https://` with a host — the Hub posts here and refuses redirects. */
export const isCallbackUrl = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > CALLBACK_URL_MAX) return false;

  try {
    const url = new URL(trimmed);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !!url.hostname;
  } catch {
    return false;
  }
};

/** `X-Hub-Key-Id`: 1–64 letters, digits, `_` or `-`. */
export const isCallbackKeyId = (value: string): boolean => CALLBACK_KEY_ID.test(value.trim());

/**
 * Decoded byte length of a canonical base64url string without padding, or null
 * when the value is not one. The protocol requires at least 32 decoded bytes.
 */
export const callbackSecretBytes = (value: string): number | null => {
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;

  try {
    const padded = trimmed
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(trimmed.length / 4) * 4, '=');
    const binary = atob(padded);
    const canonical = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    return canonical === trimmed ? binary.length : null;
  } catch {
    return null;
  }
};

/** Base64URL without padding, ≥ 32 bytes decoded. */
export const isCallbackSecret = (value: string) => (callbackSecretBytes(value) ?? 0) >= 32;

/** The form draft. `secret` is plaintext the admin types and is never seeded from the server. */
export interface CallbackDraft {
  keyId: string;
  secret: string;
  /** The admin asked to replace the saved secret. */
  secretEditing: boolean;
  url: string;
}

export const toCallbackDraft = (status: AdminConsoleImGatewayCallbackStatus): CallbackDraft => ({
  keyId: status.keyId ?? '',
  secret: '',
  secretEditing: !status.maskedSecret,
  url: status.url ?? '',
});

export type CallbackIssue =
  | { kind: 'keyId' }
  | { bytes: number; kind: 'secretBytes' }
  | { kind: 'secretChars' }
  | { kind: 'secretRequired' }
  | { kind: 'url' };

export interface CallbackForm {
  /** Something was edited, even if the edit is invalid: the Save button stays enabled. */
  dirty: boolean;
  /** The secret input is shown: no saved secret, or the admin chose to change it. */
  editingSecret: boolean;
  /** Issues to render per field; an empty, untouched field shows no error. */
  issues: Partial<Record<'keyId' | 'secret' | 'url', CallbackIssue>>;
  valid: boolean;
}

/**
 * What the card should paint. `attempted` is set by a Save click that failed
 * validation, which surfaces the error of a field that is still empty.
 */
export const describeCallbackForm = (
  draft: CallbackDraft,
  status: AdminConsoleImGatewayCallbackStatus,
  attempted = false,
): CallbackForm => {
  const hasSavedSecret = Boolean(status.maskedSecret);
  const editingSecret = !hasSavedSecret || draft.secretEditing;
  const url = draft.url.trim();
  const keyId = draft.keyId.trim();
  const secret = draft.secret.trim();

  const urlDirty = url !== (status.url ?? '');
  const keyIdDirty = keyId !== (status.keyId ?? '');
  const dirty = urlDirty || keyIdDirty || (editingSecret && secret !== '');

  const urlIssue: CallbackIssue | undefined = isCallbackUrl(url) ? undefined : { kind: 'url' };
  const keyIdIssue: CallbackIssue | undefined = isCallbackKeyId(keyId)
    ? undefined
    : { kind: 'keyId' };

  let secretIssue: CallbackIssue | undefined;
  if (editingSecret) {
    if (secret) {
      const bytes = callbackSecretBytes(secret);
      secretIssue =
        bytes === null
          ? { kind: 'secretChars' }
          : bytes < 32
            ? { bytes, kind: 'secretBytes' }
            : undefined;
    } else if (!hasSavedSecret) {
      secretIssue = { kind: 'secretRequired' };
    }
  }

  const visible = (issue: CallbackIssue | undefined, value: string, changed: boolean) =>
    issue && (value !== '' || changed || attempted) ? issue : undefined;

  return {
    dirty,
    editingSecret,
    issues: {
      keyId: visible(keyIdIssue, keyId, keyIdDirty),
      secret: editingSecret && (secret !== '' || attempted) ? secretIssue : undefined,
      url: visible(urlIssue, url, urlDirty),
    },
    valid: !urlIssue && !keyIdIssue && !secretIssue,
  };
};

/** What the "last delivery" line paints, from the newest outbox row. */
export type CallbackDeliveryView =
  | { kind: 'none' }
  | {
      at: string | null;
      duplicate: boolean | null;
      durationMs: number | null;
      httpStatus: number | null;
      kind: 'ok';
    }
  | {
      attempt: number;
      errorCode: string | null;
      httpStatus: number | null;
      kind: 'retrying';
      nextAttemptAt: string | null;
    }
  | {
      at: string | null;
      errorCode: string | null;
      httpStatus: number | null;
      kind: 'stopped';
    };

export const callbackDeliveryView = (
  delivery: AdminConsoleImGatewayCallbackDelivery | null,
): CallbackDeliveryView => {
  if (!delivery) return { kind: 'none' };

  if (delivery.state === 'delivered') {
    return {
      at: delivery.lastAttemptAt,
      duplicate: delivery.duplicate,
      durationMs: delivery.durationMs,
      httpStatus: delivery.httpStatus,
      kind: 'ok',
    };
  }

  if (delivery.state === 'pending') {
    return {
      attempt: Math.min(delivery.attempts, IM_CALLBACK_MAX_RETRIES),
      errorCode: delivery.errorCode,
      httpStatus: delivery.httpStatus,
      kind: 'retrying',
      nextAttemptAt: delivery.nextAttemptAt,
    };
  }

  if (delivery.state === 'stopped' || delivery.state === 'exhausted') {
    return {
      at: delivery.lastAttemptAt,
      errorCode: delivery.errorCode,
      httpStatus: delivery.httpStatus,
      kind: 'stopped',
    };
  }

  return { kind: 'none' };
};

/** `12-31 16:20:08` — the moment of the newest attempt. */
export const formatDeliveryTime = (value: string | null): string =>
  value ? dayjs(value).format('MM-DD HH:mm:ss') : '';

/** `16:25:12` when the retry falls today, otherwise with the date in front. */
export const formatNextAttempt = (value: string | null, now: Date = new Date()): string => {
  if (!value) return '';
  const at = dayjs(value);

  return at.isSame(dayjs(now), 'day') ? at.format('HH:mm:ss') : at.format('MM-DD HH:mm:ss');
};
