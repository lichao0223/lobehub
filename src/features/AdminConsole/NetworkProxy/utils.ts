import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

import { normalizeDayjsLocale } from '@/utils/dayjsLocale';

import type { NetworkProxyConfig, NetworkProxyProtocol, NetworkProxyUpdate } from './service';

dayjs.extend(relativeTime);

export const DEFAULT_NO_PROXY = 'localhost,127.0.0.1';

export const formatSavedAt = (value: string | null) =>
  value ? dayjs(value).format('MM-DD HH:mm') : '';

/** "5 minutes ago", localised with the page language. */
export const formatRelativeTime = (value: string | null, locale?: string) => {
  if (!value) return '';
  const date = dayjs(value);
  if (!date.isValid()) return '';

  return (locale ? date.locale(normalizeDayjsLocale(locale)) : date).fromNow();
};

/** The form draft. The credential inputs always start empty: the saved pair is never read back. */
export interface NetworkProxyDraft {
  /** The admin asked to replace the saved credential. */
  credentialEditing: boolean;
  enabled: boolean;
  host: string;
  noProxy: string;
  /** Plaintext the admin is typing; never seeded from the server. */
  password: string;
  /** Kept as a string so a half-typed or empty port stays editable. */
  port: string;
  protocol: NetworkProxyProtocol;
  username: string;
}

export const toDraft = (config: NetworkProxyConfig): NetworkProxyDraft => ({
  credentialEditing: false,
  enabled: config.enabled,
  host: config.host,
  noProxy: config.noProxy || DEFAULT_NO_PROXY,
  password: '',
  port: config.port ? String(config.port) : '',
  protocol: config.protocol,
  username: '',
});

export const parsePort = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  const port = Number(trimmed);

  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : undefined;
};

/** Host and port are what a probe needs; every other field has a usable default. */
export const isDraftConfigured = (draft: NetworkProxyDraft) =>
  draft.host.trim().length > 0 && parsePort(draft.port) !== undefined;

/**
 * The `http.proxy` value git receives. The saved credential is rendered as
 * `***:***` — the password is not recoverable from this page at all.
 */
export const buildProxyUrl = (
  draft: NetworkProxyDraft,
  credentialConfigured: boolean,
): string | undefined => {
  const port = parsePort(draft.port);
  const host = draft.host.trim();
  if (!host || port === undefined) return undefined;

  return `${draft.protocol}://${credentialConfigured ? '***:***@' : ''}${host}:${port}`;
};

export type NetworkProxyDraftIssue = 'address' | 'credential';

export type NetworkProxyUpdateResult =
  | { issue: NetworkProxyDraftIssue; update?: undefined }
  | { issue?: undefined; update: NetworkProxyUpdate };

/**
 * Form → wire. The username only travels with a new password: the server keeps
 * the stored pair unless it receives both halves.
 */
export const toUpdate = (draft: NetworkProxyDraft): NetworkProxyUpdateResult => {
  const port = parsePort(draft.port);
  const host = draft.host.trim();
  if (!host || port === undefined) return { issue: 'address' };

  if (draft.username.trim() && !draft.password) return { issue: 'credential' };

  return {
    update: {
      enabled: draft.enabled,
      host,
      noProxy: draft.noProxy.trim(),
      password: draft.password || undefined,
      port,
      protocol: draft.protocol,
      username: draft.password ? draft.username.trim() || undefined : undefined,
    },
  };
};
