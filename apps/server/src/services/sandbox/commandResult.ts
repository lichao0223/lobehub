import type { SandboxCallToolResult } from '@lobechat/builtin-tool-cloud-sandbox';

import type { SandboxCommandResult } from './types';

export const normalizeSandboxCommandResult = (
  result: SandboxCallToolResult,
): SandboxCommandResult => {
  const sessionState = result.sessionExpiredAndRecreated
    ? { sessionExpiredAndRecreated: true }
    : {};
  if (!result.success) {
    return {
      ...sessionState,
      exitCode: 1,
      output: '',
      stderr: result.error?.message || 'Command execution failed',
      success: false,
    };
  }

  const raw = result.result || {};
  const rawExitCode = raw.exitCode ?? raw.exit_code;
  const reportedExitCode = typeof rawExitCode === 'number' ? rawExitCode : undefined;
  // A command that outlived the provider's wait (or a poll that caught it mid-run)
  // has no exit code yet. Reporting it as exit 0 would claim it finished.
  const running = raw.running === true || (raw.running !== false && reportedExitCode === undefined);
  const output = String(raw.stdout || raw.output || '');
  const stderr = raw.stderr === undefined ? undefined : String(raw.stderr);
  const success =
    typeof raw.success === 'boolean' ? raw.success : running || reportedExitCode === 0;
  const exitCode = running ? undefined : (reportedExitCode ?? (success ? 0 : 1));
  const shellId =
    typeof raw.commandId === 'string'
      ? raw.commandId
      : typeof raw.shell_id === 'string'
        ? raw.shell_id
        : undefined;

  return {
    ...sessionState,
    ...(exitCode !== undefined && { exitCode }),
    output,
    ...(running && shellId && { shellId }),
    stderr,
    success,
  };
};
