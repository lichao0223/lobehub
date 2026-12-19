// @vitest-environment node
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { requestTfs, TfsRequestError } from './transport';

const credentials = { authType: 'pat' as const, secret: 'local-test-token', username: '' };
let collection: string;
let redirected = false;
const server = createServer((req, res) => {
  if (req.url?.includes('/redirect')) {
    res.writeHead(302, { location: collection + '/target' }).end();
  } else if (req.url?.includes('/target')) {
    redirected = true;
    res.end('{}');
  } else if (req.url?.includes('/denied')) {
    res.writeHead(403).end('private upstream error');
  } else if (req.url?.includes('/html-404')) {
    // What IIS answers for an over-long query string: its own gb2312 page, not TFS JSON.
    const title = Buffer.from([
      0x34, 0x30, 0x34, 0x20, 0x2d, 0x20, 0xd5, 0xd2, 0xb2, 0xbb, 0xb5, 0xbd, 0xce, 0xc4, 0xbc,
      0xfe, 0xbb, 0xf2, 0xc4, 0xbf, 0xc2, 0xbc, 0xa1, 0xa3,
    ]);
    res
      .writeHead(404, { 'content-type': 'text/html; charset=gb2312' })
      .end(
        Buffer.concat([
          Buffer.from(
            '<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=gb2312"/><title>',
          ),
          title,
          Buffer.from(
            `</title></head><body><style>body{margin:0}</style>${'x'.repeat(400)}</body></html>`,
          ),
        ]),
      );
  } else if (req.url?.includes('/broken')) {
    // What TFS actually answers for a bad create: the rule engine names the field.
    res.writeHead(500, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        message:
          'TF401320: 规则验证错误，以下字段的值无效\nRuleValidationErrors: Microsoft.VSTS.Common.Activity 不能为空',
      }),
    );
  } else if (req.url?.includes('/echo')) {
    // A TFS error may quote the request URL back; response headers are never read.
    res
      .writeHead(500, { 'set-cookie': 'session=must-not-leak' })
      .end(`failed ${collection}/_apis/wit/workitems`);
  } else {
    res.writeHead(200, { 'x-ms-continuationtoken': 'next-page' });
    res.end(JSON.stringify({ authorization: req.headers.authorization, url: req.url }));
  }
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  collection = `http://127.0.0.1:${(server.address() as AddressInfo).port}/Collection`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('TFS HTTP transport', () => {
  it('authenticates with PAT, encodes query values and exposes the continuation token', async () => {
    const result = await requestTfs(collection, credentials, '/_apis/projects', {
      name: 'a & b',
    });
    const body = JSON.parse(result.body.toString());
    expect(body.authorization).toBe(
      'Basic ' + Buffer.from(':' + credentials.secret).toString('base64'),
    );
    expect(new URL(body.url, collection).searchParams.get('name')).toBe('a & b');
    expect(result.continuation).toBe('next-page');
  });

  it('refuses redirects without forwarding the credential', async () => {
    await expect(requestTfs(collection, credentials, '/redirect')).rejects.toMatchObject({
      status: 302,
    });
    expect(redirected).toBe(false);
  });

  it('keeps TFS_FORBIDDEN for 403 and still reports the HTTP status', async () => {
    await expect(requestTfs(collection, credentials, '/denied')).rejects.toMatchObject({
      message: 'TFS_FORBIDDEN (HTTP 403): private upstream error',
      status: 403,
    });
  });

  it('carries the HTTP status and the TFS error body into the message', async () => {
    const error = await requestTfs(collection, credentials, '/broken').catch((e) => e);

    expect(error).toBeInstanceOf(TfsRequestError);
    expect(error.message).toContain('TFS_REQUEST_FAILED (HTTP 500)');
    expect(error.message).toContain('TF401320');
    expect(error.message).toContain('RuleValidationErrors');
    expect(error.message).toContain('Microsoft.VSTS.Common.Activity');
  });

  it('never echoes the collection URL or a response header', async () => {
    const error = await requestTfs(collection, credentials, '/echo').catch((e) => e);

    expect(error.message).toContain('TFS_REQUEST_FAILED (HTTP 500)');
    expect(error.message).not.toContain(collection);
    expect(error.message).not.toContain('127.0.0.1');
    expect(error.message).not.toContain('must-not-leak');
  });

  it('collapses an IIS HTML error page to one decoded line instead of its markup', async () => {
    const error = await requestTfs(collection, credentials, '/html-404').catch((e) => e);

    expect(error).toBeInstanceOf(TfsRequestError);
    expect(error.message).toBe(
      'TFS_NOT_FOUND (HTTP 404): HTML error page: 404 - 找不到文件或目录。 (not a TFS JSON error)',
    );
    expect(error.message).not.toContain('<style');
    expect(error.message).not.toContain('DOCTYPE');
  });

  it('rejects paths outside the configured collection and control characters in credentials', async () => {
    for (const path of ['//elsewhere/api', '/../outside', '/%2e%2e/outside', '/api?extra=true'])
      await expect(requestTfs(collection, credentials, path)).rejects.toThrow(
        'Invalid TFS API path',
      );
    for (const char of ['\n', '\r', '\0', '\t'])
      await expect(
        requestTfs(collection, { ...credentials, secret: 'unsafe' + char }, '/_apis/projects'),
      ).rejects.toThrow('Invalid TFS credentials');
  });
});
