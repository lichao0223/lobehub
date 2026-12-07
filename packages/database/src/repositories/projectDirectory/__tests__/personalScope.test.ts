import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../../core/getTestDB';
import { ProjectWorkingDirectoryModel } from '../../../models/projectWorkingDirectory';
import {
  agents,
  devices,
  environmentInstances,
  environments,
  projectEnvironments,
  projects,
  projectWorkingDirectories,
  topics,
  users,
  workspaceMembers,
  workspaces,
} from '../../../schemas';
import { ProjectDirectoryRepository } from '../index';

/**
 * T-238: bind a machine shared to a workspace into a PERSONAL project.
 *
 * The device gateway resolves a shared `deviceId` to the workspace that owns it
 * (`resolveWorkspaceDeviceScope` + `findEnrollmentsWithCallerRole`), so browsing
 * and `statPath` already work from a personal project. `bind` looked the device
 * up through the caller's PERSONAL scope predicate instead
 * (`user_id = caller AND workspace_id IS NULL`), which a workspace row can never
 * satisfy — every attempt failed with `Device not found or access denied`.
 */
const db = await getTestDB();

const workspaceOwnerId = 'shared-scope-owner';
const memberId = 'shared-scope-member';
const workspaceId = 'shared-scope-ws';
const personalProjectId = 'shared-scope-personal-project';
const sharedDeviceId = 'shared-scope-device';

beforeEach(async () => {
  await db.insert(users).values([{ id: workspaceOwnerId }, { id: memberId }]);
  await db.insert(workspaces).values({
    id: workspaceId,
    name: 'Shared device workspace',
    primaryOwnerId: workspaceOwnerId,
    slug: workspaceId,
  });
  await db.insert(workspaceMembers).values([
    { role: 'owner', userId: workspaceOwnerId, workspaceId },
    { role: 'member', userId: memberId, workspaceId },
  ]);
  await db.insert(agents).values({ id: 'shared-scope-coordinator', userId: memberId });
  // A personal project: no workspace scope.
  await db.insert(projects).values({
    coordinatorAgentId: 'shared-scope-coordinator',
    id: personalProjectId,
    identifier: 'SHR',
    name: 'Personal project',
    userId: memberId,
  });
});

afterEach(async () => {
  await db.delete(topics);
  await db.delete(projectWorkingDirectories);
  await db.delete(projectEnvironments);
  await db.delete(environmentInstances);
  await db.delete(environments);
  await db.delete(devices);
  await db.delete(workspaceMembers);
  await db.delete(workspaces);
  await db.delete(agents);
  await db.delete(projects);
  await db.delete(users);
});

describe('ProjectDirectoryRepository.bind from a personal project', () => {
  it('binds a workspace-public device another member shared', async () => {
    await db.insert(devices).values({
      deviceId: sharedDeviceId,
      identitySource: 'machine-id',
      platform: 'linux',
      // Enrolled by its owner; every member may use it.
      userId: workspaceOwnerId,
      visibility: 'public',
      workspaceId,
    });

    // Personal scope: no `workspaceId` — the caller is in their personal space.
    const directory = await new ProjectDirectoryRepository(db, memberId).bind({
      deviceId: sharedDeviceId,
      name: 'Root',
      path: '/root',
      projectId: personalProjectId,
    });

    const [row] = await db
      .select()
      .from(projectWorkingDirectories)
      .where(eq(projectWorkingDirectories.id, directory.id));
    const [device] = await db.select().from(devices).where(eq(devices.deviceId, sharedDeviceId));
    expect(row).toMatchObject({ path: '/root', projectId: personalProjectId });
    expect(row.deviceId).toBe(device.id);
  });

  // The boundary a fix must keep: another member's PRIVATE enrollment is not
  // usable from a personal project, and it must stay indistinguishable from a
  // device that does not exist.
  it("refuses another member's private workspace device", async () => {
    await db.insert(devices).values({
      deviceId: 'shared-scope-private-device',
      identitySource: 'machine-id',
      platform: 'linux',
      userId: workspaceOwnerId,
      visibility: 'private',
      workspaceId,
    });

    await expect(
      new ProjectDirectoryRepository(db, memberId).bind({
        deviceId: 'shared-scope-private-device',
        name: 'Root',
        path: '/root',
        projectId: personalProjectId,
      }),
    ).rejects.toThrow('Device not found or access denied');
  });

  // The widening must stay a MEMBERSHIP check, not a "this deviceId exists
  // somewhere" check: a caller outside the workspace still cannot bind it.
  it('refuses a workspace device to a caller outside that workspace', async () => {
    const outsiderId = 'shared-scope-outsider';
    await db.insert(users).values({ id: outsiderId });
    await db.insert(agents).values({ id: 'shared-scope-outsider-coordinator', userId: outsiderId });
    await db.insert(projects).values({
      coordinatorAgentId: 'shared-scope-outsider-coordinator',
      id: 'shared-scope-outsider-project',
      identifier: 'OUT',
      name: 'Outsider project',
      userId: outsiderId,
    });
    await db.insert(devices).values({
      deviceId: sharedDeviceId,
      identitySource: 'machine-id',
      platform: 'linux',
      userId: workspaceOwnerId,
      visibility: 'public',
      workspaceId,
    });

    await expect(
      new ProjectDirectoryRepository(db, outsiderId).bind({
        deviceId: sharedDeviceId,
        name: 'Root',
        path: '/root',
        projectId: 'shared-scope-outsider-project',
      }),
    ).rejects.toThrow('Device not found or access denied');
  });
});

/**
 * T-240: the read side has to agree with the write side. `bind` resolves a
 * shared machine, but `list()` joined `devices` through the CONTENT scope,
 * which a personal project can never satisfy for a workspace row — so the
 * directory was created and then vanished from the list, taking `resolve`,
 * `listTopics` and the run's cwd fallback with it.
 */
describe('ProjectWorkingDirectoryModel.list from a personal project', () => {
  const bind = () =>
    new ProjectDirectoryRepository(db, memberId).bind({
      deviceId: sharedDeviceId,
      name: 'Root',
      path: '/root',
      projectId: personalProjectId,
    });

  beforeEach(async () => {
    await db.insert(devices).values({
      deviceId: sharedDeviceId,
      identitySource: 'machine-id',
      platform: 'linux',
      userId: workspaceOwnerId,
      visibility: 'public',
      workspaceId,
    });
  });

  it('lists and resolves a directory bound to a workspace-shared device', async () => {
    const directory = await bind();
    const model = new ProjectWorkingDirectoryModel(db, memberId);

    const [row] = await model.list(personalProjectId);
    expect(row).toMatchObject({ deviceId: sharedDeviceId, id: directory.id, path: '/root' });

    // `resolve` reads through the same list, so it must accept the id too.
    await expect(model.resolve(directory.id, personalProjectId)).resolves.toMatchObject({
      deviceId: sharedDeviceId,
      permission: 'readWrite',
    });
  });

  it('keeps a workspace context unchanged: another workspace row stays invisible', async () => {
    await bind();
    // A caller acting INSIDE a workspace must not see a personal project's
    // directory, nor reach another workspace's machine through it.
    const scoped = new ProjectWorkingDirectoryModel(db, memberId, 'shared-scope-ws');

    await expect(scoped.list()).resolves.toEqual([]);
  });
});
