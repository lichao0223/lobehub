// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel } from '@/database/models/scm';
import { users } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import { resolveGitHubPatDeviceToken } from '../deviceCredential';

const db = await getTestDB();
const userId = 'github-pat-device-user';
const token = 'fake-pat-devicetoken0123456789abcdefgh';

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

const storePat = async () => {
  const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
  await ScmIdentityModel.upsert(
    db,
    {
      credentials: { accessToken: token },
      externalLogin: 'octocat',
      externalUserId: '4242',
      metadata: { tokenSource: 'pat' },
      provider: 'github',
      userId,
    },
    gateKeeper,
  );
};

beforeEach(async () => {
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  mocks.findPersonalByDeviceId.mockReset();
  mocks.findPersonalByDeviceId.mockResolvedValue({ id: 'device-1' });
  mocks.findResolvableByDeviceId.mockReset();
  mocks.findResolvableByDeviceId.mockResolvedValue(undefined);
  mocks.findWorkspaceDeviceById.mockReset();
  mocks.findWorkspaceDeviceById.mockResolvedValue(undefined);
  await db.insert(users).values({ id: userId }).onConflictDoNothing();
});

afterEach(async () => {
  await db.delete(users).where(eq(users.id, userId));
  vi.unstubAllEnvs();
});

describe('resolveGitHubPatDeviceToken', () => {
  it('hands the token to a run on the caller’s own device', async () => {
    await storePat();

    await expect(resolveGitHubPatDeviceToken({ db, deviceId: 'device-1', userId })).resolves.toBe(
      token,
    );
  });

  it('hands the token to a workspace machine an administrator shared', async () => {
    await storePat();
    // The caller has no personal row on this machine: it is in the workspace's
    // shared pool, put there by an administrator.
    mocks.findPersonalByDeviceId.mockResolvedValue(undefined);
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'admin',
      visibility: 'public',
      workspaceId: 'workspace-1',
    });

    await expect(
      resolveGitHubPatDeviceToken({
        db,
        deviceId: 'device-1',
        deviceWorkspaceId: 'workspace-1',
        userId,
      }),
    ).resolves.toBe(token);
    expect(mocks.findWorkspaceDeviceById).toHaveBeenCalledWith('device-1');
    expect(mocks.findResolvableByDeviceId).not.toHaveBeenCalled();
  });

  it('hands the token to a machine a member shared into the workspace pool', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockResolvedValue(undefined);
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: 'user',
      visibility: 'public',
      workspaceId: 'workspace-1',
    });

    await expect(
      resolveGitHubPatDeviceToken({
        db,
        deviceId: 'device-1',
        deviceWorkspaceId: 'workspace-1',
        userId,
      }),
    ).resolves.toBe(token);
  });

  it('never puts a personal token on a private workspace enrollment', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockResolvedValue(undefined);
    mocks.findWorkspaceDeviceById.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'workspace-1',
    });

    await expect(
      resolveGitHubPatDeviceToken({
        db,
        deviceId: 'device-1',
        deviceWorkspaceId: 'workspace-1',
        userId,
      }),
    ).resolves.toBeNull();
  });

  it('stays off a workspace device the caller cannot address', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockResolvedValue(undefined);

    await expect(
      resolveGitHubPatDeviceToken({
        db,
        deviceId: 'device-1',
        deviceWorkspaceId: 'workspace-1',
        userId,
      }),
    ).resolves.toBeNull();
  });

  it('stays out of a device enrollment that is not personal or shared', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockResolvedValue(null);
    mocks.findResolvableByDeviceId.mockResolvedValue({
      deviceId: 'device-1',
      shareOrigin: null,
      visibility: 'private',
      workspaceId: 'workspace-1',
    });

    await expect(
      resolveGitHubPatDeviceToken({ db, deviceId: 'device-1', userId }),
    ).resolves.toBeNull();
  });

  it('answers null when the caller has no token', async () => {
    await expect(
      resolveGitHubPatDeviceToken({ db, deviceId: 'device-1', userId }),
    ).resolves.toBeNull();
  });

  it('never fails the command when the lookup throws', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockRejectedValue(new Error('device table is down'));

    await expect(
      resolveGitHubPatDeviceToken({ db, deviceId: 'device-1', userId }),
    ).resolves.toBeNull();
  });
});
