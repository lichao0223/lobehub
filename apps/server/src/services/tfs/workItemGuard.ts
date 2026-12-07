import { z } from 'zod';

/** WIQL is sent as a GET query string, so it stays well below URL length limits. */
export const WIQL_MAX_LENGTH = 4000;

export const hasControlCharacter = (value: string) =>
  [...value].some((char) => char.codePointAt(0)! < 32);

/** One TFS path segment: project, repository or branch name. Shared by the TFS router and WIQL builders. */
export const tfsSegment = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(
    (s) =>
      !s.includes('\\') && !s.includes('/') && !hasControlCharacter(s) && !['.', '..'].includes(s),
  );

/**
 * Callers never send raw WIQL, and the server-built query still has to pass this guard:
 * single SELECT statement, no comment or statement separators, bounded length.
 */
export const assertWiql = (wiql: string) => {
  const query = wiql.trimStart();
  if (
    !/^select\b/i.test(query) ||
    query.includes(';') ||
    query.includes('--') ||
    query.includes('/*') ||
    wiql.length > WIQL_MAX_LENGTH
  )
    throw new Error('WIQL_REJECTED');
};
