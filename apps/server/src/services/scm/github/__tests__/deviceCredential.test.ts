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

const mocks = vi.hoisted(() => ({ findPersonalByDeviceId: vi.fn() }));

vi.mock('@/database/models/device', () => ({
  DeviceModel: vi.fn().mockImplementation(function () {
    return { findPersonalByDeviceId: mocks.findPersonalByDeviceId };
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

  it('never puts a personal token on a workspace device', async () => {
    await storePat();

    // A shared machine's commands can be read by the other people using it, so
    // the token does not go there — the same boundary the TFS device
    // credentials keep.
    await expect(
      resolveGitHubPatDeviceToken({
        db,
        deviceId: 'device-1',
        deviceWorkspaceId: 'workspace-1',
        userId,
      }),
    ).resolves.toBeNull();
    expect(mocks.findPersonalByDeviceId).not.toHaveBeenCalled();
  });

  it('stays out of a device enrollment that is not personal', async () => {
    await storePat();
    mocks.findPersonalByDeviceId.mockResolvedValue(null);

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
