import { describe, expect, it } from 'vitest';

import { normalizeSandboxCommandResult } from './commandResult';

describe('normalizeSandboxCommandResult', () => {
  it('preserves recreation when the command fails inside a successful response', async () => {
    expect(
      normalizeSandboxCommandResult({
        result: { exitCode: 1, stderr: 'missing input file', stdout: '' },
        sessionExpiredAndRecreated: true,
        success: true,
      }),
    ).toEqual({
      exitCode: 1,
      output: '',
      sessionExpiredAndRecreated: true,
      stderr: 'missing input file',
      success: false,
    });
  });

  it.each([undefined, false])('does not report recreation for flag %s', async (flag) => {
    expect(
      normalizeSandboxCommandResult({
        result: { exitCode: 0, stdout: 'output' },
        sessionExpiredAndRecreated: flag,
        success: true,
      }),
    ).toEqual({ exitCode: 0, output: 'output', stderr: undefined, success: true });
  });

  it.each([true, false])('preserves recreation when transport success is %s', async (success) => {
    expect(
      normalizeSandboxCommandResult({
        error: success ? undefined : { message: 'missing file' },
        result: { exitCode: 0, stdout: 'output' },
        sessionExpiredAndRecreated: true,
        success,
      }),
    ).toMatchObject({ sessionExpiredAndRecreated: true, success });
  });
});

describe('normalizeSandboxCommandResult while a command is running', () => {
  it('reports a command without an exit code as still running with its handle', async () => {
    expect(
      normalizeSandboxCommandResult({
        result: { commandId: 'cmd-1', stdout: 'partial' },
        success: true,
      }),
    ).toEqual({ output: 'partial', shellId: 'cmd-1', stderr: undefined, success: true });
  });

  it('keeps a poll that is still running from reading as exit 0', async () => {
    const result = normalizeSandboxCommandResult({
      result: { output: 'step 1', running: true, success: true },
      success: true,
    });

    expect(result.exitCode).toBeUndefined();
    expect(result.success).toBe(true);
  });

  it('treats a finished poll without an exit code as completed', async () => {
    expect(
      normalizeSandboxCommandResult({
        result: { output: 'done', running: false, success: true },
        success: true,
      }),
    ).toMatchObject({ exitCode: 0, output: 'done', success: true });
  });
});
