import { describe, expect, it, vi } from 'vitest';

const mockSignHeteroOperationJWT = vi.hoisted(() => vi.fn().mockResolvedValue('run-token'));

vi.mock('@/libs/trpc/utils/internalJwt', () => ({
  signHeteroOperationJWT: mockSignHeteroOperationJWT,
}));

const { mintDeviceRunJwt } = await import('../deviceRunToken');

const params = {
  deviceId: 'device-1',
  operationId: 'op-1',
  userId: 'user-1',
  workspaceId: 'ws-1',
};

describe('mintDeviceRunJwt', () => {
  it('mints a run-scoped token bound to the run and its device', async () => {
    mockSignHeteroOperationJWT.mockClear();

    await expect(mintDeviceRunJwt(params)).resolves.toBe('run-token');
    expect(mockSignHeteroOperationJWT).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'device-1',
        operationId: 'op-1',
        userId: 'user-1',
        workspaceId: 'ws-1',
      }),
    );
    // `caller:act` is what lets the run's `lh` reach ordinary user endpoints at
    // all; without it the CLI is refused on every route.
    expect(mockSignHeteroOperationJWT.mock.calls[0][0].capabilities).toContain('caller:act');
  });

  it('grants a Task run its own acceptance round', async () => {
    mockSignHeteroOperationJWT.mockClear();

    await mintDeviceRunJwt({ ...params, taskId: 'task-1' });
    expect(mockSignHeteroOperationJWT.mock.calls[0][0].capabilities).toContain(
      'acceptance:evidence',
    );
  });

  // Regression: a run must not die because the signer did. The command still
  // runs, and the CLI reports the missing sign-in it always used to.
  it('returns undefined instead of throwing when signing fails', async () => {
    mockSignHeteroOperationJWT.mockRejectedValueOnce(new Error('no signing key'));

    await expect(mintDeviceRunJwt(params)).resolves.toBeUndefined();
  });
});
