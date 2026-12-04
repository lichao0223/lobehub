import { afterEach, describe, expect, it, vi } from 'vitest';

import { installRandomUUID } from './randomUUID';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** What a browser exposes on `http://` + non-localhost: no `randomUUID`. */
const stubInsecureContext = () => {
  vi.stubGlobal('crypto', {
    getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
  });
};

describe('installRandomUUID', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds crypto.randomUUID in a non-secure context', () => {
    stubInsecureContext();
    expect(globalThis.crypto.randomUUID).toBeUndefined();

    installRandomUUID();

    expect(typeof globalThis.crypto.randomUUID).toBe('function');
    expect(globalThis.crypto.randomUUID()).toMatch(UUID_V4);
  });

  it('returns unique ids', () => {
    stubInsecureContext();
    installRandomUUID();

    const ids = Array.from({ length: 1000 }, () => globalThis.crypto.randomUUID());

    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(UUID_V4));
  });

  it('keeps the native implementation', () => {
    const native = () => 'native-sentinel';
    vi.stubGlobal('crypto', {
      getRandomValues: globalThis.crypto.getRandomValues,
      randomUUID: native,
    });

    installRandomUUID();

    expect(globalThis.crypto.randomUUID()).toBe('native-sentinel');
  });
});
