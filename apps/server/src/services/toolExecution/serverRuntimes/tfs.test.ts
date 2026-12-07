// @vitest-environment node
import { TfsIdentifier } from '@lobechat/builtin-tool-tfs';
import { describe, expect, it, vi } from 'vitest';

import { hasServerRuntime } from './index';
import { tfsRuntime } from './tfs';

const mocks = vi.hoisted(() => ({
  createTfsToolService: vi.fn(),
  TfsExecutionRuntime: vi.fn(),
}));

vi.mock('@/server/services/tfs/toolService', () => ({
  createTfsToolService: mocks.createTfsToolService,
}));
vi.mock('@lobechat/builtin-tool-tfs/executionRuntime', () => ({
  TfsExecutionRuntime: mocks.TfsExecutionRuntime,
}));

describe('tfsRuntime', () => {
  const context = (overrides: Record<string, unknown> = {}) => ({
    operationId: 'op-1',
    serverDB: {} as never,
    toolManifestMap: {},
    userId: 'user-1',
    ...overrides,
  });

  it('registers under the lobe-tfs identifier', () => {
    expect(tfsRuntime.identifier).toBe(TfsIdentifier);
    expect(hasServerRuntime(TfsIdentifier)).toBe(true);
  });

  it('refuses to build a runtime without a userId', async () => {
    await expect(tfsRuntime.factory(context({ userId: undefined }))).rejects.toThrow(
      /userId and serverDB are required/,
    );
    expect(mocks.createTfsToolService).not.toHaveBeenCalled();
  });

  it('scopes the service to the caller and never to a workspace', async () => {
    const service = { listProjects: vi.fn() };
    mocks.createTfsToolService.mockReturnValue(service);

    await tfsRuntime.factory(
      // A workspace id on the run must not reach the service: a workspace
      // membership never grants another person's TFS credential.
      context({ userId: 'user-2', workspaceId: 'ws-9' }),
    );

    expect(mocks.createTfsToolService).toHaveBeenCalledWith({}, { userId: 'user-2' });
    expect(mocks.TfsExecutionRuntime).toHaveBeenCalledWith(service);
  });
});
