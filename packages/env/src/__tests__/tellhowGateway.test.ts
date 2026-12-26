// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveTellhowGateway, TELLHOW_GATEWAY_PATHS } from '../tellhowGateway';

describe('resolveTellhowGateway', () => {
  it.each([undefined, '', '   ', '\t'])('treats %j as not configured', (value) => {
    expect(resolveTellhowGateway(value)).toEqual({});
  });

  it('derives every gateway URL from the base', () => {
    expect(resolveTellhowGateway('http://192.168.63.22:9999')).toEqual({
      baseUrl: 'http://192.168.63.22:9999',
      digitalEmployeeBaseUrl: 'http://192.168.63.22:9999/dev-platform/dev/de/digital-employees',
      ssoTicketCreateUrl: 'http://192.168.63.22:9999/auth/sso/ticket/create',
      ssoTicketExchangeUrl: 'http://192.168.63.22:9999/auth/sso/ticket/exchange',
    });
  });

  it.each(['http://192.168.63.22:9999/', 'http://192.168.63.22:9999///'])(
    'strips trailing slashes from %j so paths never double up',
    (value) => {
      const gateway = resolveTellhowGateway(value);

      expect(gateway.baseUrl).toBe('http://192.168.63.22:9999');
      expect(gateway.ssoTicketExchangeUrl).toBe(
        'http://192.168.63.22:9999/auth/sso/ticket/exchange',
      );
      expect(gateway.digitalEmployeeBaseUrl).toBe(
        'http://192.168.63.22:9999/dev-platform/dev/de/digital-employees',
      );
    },
  );

  it('trims surrounding whitespace, as pasted from an env file', () => {
    expect(resolveTellhowGateway('  https://tellhow.example.com/gateway/  ').baseUrl).toBe(
      'https://tellhow.example.com/gateway',
    );
  });

  it('keeps a gateway mounted on a sub path', () => {
    expect(resolveTellhowGateway('https://tellhow.example.com/gw').ssoTicketCreateUrl).toBe(
      'https://tellhow.example.com/gw/auth/sso/ticket/create',
    );
  });

  it('keeps the published paths as the single source for every consumer', () => {
    expect(TELLHOW_GATEWAY_PATHS).toEqual({
      digitalEmployees: '/dev-platform/dev/de/digital-employees',
      ssoTicketCreate: '/auth/sso/ticket/create',
      ssoTicketExchange: '/auth/sso/ticket/exchange',
    });
  });
});

describe('tellhowGateway', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('derives from TELLHOW_GATEWAY_URL at import time', async () => {
    vi.resetModules();
    vi.stubEnv('TELLHOW_GATEWAY_URL', 'http://192.168.63.22:9999/');

    const { tellhowGateway } = await import('../tellhowGateway');

    expect(tellhowGateway.ssoTicketExchangeUrl).toBe(
      'http://192.168.63.22:9999/auth/sso/ticket/exchange',
    );
    expect(tellhowGateway.ssoTicketCreateUrl).toBe(
      'http://192.168.63.22:9999/auth/sso/ticket/create',
    );
  });

  it('is empty when TELLHOW_GATEWAY_URL is blank, without throwing at import time', async () => {
    vi.resetModules();
    vi.stubEnv('TELLHOW_GATEWAY_URL', '');

    const { tellhowGateway } = await import('../tellhowGateway');

    expect(tellhowGateway).toEqual({});
  });
});
