import { z } from 'zod';

const protocolSchema = z.enum(['auto', 'smb2', 'smb3']);

const sourceFields = {
  basePath: z.string().trim().max(2048).optional(),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9._-]+$/, 'Must be a hostname or IPv4 address.'),
  name: z.string().trim().min(1).max(200),
  password: z.string().max(4096).optional(),
  port: z.number().int().min(1).max(65_535).optional(),
  protocol: protocolSchema.optional(),
  share: z.string().trim().min(1).max(255),
  username: z.string().trim().min(1).max(255),
};

export const nasSourceCreateInputSchema = z.object({
  ...sourceFields,
  password: z.string().min(1).max(4096),
});

export const nasSourceUpdateInputSchema = z.object(sourceFields);
export const nasSourceIdInputSchema = z.object({ id: z.string().trim().min(1) });

export const nasSourceTestInputSchema = z.object({
  draft: nasSourceCreateInputSchema.partial().optional(),
  id: z.string().trim().min(1).optional(),
});

export const nasSourceDirectoriesInputSchema = z.object({
  draft: nasSourceCreateInputSchema.partial().optional(),
  path: z.string().max(2048).optional(),
  sourceId: z.string().trim().min(1).optional(),
});
