import { ADMIN_NETWORK_PROXY_PROTOCOLS } from '@lobechat/types';
import { z } from 'zod';

/**
 * Wire schemas for the global git proxy (CUST-026).
 *
 * The address rules live here and in `networkProxyUrl.ts`, which the service
 * uses as the authority; this is the shape that stops a malformed payload
 * before it reaches the service. Both are deliberately the same rules: a schema
 * that accepted what the service rejects would surface as a 500 instead of a
 * field error.
 */

const protocolSchema = z.enum(ADMIN_NETWORK_PROXY_PROTOCOLS);

/**
 * A hostname or an IP literal, never a URL.
 *
 * `URL` would happily parse `socks5h://a/b:1080` into a host of `a` and a path
 * of `/b:1080`, so the value pasted into the form is checked as a bare host
 * here rather than trusted to parse later.
 */
const hostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .refine((value) => /^[a-z0-9._-]+$/i.test(value) || /^\[[0-9a-f:.]+\]$/i.test(value), {
    message: 'Must be a hostname or an IP address, without a scheme or a path',
  });

const portSchema = z.number().int().min(1).max(65_535);

/**
 * `NO_PROXY`, comma separated. Bounded rather than validated entry by entry:
 * git also accepts CIDR blocks and `*`, and rejecting those would make the
 * field stricter than the thing it configures.
 */
const noProxySchema = z.string().trim().max(1024);

export const networkProxyUpdateInputSchema = z
  .object({
    /** Deletes the stored username and password; ignores `username` / `password`. */
    clearCredential: z.boolean().optional(),
    enabled: z.boolean(),
    /** Row version the admin read; omit to write without the optimistic lock. */
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
    host: hostSchema,
    noProxy: noProxySchema.optional(),
    password: z.string().max(1024).optional(),
    port: portSchema,
    protocol: protocolSchema,
    username: z.string().trim().max(128).optional(),
  })
  .refine(
    (value) =>
      value.clearCredential !== true ||
      (value.password === undefined && value.username === undefined),
    { message: 'Do not send a credential and clear it in the same request' },
  );

/**
 * Probe input: every field optional, so an unsaved form can override just the
 * part the admin is editing and the rest comes from the stored config.
 */
export const networkProxyTestInputSchema = z.object({
  host: hostSchema.optional(),
  /** Plaintext for this probe only; never stored. */
  password: z.string().max(1024).optional(),
  port: portSchema.optional(),
  protocol: protocolSchema.optional(),
  username: z.string().trim().max(128).optional(),
});
