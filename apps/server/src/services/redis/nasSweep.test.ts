import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { nasSweep } from './nasSweep';

const getRedisServiceClient = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ getRedisServiceClient }));

let domain: typeof nasSweep;
const store = new Map<string, number>();
const redis = {
  set: vi.fn(async (key: string, _value: string, options: { nx: boolean; px: number }) => {
    const expiresAt = store.get(key) ?? 0;
    if (options.nx && expiresAt > Date.now()) return null;
    store.set(key, Date.now() + options.px);
    return 'OK';
  }),
};

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T10:00:00.000Z'));
  store.clear();
  redis.set.mockImplementation(async (key, _value, options) => {
    const expiresAt = store.get(key) ?? 0;
    if (options.nx && expiresAt > Date.now()) return null;
    store.set(key, Date.now() + options.px);
    return 'OK';
  });
  getRedisServiceClient.mockResolvedValue(redis);
  ({ nasSweep: domain } = await import('./nasSweep'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('NAS sweep Redis slot', () => {
  it('claims one 60-second slot and reopens exactly at expiry', async () => {
    await expect(domain.claimSweep()).resolves.toBe(true);
    await expect(domain.claimSweep()).resolves.toBe(false);
    expect(getRedisServiceClient).toHaveBeenCalledWith('nasSweep');
    expect(redis.set).toHaveBeenCalledWith('sweep:v1:slot', '1', { nx: true, px: 60_000 });

    vi.advanceTimersByTime(59_999);
    await expect(domain.claimSweep()).resolves.toBe(false);
    vi.advanceTimersByTime(1);
    await expect(domain.claimSweep()).resolves.toBe(true);
  });
});
