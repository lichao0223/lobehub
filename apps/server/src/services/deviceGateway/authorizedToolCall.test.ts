import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  executeToolCall: vi.fn(),
  resolveAuthorizationFailure: vi.fn(),
  resolvePrincipalWorkspaceId: vi.fn(),
}));

vi.mock('./dispatchAuthorization', () => ({
  resolveDeviceDispatchAuthorizationFailure: mocks.resolveAuthorizationFailure,
}));
vi.mock('./devicePrincipal', () => ({
  resolveDevicePrincipalWorkspaceId: mocks.resolvePrincipalWorkspaceId,
}));
vi.mock('./index', () => ({ deviceGateway: { executeToolCall: mocks.executeToolCall } }));

const { executeAuthorizedDeviceToolCall } = await import('./authorizedToolCall');
const serverDB = {} as LobeChatDatabase;
const toolCall = { apiName: 'readFile', arguments: '{}', identifier: 'local-system' };

describe('executeAuthorizedDeviceToolCall', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolvePrincipalWorkspaceId.mockResolvedValue(undefined);
    mocks.resolveAuthorizationFailure.mockResolvedValue(undefined);
    mocks.executeToolCall.mockResolvedValue({ content: 'ok', success: true });
  });

  /** @example A stale workspace socket receives no new work after Unshare. */
  it('fails before Gateway dispatch when registry authority was removed', async () => {
    mocks.resolveAuthorizationFailure.mockResolvedValue({
      code: 'DEVICE_NOT_FOUND',
      deviceId: 'device-1',
      retryable: true,
      scope: 'workspace',
      workspaceId: 'workspace-1',
    });

    const result = await executeAuthorizedDeviceToolCall(
      serverDB,
      { deviceId: 'device-1', userId: 'user-1', workspaceId: 'workspace-1' },
      toolCall,
    );

    expect(result).toMatchObject({
      error: 'DEVICE_NOT_FOUND',
      errorData: { code: 'DEVICE_NOT_FOUND', retryable: true },
      success: false,
    });
    expect(mocks.executeToolCall).not.toHaveBeenCalled();
  });

  /**
   * @example A personal run reaches a machine shared into one of its workspaces
   * through that workspace's principal, not the personal one.
   */
  it('addresses a shared machine through its workspace principal on a personal run', async () => {
    // ROOT CAUSE: such a machine holds only a `workspace:<id>` gateway
    // connection. Addressed as `(userId, deviceId)` the gateway has no socket,
    // so the call sat until the delivery timeout and answered DEVICE_OFFLINE —
    // the live "command hangs" report. The dispatch boundary now resolves the
    // enrollment the caller may use before it addresses the device.
    mocks.resolvePrincipalWorkspaceId.mockResolvedValue('workspace-1');

    await executeAuthorizedDeviceToolCall(
      serverDB,
      { deviceId: 'device-1', userId: 'user-1' },
      toolCall,
    );

    expect(mocks.resolvePrincipalWorkspaceId).toHaveBeenCalledWith({
      db: serverDB,
      deviceId: 'device-1',
      userId: 'user-1',
    });
    expect(mocks.executeToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'device-1',
        userId: 'user-1',
        workspaceId: 'workspace-1',
      }),
      toolCall,
      undefined,
    );
  });

  /** @example A personal machine keeps the personal principal it always had. */
  it('keeps the personal principal for a personal device', async () => {
    await executeAuthorizedDeviceToolCall(
      serverDB,
      { deviceId: 'device-1', userId: 'user-1' },
      toolCall,
    );

    expect(mocks.executeToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'device-1', userId: 'user-1', workspaceId: undefined }),
      toolCall,
      undefined,
    );
  });

  /** @example A run that already knows its workspace principal does not probe enrollments. */
  it('keeps the principal the caller already resolved', async () => {
    await executeAuthorizedDeviceToolCall(
      serverDB,
      { deviceId: 'device-1', userId: 'user-1', workspaceId: 'workspace-1' },
      toolCall,
    );

    expect(mocks.resolvePrincipalWorkspaceId).not.toHaveBeenCalled();
    expect(mocks.executeToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'workspace-1' }),
      toolCall,
      undefined,
    );
  });

  /** @example An unreadable enrollment registry must not break a working personal dispatch. */
  it('stays personal when the enrollment lookup fails', async () => {
    mocks.resolvePrincipalWorkspaceId.mockRejectedValue(new Error('db down'));

    await executeAuthorizedDeviceToolCall(
      serverDB,
      { deviceId: 'device-1', userId: 'user-1' },
      toolCall,
    );

    expect(mocks.executeToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: undefined }),
      toolCall,
      undefined,
    );
  });
});
