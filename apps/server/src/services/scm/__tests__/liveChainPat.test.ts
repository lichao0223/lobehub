// @vitest-environment node
import { getTestDB } from '@lobechat/database/test-utils';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ScmIdentityModel } from '@/database/models/scm';
import { devices, scmIdentities, users, workspaces } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';

import { resolveScmCloneCredential } from '../cloneCredential';
import { resolveGitHubPatDeviceToken } from '../github/deviceCredential';
import { gitConfigEnv, GITHUB_PAT_GIT_ENV, githubPatGitConfig } from '../github/gitConfig';

const serverDB = await getTestDB();
const userId = 'scm-live-chain-user';
const ownerId = 'scm-live-chain-owner';
const workspaceId = 'scm-live-chain-ws';
const TOKEN = 'fake-pat-liveprobetoken0000000000000000';

/** Stores a PAT exactly the way the connector page stores one. */
const storePat = async () => {
  const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
  await ScmIdentityModel.upsert(
    serverDB,
    {
      credentials: { accessToken: TOKEN },
      externalLogin: 'lichao0223',
      externalUserId: '12747876',
      metadata: { tokenSource: 'pat' },
      provider: 'github',
      userId,
    },
    gateKeeper,
  );
};

beforeAll(async () => {
  vi.stubEnv('KEY_VAULTS_SECRET', Buffer.alloc(32, 42).toString('base64'));
  vi.stubEnv('KEY_VAULTS_FALLBACK_SECRET', '');
  await serverDB.insert(users).values({ id: userId }).onConflictDoNothing();
  await serverDB.insert(users).values({ id: ownerId }).onConflictDoNothing();
  await serverDB
    .insert(workspaces)
    .values({ id: workspaceId, name: 'Live Chain', primaryOwnerId: ownerId, slug: workspaceId })
    .onConflictDoNothing();
  // A personal device row (workspaceId NULL) is what lets a device command carry
  // the caller's own token.
  await serverDB
    .insert(devices)
    .values({ deviceId: 'device-live-chain', identitySource: 'local', userId })
    .onConflictDoNothing();
  // Two workspace enrollments of machines the caller does not own, both in the
  // shared pool: one put there by an administrator, one shared by a member.
  // Both may carry the caller's personal credential — the worktree isolation
  // is what keeps it out of anyone else's checkout, not the share origin.
  await serverDB
    .insert(devices)
    .values([
      {
        deviceId: 'device-admin-shared',
        identitySource: 'machine-id',
        platform: 'linux',
        shareOrigin: 'admin',
        userId: ownerId,
        visibility: 'public',
        workspaceId,
      },
      {
        deviceId: 'device-member-shared',
        identitySource: 'machine-id',
        platform: 'linux',
        shareOrigin: 'user',
        userId: ownerId,
        visibility: 'public',
        workspaceId,
      },
      {
        deviceId: 'device-private',
        identitySource: 'machine-id',
        platform: 'linux',
        shareOrigin: 'user',
        userId: ownerId,
        visibility: 'private',
        workspaceId,
      },
    ])
    .onConflictDoNothing();
  await storePat();
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await serverDB.delete(devices).where(eq(devices.workspaceId, workspaceId));
  await serverDB.delete(devices).where(eq(devices.userId, userId));
  await serverDB.delete(scmIdentities).where(eq(scmIdentities.userId, userId));
  await serverDB.delete(workspaces).where(eq(workspaces.id, workspaceId));
  await serverDB.delete(users).where(eq(users.id, ownerId));
  await serverDB.delete(users).where(eq(users.id, userId));
});

describe('live chain: one stored PAT reaches both execution surfaces', () => {
  it('sandbox clone credential resolves through the PAT fallback', async () => {
    const credential = await resolveScmCloneCredential({
      configuration: {
        sources: [{ kind: 'git', url: 'https://github.com/lichao0223/magic-battery.git' }],
      },
      db: serverDB,
      userId,
    });

    expect(credential?.urlPrefix).toBe('https://github.com/');
    expect(credential?.header).toBe(
      `Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`,
    );
  });

  it('does not hand the PAT to another host', async () => {
    const credential = await resolveScmCloneCredential({
      configuration: {
        sources: [{ kind: 'git', url: 'https://gitlab.com/lichao0223/magic-battery.git' }],
      },
      db: serverDB,
      userId,
    });

    expect(credential).toBeNull();
  });

  it('device credential resolves and yields the env the device injects', async () => {
    const pat = await resolveGitHubPatDeviceToken({
      db: serverDB,
      deviceId: 'device-live-chain',
      userId,
    });
    expect(pat).toBe(TOKEN);

    const env: Record<string, string> = {
      ...GITHUB_PAT_GIT_ENV,
      ...gitConfigEnv(githubPatGitConfig()),
      GITHUB_TOKEN: pat!,
    };
    expect(env.GIT_CONFIG_COUNT).toBe('2');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    // The helper carries the variable name, never the secret itself.
    expect(env['GIT_CONFIG_VALUE_1']).toContain('$GITHUB_TOKEN');
    expect(env['GIT_CONFIG_VALUE_1']).not.toContain(TOKEN);
  });

  it('an administrator-shared workspace device may carry the token', async () => {
    const pat = await resolveGitHubPatDeviceToken({
      db: serverDB,
      deviceId: 'device-admin-shared',
      deviceWorkspaceId: workspaceId,
      userId,
    });

    expect(pat).toBe(TOKEN);
  });

  it('a member-shared workspace device may carry the token too', async () => {
    const pat = await resolveGitHubPatDeviceToken({
      db: serverDB,
      deviceId: 'device-member-shared',
      deviceWorkspaceId: workspaceId,
      userId,
    });

    expect(pat).toBe(TOKEN);
  });

  it("another member's private enrollment is not addressable, so it gets nothing", async () => {
    // The row is scoped to its enroller by `buildWorkspaceWhere`, so this
    // member's run never resolves it — there is no machine to send a token to.
    const pat = await resolveGitHubPatDeviceToken({
      db: serverDB,
      deviceId: 'device-private',
      deviceWorkspaceId: workspaceId,
      userId,
    });

    expect(pat).toBeNull();
  });
});
