/**
 * `crypto.randomUUID` is declared `[SecureContext]` in WebIDL, so the browser
 * does not expose it on a plain-http origin. A self-hosted deployment served at
 * `http://192.168.14.51:3210` therefore throws `TypeError: crypto.randomUUID is
 * not a function` the first time an intervention card builds an id. Same
 * reasoning as `src/features/SettingsSearch/analytics.ts`, which keeps a
 * non-`randomUUID` id source for exactly this deployment.
 *
 * `crypto.getRandomValues` has no secure-context requirement, so a v4 UUID can
 * be assembled from it and installed onto `crypto` once at boot instead of
 * touching the ~20 call sites that use `randomUUID`.
 */
export const randomUUIDV4 = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));

  // RFC 4122 §4.4: version 4, variant 10xx.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * Fill in `crypto.randomUUID` when the browser withheld it (non-secure context).
 * Called from `src/initialize.ts` before any business module loads. A native
 * implementation is never replaced.
 */
export const installRandomUUID = (): void => {
  // Typed optional: the DOM lib always declares `randomUUID`, and only the
  // runtime decides whether the browser exposed it.
  const target = globalThis.crypto as undefined | { randomUUID?: () => string };
  if (!target || typeof target.randomUUID === 'function') return;

  Object.defineProperty(target, 'randomUUID', {
    configurable: true,
    value: randomUUIDV4,
    writable: true,
  });
};
