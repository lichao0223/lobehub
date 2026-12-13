import { beforeEach, describe, expect, it, vi } from 'vitest';

import { canCarryPersonalCredential } from './deviceCredentialPolicy';

const mocks = vi.hoisted(() => ({
  findPersonalByDeviceId: vi.fn(),
  findResolvableByDeviceId: vi.fn(),
  findWorkspaceDeviceById: vi.fn(),
}));

vi.mock('@/database/models/device', () => ({
  DeviceModel: vi.fn().mockImplementation(function () {
    return {
      findPersonalByDeviceId: mocks.findPersonalByDeviceId,
      findResolvableByDeviceId: mocks.findResolvableByDeviceId,
      findWorkspaceDeviceById: mocks.findWorkspaceDeviceById,
    };
  }),
}));

const params = {
  db: {} as never,
  deviceId: 'device-1',
  userId: 'caller',
};

describe('canCarryPersonalCredential', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findPersonalByDeviceId.mockResolvedValue(undefined);
    mocks.findResolvableByDeviceId.mockResolvedValue(undefined);
    mocks.findWorkspaceDeviceById.mockResolvedValue(undefined);
  });

  it('allows the caller’s own personal device without reading a workspace row', async () => {
    mocks.findPersonalByDeviceId.mockResolvedValue({ deviceId: 'device-1', workspaceId: null });

    await expect(
      canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' }),
    ).resolves.toBe(true);
    expect(mocks.findWorkspaceDeviceById).not.toHaveBeenCalled();
  });

  it('allows a device an administrator shared into the workspace', async () => {
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'admin',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(
      canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' }),
    ).resolves.toBe(true);
  });

  it('allows a machine a member shared into the workspace pool', async () => {
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(
      canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' }),
    ).resolves.toBe(true);
  });

  it('allows a private enrollment, which only its enroller can resolve', async () => {
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'ws-1',
    });

    await expect(
      canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' }),
    ).resolves.toBe(true);
  });

  it('refuses a workspace device the caller cannot address', async () => {
    await expect(
      canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' }),
    ).resolves.toBe(false);
    expect(mocks.findWorkspaceDeviceById).toHaveBeenCalledWith('device-1');
  });

  it('uses the workspace-scoped row, never the first row for the device id', async () => {
    await canCarryPersonalCredential({ ...params, deviceWorkspaceId: 'ws-1' });

    expect(mocks.findWorkspaceDeviceById).toHaveBeenCalledTimes(1);
    // A personal-scope resolution would read another workspace's enrollment
    // (which may carry a different share origin).
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
  });

  it('resolves a personal-scope run through the device the gateway would route', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'admin',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(canCarryPersonalCredential(params)).resolves.toBe(true);
    expect(mocks.findResolvableByDeviceId).toHaveBeenCalledWith('device-1');
    expect(mocks.findWorkspaceDeviceById).not.toHaveBeenCalled();
  });

  it('allows a member-shared machine reached from a personal scope', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'ws-1',
    });

    await expect(canCarryPersonalCredential(params)).resolves.toBe(true);
  });

  it('allows any enrollment that resolves, whatever its visibility', async () => {
    mocks.findResolvableByDeviceId.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'ws-1',
    });

    await expect(canCarryPersonalCredential(params)).resolves.toBe(true);
  });

  it('refuses only when no row resolves for the caller', async () => {
    await expect(canCarryPersonalCredential(params)).resolves.toBe(false);
  });
});
