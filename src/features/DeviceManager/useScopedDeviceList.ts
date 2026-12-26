'use client';

import type { DeviceScope } from '@lobechat/types';

import { useActiveWorkspaceId } from '@/business/client/hooks/useActiveWorkspaceId';
import { devicePoolForAgent } from '@/features/ExecutionTargetPicker';
import { useAllWorkspacesDeviceList, useDeviceList } from '@/store/device';

/**
 * The device list a scope's surfaces read, and the pool its runs can reach.
 *
 * A workspace scope lists the active workspace (`useDeviceList`). A personal
 * scope — a personal agent, or a personal project — reads the cross-workspace
 * aggregate instead: a machine shared to one of the person's workspaces is
 * reachable from a personal run — the server routes by the device's own
 * workspace — so it must be pickable without entering that workspace. Same
 * rule as the chat-input switcher.
 *
 * Both hooks stay mounted; the aggregate is gated off for a workspace scope,
 * whose identity cannot reach the rows another workspace owns.
 */
export const useScopedDeviceList = (scope: DeviceScope) => {
  const isWorkspace = scope === 'workspace';
  const scopeDeviceList = useDeviceList();
  const aggregateDeviceList = useAllWorkspacesDeviceList({ enabled: !isWorkspace });
  const list = isWorkspace ? scopeDeviceList : aggregateDeviceList;

  return { ...list, pool: devicePoolForAgent(list.data, isWorkspace) };
};

/**
 * The ambient scope: the workspace the current URL names, or personal. A
 * project row carries no workspace id — the server lists projects under the
 * request's workspace — so the ambient scope is the project's own.
 */
const useDeviceScope = (): DeviceScope => (useActiveWorkspaceId() ? 'workspace' : 'personal');

/**
 * The device list a project's surfaces read — its runner menu, its settings and
 * the "add execution environment" picker alike. The project's own scope decides
 * the pool, so a personal project can reach the machines its workspaces shared
 * with it and point one at a folder.
 */
export const useProjectDeviceList = () => useScopedDeviceList(useDeviceScope());
