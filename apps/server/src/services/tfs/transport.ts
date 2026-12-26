import { spawn } from 'node:child_process';

import type { TfsCredentials } from '@lobechat/types';
import { normalizeTfsCollection } from '@lobechat/utils/tfs';

const MAX_EXCERPT = 800;

const CODE_BY_STATUS: Record<number, string> = {
  401: 'TFS_AUTH_FAILED',
  403: 'TFS_FORBIDDEN',
  404: 'TFS_NOT_FOUND',
};

/**
 * The response body is TFS's own JSON error and holds the real reason (`TF401320`,
 * `RuleValidationErrors`), so it rides along — minus control characters and the
 * collection URL, which a TFS error may echo back.
 */
/**
 * IIS answers some rejections (an over-long query string, for one) with its own
 * HTML error page instead of TFS JSON. Collapse it to one line: 800 chars of
 * gb2312 markup tell neither the model nor the user what to do.
 */
const htmlError = (body: Buffer): string | undefined => {
  const head = body.subarray(0, 512).toString('latin1');
  if (!/^\s*(?:<!DOCTYPE html|<html)/i.test(head)) return undefined;
  const charset = /charset=([\w-]+)/i.exec(head)?.[1] ?? 'utf8';
  let text: string;
  try {
    text = new TextDecoder(charset).decode(body);
  } catch {
    text = body.toString('utf8');
  }
  const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1]?.replaceAll(/\s+/g, ' ').trim();
  return `HTML error page${title ? `: ${title}` : ''} (not a TFS JSON error)`;
};

const excerpt = (body: Buffer, base: string): string => {
  const html = htmlError(body);
  if (html) return html;
  // eslint-disable-next-line no-control-regex -- control characters must not reach a tool result
  const cleaned = body.toString('utf8').replaceAll(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
  return cleaned
    .replaceAll(base, '<collection>')
    .replaceAll(new URL(base).origin, '<collection>')
    .trim()
    .slice(0, MAX_EXCERPT);
};

export class TfsRequestError extends Error {
  constructor(
    readonly status: number,
    readonly detail = '',
  ) {
    // Only a real status code is worth showing; an unparsable one stays plain.
    const http = Number.isInteger(status) ? ` (HTTP ${status})` : '';
    super(`${CODE_BY_STATUS[status] ?? 'TFS_REQUEST_FAILED'}${http}${detail && `: ${detail}`}`);
  }
}

/**
 * Fixed collection, no redirects, bounded output, and credentials over stdin (never argv).
 * `write` turns the same call into a POST; the body travels in the curl config, next
 * to the credential, so a title with quotes, backslashes or newlines cannot reach argv.
 */
export const requestTfs = async (
  collection: string,
  credentials: TfsCredentials,
  path: string,
  query: Record<string, string | undefined> = {},
  accept = 'application/json',
  write?: { body: string; contentType: string },
): Promise<{ body: Buffer; continuation?: string }> => {
  const base = normalizeTfsCollection(collection);
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#'))
    throw new Error('Invalid TFS API path');
  const url = new URL(base + path);
  if (!url.href.startsWith(base + '/') || url.origin !== new URL(base).origin)
    throw new Error('Invalid TFS API path');
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) url.searchParams.set(key, value);
  const auth =
    credentials.authType === 'pat'
      ? `:${credentials.secret}`
      : `${credentials.username}:${credentials.secret}`;
  if ([...auth].some((char) => char.codePointAt(0)! < 32))
    throw new Error('Invalid TFS credentials');
  return new Promise((resolve, reject) => {
    const child = spawn(
      'curl',
      [
        '--disable',
        '--globoff',
        '--config',
        '-',
        credentials.authType === 'ntlm' ? '--ntlm' : '--basic',
        '--silent',
        '--show-error',
        '--connect-timeout',
        '5',
        '--max-time',
        '30',
        '--max-filesize',
        '16777216',
        '--proto',
        '=http,https',
        '--header',
        `Accept: ${accept}`,
        ...(write ? ['--request', 'POST', '--header', `Content-Type: ${write.contentType}`] : []),
        '--include',
        url.href,
      ],
      { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    let finished = false;
    const timer = setTimeout(() => fail(), 35_000);
    const fail = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        child.kill();
        reject(new Error('TFS_TRANSPORT_FAILED'));
      }
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    // stderr and process errors can contain URLs; never return the raw curl error.
    child.stderr.resume();
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 17 * 1024 * 1024) fail();
      else chunks.push(chunk);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (finished) return;
      if (code !== 0) {
        fail();
        return;
      }
      finished = true;
      try {
        const raw = Buffer.concat(chunks);
        let offset = 0;
        let status = 0;
        let header = '';
        // NTLM and HTTP proxies may prepend intermediate 401/CONNECT header blocks.
        do {
          const end = raw.indexOf('\r\n\r\n', offset);
          if (end < 0) throw new Error('TFS_TRANSPORT_FAILED');
          header = raw.subarray(offset, end).toString('utf8');
          status = Number(/^HTTP\/\S+\s+(\d+)/.exec(header)?.[1]);
          offset = end + 4;
        } while (raw.subarray(offset, offset + 5).toString() === 'HTTP/');
        if (!Number.isInteger(status) || status < 200 || status >= 300)
          throw new TfsRequestError(status, excerpt(raw.subarray(offset), base));
        resolve({
          body: raw.subarray(offset),
          continuation: /^x-ms-continuationtoken:\s*(.+)$/im.exec(header)?.[1].trim(),
        });
      } catch (error) {
        reject(error);
      }
    });
    // Body stays off argv: a title can carry quotes, backslashes or newlines, which
    // curl's double-quoted config syntax round-trips exactly (JSON escaping == curl's).
    child.stdin.end(
      `user = ${JSON.stringify(auth)}\n` +
        (write ? `data-binary = ${JSON.stringify(write.body)}\n` : ''),
    );
  });
};
