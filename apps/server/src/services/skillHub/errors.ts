export type SkillHubErrorCode =
  /** No SKILLHUB_* env configured: the feature is off on this deployment. */
  | 'NOT_CONFIGURED'
  | 'NOT_FOUND'
  /** The registry answered, but not with 2xx, or was unreachable / timed out. */
  | 'UPSTREAM_ERROR'
  /** The registry answered 2xx with a payload that does not have the expected shape. */
  | 'INVALID_RESPONSE'
  /** A skill package exceeds the install bounds (file count / per-file / total size). */
  | 'LIMIT_EXCEEDED';

export class SkillHubError extends Error {
  constructor(
    message: string,
    readonly code: SkillHubErrorCode,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SkillHubError';
  }
}
