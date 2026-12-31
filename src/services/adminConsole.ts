import type {
  AdminConsoleAiConfigUpdate,
  AdminConsoleCatalogSyncResult,
  AdminConsoleConnectionTestResult,
  AdminConsoleFeatureGatesConfigUpdate,
  AdminConsoleFeatureGatesConfigView,
  AdminConsoleImGatewayCallbackInput,
  AdminConsoleImGatewayCallbackStatus,
  AdminConsoleImGatewayGenerated,
  AdminConsoleImGatewayStatus,
  AdminConsoleLabsConfigUpdate,
  AdminConsoleLabsConfigView,
  AdminConsoleModelServiceConfig,
  AdminConsoleNetworkProxyConfigUpdate,
  AdminConsoleNetworkProxyReadResult,
  AdminConsoleNetworkProxyTestInput,
  AdminConsoleNetworkProxyTestResult,
  AdminConsoleTaskTemplateConfigUpdate,
  AdminConsoleTaskTemplateConfigView,
  AdminDeviceCliRestartInput,
  AdminDeviceDetail,
  AdminDeviceListParams,
  AdminDeviceListResult,
  AdminDeviceStats,
  AdminDeviceTarget,
  AdminRole,
  AdminUserBulkResult,
  AdminUserDeleteResult,
  AdminUserDetail,
  AdminUserListParams,
  AdminUserListResult,
  AdminWhoamiResult,
  AdminWorkspaceMemberCandidate,
  DeviceClient,
  NasConnectionTestResult,
  NasDirectoryEntry,
  NasSourceInput,
  NasSourceItemView,
} from '@lobechat/types';

import { createKeepaliveLambdaClient, lambdaClient } from '@/libs/trpc/client';

export type AdminTerminalTarget = AdminDeviceTarget & {
  client?: DeviceClient;
  id: string;
};

/** One knowledge base bound to a source, as the delete confirmation shows it. */
export interface NasSourceBindingImpact {
  fileCount: number;
  knowledgeBaseId: string;
  knowledgeBaseName: string;
  path: string;
}

/**
 * Impact of deleting a NAS source. The server service defines this shape on its
 * return value; it is mirrored here because the client stub cannot import the
 * business-server package.
 */
export interface NasSourceDeleteImpact {
  bindings: NasSourceBindingImpact[];
  host: string;
  share: string;
  sourceName: string;
}

export interface NasSourceTestInput {
  draft?: Partial<NasSourceInput>;
  id?: string;
}

export interface NasSourceDirectoriesInput {
  draft?: Partial<NasSourceInput>;
  path?: string;
  sourceId?: string;
}

class AdminConsoleService {
  whoami = async (): Promise<AdminWhoamiResult> => lambdaClient.adminConsole.whoami.query();

  listUsers = async (params: AdminUserListParams = {}): Promise<AdminUserListResult> =>
    lambdaClient.adminConsole.listUsers.query(params);

  getUser = async (userId: string): Promise<AdminUserDetail> =>
    lambdaClient.adminConsole.getUser.query({ userId });

  /** Resolve the feature-gate exception list (ids only) to identities. */
  getUsersByIds = (ids: string[]): Promise<AdminWorkspaceMemberCandidate[]> =>
    lambdaClient.adminConsole.getUsersByIds.query({ ids });

  setUserRole = async (userId: string, role: AdminRole) =>
    lambdaClient.adminConsole.setUserRole.mutate({ role, userId });

  banUser = async (userId: string, reason: string, expiresAt?: Date) =>
    lambdaClient.adminConsole.banUser.mutate({ expiresAt, reason, userId });

  unbanUser = async (userId: string) => lambdaClient.adminConsole.unbanUser.mutate({ userId });

  revokeUserSessions = async (userId: string) =>
    lambdaClient.adminConsole.revokeUserSessions.mutate({ userId });

  /** Physical delete: the account and all of its data are gone for good. */
  deleteUser = async (userId: string): Promise<AdminUserDeleteResult> =>
    lambdaClient.adminConsole.deleteUser.mutate({ userId });

  /** Partial success is normal: `skipped` carries the code per untouched row. */
  bulkBanUsers = async (input: {
    expiresAt?: Date;
    reason: string;
    userIds: string[];
  }): Promise<AdminUserBulkResult> => lambdaClient.adminConsole.bulkBanUsers.mutate(input);

  bulkDeleteUsers = async (userIds: string[]): Promise<AdminUserBulkResult> =>
    lambdaClient.adminConsole.bulkDeleteUsers.mutate({ userIds });

  bulkUnbanUsers = async (userIds: string[]): Promise<AdminUserBulkResult> =>
    lambdaClient.adminConsole.bulkUnbanUsers.mutate({ userIds });

  // ── Model service (CUST-008 §7) ───────────────────────────────────────────

  /** Never contains the key: the server reduces it to `last4`. */
  getModelServiceConfig = async (): Promise<AdminConsoleModelServiceConfig> =>
    lambdaClient.adminConsole.getModelServiceConfig.query();

  /** `apiKey` is plaintext on the wire and is never echoed back. */
  updateModelServiceConfig = async (
    input: AdminConsoleAiConfigUpdate,
  ): Promise<AdminConsoleModelServiceConfig> =>
    lambdaClient.adminConsole.updateModelServiceConfig.mutate(input);

  testModelServiceConnection = async (): Promise<AdminConsoleConnectionTestResult> =>
    lambdaClient.adminConsole.testModelServiceConnection.mutate();

  refreshModelCatalog = async (input: {
    apply: boolean;
    expectedUpdatedAt?: string;
  }): Promise<AdminConsoleCatalogSyncResult> =>
    lambdaClient.adminConsole.refreshModelCatalog.mutate(input);

  // ── Home-page task template recommendations ───────────────────────────────

  getTaskTemplateConfig = async (): Promise<AdminConsoleTaskTemplateConfigView> =>
    lambdaClient.adminConsole.getTaskTemplateConfig.query();

  updateTaskTemplateConfig = async (
    input: AdminConsoleTaskTemplateConfigUpdate,
  ): Promise<AdminConsoleTaskTemplateConfigView> =>
    lambdaClient.adminConsole.updateTaskTemplateConfig.mutate(
      // The router re-validates enums and lengths server-side; the shared type
      // keeps them loose because `@lobechat/types` cannot import `@lobechat/const`.
      input as Parameters<typeof lambdaClient.adminConsole.updateTaskTemplateConfig.mutate>[0],
    );

  // ── Unified Labs switch (CUST-009) ────────────────────────────────────────

  getLabsConfig = async (): Promise<AdminConsoleLabsConfigView> =>
    lambdaClient.adminConsole.getLabsConfig.query();

  updateLabsConfig = async (
    input: AdminConsoleLabsConfigUpdate,
  ): Promise<AdminConsoleLabsConfigView> =>
    lambdaClient.adminConsole.updateLabsConfig.mutate(input);

  // ── Feature gates (CUST-030) ──────────────────────────────────────────────

  getFeatureGatesConfig = async (): Promise<AdminConsoleFeatureGatesConfigView> =>
    lambdaClient.adminConsole.getFeatureGatesConfig.query();

  updateFeatureGatesConfig = async (
    input: AdminConsoleFeatureGatesConfigUpdate,
  ): Promise<AdminConsoleFeatureGatesConfigView> =>
    lambdaClient.adminConsole.updateFeatureGatesConfig.mutate(input);

  // ── IM gateway shared secret (Yufeng IM server) ──────────────────────────

  /** Never contains the token: the server returns `configured` and a last-4 mask. */
  getImGatewayStatus = async (): Promise<AdminConsoleImGatewayStatus> =>
    lambdaClient.adminConsole.imGateway.get.query();

  /** Generate (or reset) the token; the plaintext is returned only here. */
  generateImGatewayToken = async (): Promise<AdminConsoleImGatewayGenerated> =>
    lambdaClient.adminConsole.imGateway.generate.mutate();

  /** The callback card: the stored target (secret masked) and the newest delivery. */
  getImGatewayCallbackStatus = async (): Promise<AdminConsoleImGatewayCallbackStatus> =>
    lambdaClient.adminConsole.imGateway.getCallback.query();

  /** Save the callback target; an omitted secret keeps the stored one. */
  saveImGatewayCallback = async (
    input: AdminConsoleImGatewayCallbackInput,
  ): Promise<AdminConsoleImGatewayCallbackStatus> =>
    lambdaClient.adminConsole.imGateway.saveCallback.mutate(input);

  // ── Global git proxy (CUST-026) ───────────────────────────────────────────

  /**
   * Never contains the password: the server reduces the credential to
   * `credentialConfigured` / `credentialUpdatedAt`.
   */
  getNetworkProxyConfig = async (): Promise<AdminConsoleNetworkProxyReadResult> =>
    lambdaClient.adminConsole.getNetworkProxyConfig.query();

  /** `password` is plaintext on the wire and is never echoed back. */
  updateNetworkProxyConfig = async (
    input: AdminConsoleNetworkProxyConfigUpdate,
  ): Promise<AdminConsoleNetworkProxyReadResult> =>
    lambdaClient.adminConsole.updateNetworkProxyConfig.mutate(input);

  /**
   * One real probe through the proxy. Saves nothing, and a failure is the
   * answer — it must not block a save.
   */
  testNetworkProxyConnection = async (
    input: AdminConsoleNetworkProxyTestInput = {},
  ): Promise<AdminConsoleNetworkProxyTestResult> =>
    lambdaClient.adminConsole.testNetworkProxyConnection.mutate(input);

  // ── NAS (SMB) sources (CUST-031) ──────────────────────────────────────────

  /** Never contains the password: the server exposes `credentialConfigured` only. */
  listNasSources = async (): Promise<NasSourceItemView[]> =>
    lambdaClient.adminConsole.listNasSources.query();

  /** `password` is plaintext on the wire and is never echoed back. */
  createNasSource = async (
    input: NasSourceInput & { password: string },
  ): Promise<NasSourceItemView> => lambdaClient.adminConsole.createNasSource.mutate(input);

  /** Leaving `password` out keeps the stored ciphertext unchanged. */
  updateNasSource = async (input: NasSourceInput & { id: string }): Promise<NasSourceItemView> =>
    lambdaClient.adminConsole.updateNasSource.mutate(input);

  deleteNasSource = async (id: string): Promise<void> =>
    lambdaClient.adminConsole.deleteNasSource.mutate({ id });

  getNasSourceDeleteImpact = async (id: string): Promise<NasSourceDeleteImpact> =>
    lambdaClient.adminConsole.getNasSourceDeleteImpact.query({ id });

  /**
   * One real smbclient probe. Saves nothing, and a failure is the answer — it
   * must not block a save.
   */
  testNasSourceConnection = async (
    input: NasSourceTestInput = {},
  ): Promise<NasConnectionTestResult> =>
    lambdaClient.adminConsole.testNasSourceConnection.mutate(input);

  listNasDirectories = async (
    input: NasSourceDirectoriesInput = {},
  ): Promise<{ entries: NasDirectoryEntry[] }> =>
    lambdaClient.adminConsole.listNasDirectories.query(input);

  // ── Device overview (CUST-010) ────────────────────────────────────────────
  // Read-only: presence is resolved server-side per page, so `online` filters
  // after the SQL page and a page can come back shorter than `pageSize`.

  listDevices = async (params: AdminDeviceListParams = {}): Promise<AdminDeviceListResult> =>
    lambdaClient.adminConsole.listDevices.query(params);

  removeDevice = async (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.removeDevice.mutate(target);

  /** Read-only projection; filesystem paths are absent from the type by design. */
  getDevice = async (input: {
    deviceId: string;
    /** Owner of a personal row; ignored for workspace rows. */
    ownerId?: string | null;
    workspaceId?: string | null;
  }): Promise<AdminDeviceDetail> => lambdaClient.adminConsole.getDevice.query(input);

  /** Header counters, independent of the current filter; no gateway call. */
  getDeviceStats = async (): Promise<AdminDeviceStats> =>
    lambdaClient.adminConsole.getDeviceStats.query();

  // ── Device detail (mirrors `/settings/devices/:id`, owner principal) ──────

  getDeviceOverview = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.getDeviceOverview.query(target);

  getDeviceActivity = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.getDeviceActivity.query(target);

  getDeviceAgents = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.getDeviceAgents.query(target);

  listProjectDirectory = (target: AdminDeviceTarget & { relativePath: string; root: string }) =>
    lambdaClient.adminConsole.listProjectDirectory.query(target);

  // Terminal calls stay on the administrator API; the server resolves the owner principal per call.
  createTerminalSession = (
    input: AdminDeviceTarget & { cols: number; cwd?: string; rows: number },
  ) => lambdaClient.adminConsole.createTerminalSession.mutate(input);

  readTerminal = (input: AdminTerminalTarget & { cursor: number }) =>
    lambdaClient.adminConsole.readTerminal.mutate(input);

  writeTerminal = (input: AdminTerminalTarget & { data: string }) =>
    lambdaClient.adminConsole.writeTerminal.mutate(input);

  resizeTerminal = (input: AdminTerminalTarget & { cols: number; rows: number }) =>
    lambdaClient.adminConsole.resizeTerminal.mutate(input);

  closeTerminal = (input: AdminTerminalTarget) =>
    lambdaClient.adminConsole.closeTerminal.mutate(input);

  // Closing on unload must survive the page going away, so it gets its own client.
  prepareCloseTerminalOnUnload = async (target: AdminDeviceTarget) => {
    const client = await createKeepaliveLambdaClient();
    return (input: AdminTerminalTarget) =>
      client.adminConsole.closeTerminal.mutate({ ...input, ...target });
  };

  // ── Channel maintenance (same RPCs as `/settings/devices/:id`) ────────────
  //
  // These relay to the device as its OWNER; the administrator only authorises
  // the call. Payloads are the personal route's, so the personal update panels
  // can be reused against another person's machine.

  /** Where the owner's desktop app update stands; never starts a check. */
  getDeviceAppUpdateState = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.getDeviceAppUpdateState.query(target);

  /** Start an update check; a found update downloads on its own. */
  checkDeviceAppUpdate = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.checkDeviceAppUpdate.mutate(target);

  /** Restart the owner's desktop app into its downloaded update. */
  installDeviceAppUpdate = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.installDeviceAppUpdate.mutate(target);

  /** CLI maintenance state of the owner's connection, without a registry check. */
  getDeviceCliUpdateState = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.getDeviceCliUpdateState.query(target);

  /** Ask the owner's machine to compare its CLI with the release registry. */
  checkDeviceCliUpdate = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.checkDeviceCliUpdate.mutate(target);

  /** Restart (and optionally upgrade) the owner's CLI connection. */
  restartDeviceCli = (input: AdminDeviceCliRestartInput) =>
    lambdaClient.adminConsole.restartDeviceCli.mutate(input);

  // ── Workspaces (the "people group" carrier for device sharing) ────────────

  listWorkspaces = (params: { page?: number; pageSize?: number; q?: string } = {}) =>
    lambdaClient.adminConsole.listWorkspaces.query(params);

  listWorkspaceMembers = (workspaceId: string) =>
    lambdaClient.adminConsole.listWorkspaceMembers.query({ workspaceId });

  createWorkspace = (input: { name: string; slug?: string }) =>
    lambdaClient.adminConsole.createWorkspace.mutate(input);

  /** Renames a workspace in place; its slug is untouched, so links keep working. */
  renameWorkspace = (input: { name: string; workspaceId: string }) =>
    lambdaClient.adminConsole.renameWorkspace.mutate(input);

  /**
   * Irreversible: the server unenrolls the workspace's devices and drops their
   * rows before deleting the workspace itself.
   */
  deleteWorkspace = (workspaceId: string) =>
    lambdaClient.adminConsole.deleteWorkspace.mutate({ workspaceId });

  addWorkspaceMember = (input: {
    identity: string;
    role: 'admin' | 'member';
    workspaceId: string;
  }) => lambdaClient.adminConsole.addWorkspaceMember.mutate(input);

  addWorkspaceMembers = (input: {
    role: 'admin' | 'member';
    userIds: string[];
    workspaceId: string;
  }) => lambdaClient.adminConsole.addWorkspaceMembers.mutate(input);

  searchWorkspaceMemberCandidates = (input: { q?: string; workspaceId: string }) =>
    lambdaClient.adminConsole.searchWorkspaceMemberCandidates.query(input);

  updateWorkspaceMemberRole = (input: {
    role: 'admin' | 'member';
    userId: string;
    workspaceId: string;
  }) => lambdaClient.adminConsole.updateWorkspaceMemberRole.mutate(input);

  removeWorkspaceMember = (input: { userId: string; workspaceId: string }) =>
    lambdaClient.adminConsole.removeWorkspaceMember.mutate(input);

  // ── Device shares (admin → workspace) ────────────────────────────────────

  listDeviceShares = (target: AdminDeviceTarget) =>
    lambdaClient.adminConsole.listDeviceShares.query({
      deviceId: target.deviceId,
      ownerId: target.ownerId!,
    });

  shareDeviceToWorkspace = (target: { deviceId: string; ownerId: string; workspaceId: string }) =>
    lambdaClient.adminConsole.shareDeviceToWorkspace.mutate(target);

  revokeDeviceShare = (target: { deviceId: string; ownerId: string; workspaceId: string }) =>
    lambdaClient.adminConsole.revokeDeviceShare.mutate(target);
}

export const adminConsoleService = new AdminConsoleService();
