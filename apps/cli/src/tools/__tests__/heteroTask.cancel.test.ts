import type * as TypesModule from '@lobechat/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTrpcClient } from '../../api/client';
import { removeTask } from '../../daemon/taskRegistry';
import { cancelHeteroTask, runHeteroTask } from '../heteroTask';

// ─── Mocks ───

const spawnMock = vi.hoisted(() => vi.fn());
const execFileSyncMock = vi.hoisted(() => vi.fn());
const fsState = vi.hoisted(() => ({ content: undefined as string | undefined }));
const notifyMutateMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const prepareSpawnMock = vi.hoisted(() => vi.fn());
const resolveRemotePlatformRuntimeMock = vi.hoisted(() => vi.fn());
const findOperationProcessGroupsMock = vi.hoisted(() => vi.fn());

vi.mock('node:child_process', () => ({
  execFileSync: execFileSyncMock,
  spawn: spawnMock,
}));

// The runner resolves every external agent through `resolveExternalAgent`; for the presets that
// is the catalog invocation plus the preset runtime these tests drive.
vi.mock('@lobechat/heterogeneous-agents/scanHost', async () => {
  const { EXTERNAL_AGENT_CONFIGS } = await vi.importActual<typeof TypesModule>('@lobechat/types');
  return {
    resolveExternalAgent: async (
      { externalAgentId, type }: { externalAgentId?: string; type: string },
      env: NodeJS.ProcessEnv,
    ) => {
      const preset = EXTERNAL_AGENT_CONFIGS.find((config) => config.type === type);
      if (!preset) return { available: false, error: `Unknown external agent: ${type}` };
      const runtime = await resolveRemotePlatformRuntimeMock(type, env);
      if (!runtime.available) return runtime;
      return { agentId: externalAgentId, available: true, invocation: preset.invocation, runtime };
    },
    resolveExternalAgentPresetRuntime: resolveRemotePlatformRuntimeMock,
  };
});

vi.mock('@lobechat/heterogeneous-agents/heteroExecProcess', () => ({
  findOperationProcessGroups: findOperationProcessGroupsMock,
}));

vi.mock('node:fs', () => ({
  default: {
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(() => {
      if (fsState.content === undefined) throw new Error('File not found');
      return fsState.content;
    }),
    writeFileSync: vi.fn((_path: string, content: string) => {
      fsState.content = content;
    }),
  },
}));

// task registry — use real implementation backed by a temporary in-memory map
const taskStore: Record<string, any> = {};
vi.mock('../../daemon/taskRegistry', () => ({
  getTask: vi.fn((id: string) => taskStore[id]),
  listTasks: vi.fn(() => Object.values(taskStore)),
  removeTask: vi.fn((id: string) => {
    delete taskStore[id];
  }),
  saveTask: vi.fn((entry: any) => {
    taskStore[entry.taskId] = entry;
  }),
}));

vi.mock('../../api/client', () => ({
  getTrpcClient: vi.fn().mockResolvedValue({
    agentNotify: {
      notify: { mutate: notifyMutateMock },
    },
  }),
}));

const getTrpcClientMock = vi.mocked(getTrpcClient);

vi.mock('../../utils/logger', () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

beforeEach(() => {
  resolveRemotePlatformRuntimeMock.mockImplementation(
    async (type: 'hermes' | 'openclaw', baseEnv: NodeJS.ProcessEnv) => ({
      available: true,
      execute: vi.fn(),
      prepareSpawn: (args: string[]) => prepareSpawnMock(type, args, baseEnv),
    }),
  );
  prepareSpawnMock.mockImplementation(
    async (type: 'hermes' | 'openclaw', args: string[], baseEnv: NodeJS.ProcessEnv) => ({
      args,
      command: `/resolved/bin/${type}`,
      env: {
        ...baseEnv,
        PATH: '/resolved/bin:/runtime/bin:/usr/bin',
      },
    }),
  );
});

// ─── Helpers ───

function resetTrpcClientMock() {
  notifyMutateMock.mockResolvedValue(undefined);
  getTrpcClientMock.mockImplementation(
    () =>
      Promise.resolve({
        agentNotify: { notify: { mutate: notifyMutateMock } },
      }) as ReturnType<typeof getTrpcClient>,
  );
}

function makeMockStream() {
  const listeners: Array<(chunk: Buffer) => void> = [];

  return {
    on: vi.fn((_event: string, cb: (chunk: Buffer) => void) => listeners.push(cb)),
    _emit: (content: string) => listeners.forEach((cb) => cb(Buffer.from(content))),
  };
}

function makeMockChild(pid = 9999) {
  const listeners: Record<string, Array<(...a: any[]) => void>> = {};
  return {
    on: vi.fn((event: string, cb: (...a: any[]) => void) => {
      (listeners[event] ??= []).push(cb);
    }),
    pid,
    stderr: makeMockStream(),
    stdout: makeMockStream(),
    unref: vi.fn(),
    _emit: (event: string, ...args: any[]) => listeners[event]?.forEach((cb) => cb(...args)),
  };
}

// ─── cancelHeteroTask: process-group kill regression ───
// When a local CLI agent (devin/claude-code/codex/…) is dispatched through
// `lh connect`, the spawned child runs in its own process group. The cancel
// handler must signal the whole group (negative PID) so the CLI wrapper, the
// ACP client, and any agent subprocesses all receive the signal — not just
// the top-level node wrapper.

describe('cancelHeteroTask (process-group kill)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(taskStore)) delete taskStore[key];
    resetTrpcClientMock();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('signals the whole process group via negative PID on Unix', async () => {
    let groupAlive = true;
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 'SIGINT') groupAlive = false;
      if (signal === 0 && !groupAlive) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return true;
    });
    // Simulate a registered local CLI agent task.
    taskStore['op-cli-cancel'] = {
      agentType: 'devin',
      operationId: 'op-cli-cancel',
      pid: 4242,
      startedAt: new Date().toISOString(),
      taskId: 'op-cli-cancel',
      topicId: 'tpc-cli',
    };

    const result = await cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-cli-cancel' });

    expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGINT');
    expect(result).toEqual({
      exited: true,
      pid: 4242,
      signal: 'SIGINT',
      taskId: 'op-cli-cancel',
    });
    killSpy.mockRestore();
  });

  it.each([
    ['antigravity', false],
    ['openclaw', true],
  ])(
    'for a %s run already gone, posts the closing notify only for platform agents',
    async (agentType, notifies) => {
      vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      });
      taskStore['op-gone'] = {
        agentType,
        operationId: 'op-gone',
        pid: 4343,
        startedAt: new Date().toISOString(),
        taskId: 'op-gone',
        topicId: 'tpc-gone',
      };

      const result = await cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-gone' });

      expect(result).toMatchObject({ exited: true, taskId: 'op-gone' });
      expect(taskStore['op-gone']).toBeUndefined();
      // A CLI run streams into its own assistant message; a notify would overwrite it.
      expect(notifyMutateMock).toHaveBeenCalledTimes(notifies ? 1 : 0);
    },
  );

  it('kills the persisted process tree with taskkill on Windows', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    let exitHandler: ((code: number) => void) | undefined;
    spawnMock.mockReturnValue({
      once: vi.fn((event: string, handler: (code: number) => void) => {
        if (event === 'exit') exitHandler = handler;
      }),
    });
    taskStore['op-windows-cancel'] = {
      agentType: 'codex',
      operationId: 'op-windows-cancel',
      pid: 4242,
      startedAt: new Date().toISOString(),
      taskId: 'op-windows-cancel',
      topicId: 'tpc-cli',
    };

    const cancellation = cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-windows-cancel' });
    await vi.waitFor(() => expect(exitHandler).toBeDefined());
    exitHandler?.(0);

    await expect(cancellation).resolves.toEqual({
      exited: true,
      pid: 4242,
      signal: 'SIGINT',
      taskId: 'op-windows-cancel',
    });
    expect(spawnMock).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  });

  it('still escalates after the wrapper exits and removes its registry entry', async () => {
    vi.useFakeTimers();
    let groupAlive = true;
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 'SIGKILL') groupAlive = false;
      if (signal === 0 && !groupAlive) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return true;
    });
    taskStore['op-cli-orphan'] = {
      agentType: 'devin',
      operationId: 'op-cli-orphan',
      pid: 4343,
      startedAt: new Date().toISOString(),
      taskId: 'op-cli-orphan',
      topicId: 'tpc-cli',
    };

    try {
      const cancellation = cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-cli-orphan' });
      await Promise.resolve();
      removeTask('op-cli-orphan');
      await vi.advanceTimersByTimeAsync(2_000);
      const result = await cancellation;

      expect(killSpy).toHaveBeenCalledWith(-4343, 'SIGINT');
      expect(killSpy).toHaveBeenCalledWith(-4343, 'SIGKILL');
      expect(result).toEqual({
        exited: true,
        pid: 4343,
        signal: 'SIGINT',
        taskId: 'op-cli-orphan',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports an unconfirmed cancellation when the group survives SIGKILL', async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    taskStore['op-cli-stuck'] = {
      agentType: 'codex',
      operationId: 'op-cli-stuck',
      pid: 4444,
      startedAt: new Date().toISOString(),
      taskId: 'op-cli-stuck',
      topicId: 'tpc-cli',
    };

    try {
      const cancellation = cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-cli-stuck' });
      await vi.advanceTimersByTimeAsync(5_100);

      await expect(cancellation).resolves.toEqual({
        exited: false,
        pid: 4444,
        signal: 'SIGINT',
        taskId: 'op-cli-stuck',
      });
      expect(killSpy).toHaveBeenCalledWith(-4444, 'SIGKILL');
    } finally {
      vi.useRealTimers();
    }
  });

  it('confirms the exit when no process for the operation is left on the device', async () => {
    findOperationProcessGroupsMock.mockResolvedValue([]);

    const result = await cancelHeteroTask({
      heteroType: 'claude-code',
      signal: 'SIGINT',
      taskId: 'op-missing',
    });

    expect(findOperationProcessGroupsMock).toHaveBeenCalledWith('op-missing');
    expect(result).toEqual({
      exited: true,
      reason: 'not_found',
      success: true,
      taskId: 'op-missing',
    });
  });

  it('terminates an orphaned wrapper the registries no longer track', async () => {
    findOperationProcessGroupsMock.mockResolvedValue([6161]);
    let groupAlive = true;
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 'SIGINT') groupAlive = false;
      if (signal === 0 && !groupAlive) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return true;
    });

    const result = await cancelHeteroTask({
      heteroType: 'claude-code',
      signal: 'SIGINT',
      taskId: 'op-orphan',
    });

    expect(killSpy).toHaveBeenCalledWith(-6161, 'SIGINT');
    expect(result).toEqual({
      exited: true,
      pids: [6161],
      reason: 'orphan_terminated',
      signal: 'SIGINT',
      success: true,
      taskId: 'op-orphan',
    });
  });

  it.each(['openclaw', 'hermes'] as const)(
    'still stops a %s group whose leader closed before a detached child',
    async (agentType) => {
      execFileSyncMock.mockReturnValue('/usr/local/bin/lh\n');
      const child = makeMockChild(7171);
      spawnMock.mockReturnValue(child);
      await runHeteroTask({
        agentType,
        operationId: `op-${agentType}-leader-closed`,
        prompt: 'hello',
        taskId: `op-${agentType}-leader-closed`,
        topicId: 'tpc-platform',
      });
      // The leader closes cleanly, but its detached tool child keeps the group alive.
      child._emit('close', 0, null);
      findOperationProcessGroupsMock.mockResolvedValue([]);
      let groupAlive = true;
      const killSpy = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
        if (signal === 'SIGINT') groupAlive = false;
        if (signal === 0 && !groupAlive) {
          throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
        }
        return true;
      });

      const result = await cancelHeteroTask({
        heteroType: agentType,
        signal: 'SIGINT',
        taskId: `op-${agentType}-leader-closed`,
      });

      expect(killSpy).toHaveBeenCalledWith(-7171, 'SIGINT');
      expect(result).toMatchObject({
        exited: true,
        pids: [7171],
        reason: 'orphan_terminated',
        success: true,
      });

      // The confirmed group is forgotten: a later stop never signals its id
      // again, and with nothing left to prove the run gone it stays unconfirmed.
      killSpy.mockClear();
      groupAlive = true;
      await expect(
        cancelHeteroTask({
          heteroType: agentType,
          signal: 'SIGINT',
          taskId: `op-${agentType}-leader-closed`,
        }),
      ).resolves.toMatchObject({ success: false });
      expect(killSpy).not.toHaveBeenCalled();
    },
  );

  it('does not confirm an orphan it is not permitted to signal', async () => {
    findOperationProcessGroupsMock.mockResolvedValue([6363]);
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('Operation not permitted'), { code: 'EPERM' });
    });

    const result = await cancelHeteroTask({
      heteroType: 'claude-code',
      signal: 'SIGINT',
      taskId: 'op-orphan-eperm',
    });

    expect(result).toMatchObject({ exited: false, reason: 'orphan_alive', success: false });
  });

  it('reports an unconfirmed cancellation when an orphan survives SIGKILL', async () => {
    vi.useFakeTimers();
    findOperationProcessGroupsMock.mockResolvedValue([6262]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);

    try {
      const cancellation = cancelHeteroTask({
        heteroType: 'claude-code',
        signal: 'SIGINT',
        taskId: 'op-orphan-stuck',
      });
      await vi.advanceTimersByTimeAsync(5_100);

      await expect(cancellation).resolves.toEqual({
        exited: false,
        pids: [6262],
        reason: 'orphan_alive',
        signal: 'SIGINT',
        success: false,
        taskId: 'op-orphan-stuck',
      });
      expect(killSpy).toHaveBeenCalledWith(-6262, 'SIGKILL');
    } finally {
      vi.useRealTimers();
    }
  });

  it('kills groups the wrapper detached once the wrapper is gone', async () => {
    // A live wrapper is matched by argv; the detached Codex app-server only
    // shows up through its environment after the wrapper exits.
    findOperationProcessGroupsMock.mockResolvedValueOnce([6001]).mockResolvedValueOnce([7001]);
    const alive = new Set([6001, 7001]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      const group = Math.abs(pid);
      if (signal === 'SIGINT' || signal === 'SIGKILL') alive.delete(group);
      if (signal === 0 && !alive.has(group)) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return true;
    });

    const result = await cancelHeteroTask({
      heteroType: 'codex',
      signal: 'SIGINT',
      taskId: 'op-codex',
    });

    expect(findOperationProcessGroupsMock).toHaveBeenCalledTimes(2);
    expect(killSpy).toHaveBeenCalledWith(-7001, 'SIGKILL');
    expect(result).toEqual({
      exited: true,
      pids: [6001, 7001],
      reason: 'orphan_terminated',
      signal: 'SIGINT',
      success: true,
      taskId: 'op-codex',
    });
  });

  it('does not confirm the exit when the recheck cannot read the process table', async () => {
    findOperationProcessGroupsMock
      .mockResolvedValueOnce([6001])
      .mockRejectedValueOnce(new Error('ps timed out'));
    vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
      if (signal === 0) throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      return true;
    });

    const result = await cancelHeteroTask({
      heteroType: 'codex',
      signal: 'SIGINT',
      taskId: 'op-recheck',
    });

    expect(result).toMatchObject({ exited: false, reason: 'lookup_failed', success: false });
  });

  it('does not confirm the exit when the process table cannot be read', async () => {
    findOperationProcessGroupsMock.mockRejectedValue(new Error('ps failed'));

    const result = await cancelHeteroTask({
      heteroType: 'claude-code',
      signal: 'SIGINT',
      taskId: 'op-unknown',
    });

    expect(result).toEqual({
      exited: false,
      message: 'Could not inspect running processes for taskId: op-unknown',
      reason: 'lookup_failed',
      success: false,
      taskId: 'op-unknown',
    });
  });

  it.each([
    { heteroType: 'openclaw', label: 'a platform agent the daemon no longer remembers' },
    { heteroType: undefined, label: 'a run of unknown type (older server)' },
  ])('keeps the unconfirmed answer for $label', async ({ heteroType }) => {
    findOperationProcessGroupsMock.mockResolvedValue([]);

    const result = await cancelHeteroTask({ heteroType, signal: 'SIGINT', taskId: 'op-direct' });

    expect(findOperationProcessGroupsMock).not.toHaveBeenCalled();
    expect(result).toEqual({ message: 'No task found with taskId: op-direct', success: false });
  });

  it('keeps the unconfirmed answer on Windows, which has no process lookup', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');

    const result = await cancelHeteroTask({ signal: 'SIGINT', taskId: 'op-missing' });

    expect(findOperationProcessGroupsMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: 'No task found with taskId: op-missing',
      success: false,
    });
  });
});
