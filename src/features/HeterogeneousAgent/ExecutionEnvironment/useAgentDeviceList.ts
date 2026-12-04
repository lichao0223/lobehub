'use client';

import type { DeviceScope } from '@lobechat/types';

import { devicePoolForAgent } from '@/features/ExecutionTargetPicker';
import { useAllWorkspacesDeviceList, useDeviceList } from '@/store/device';

/**
 * The device list an agent's screens read, and the pool its runs can reach.
 *
 * A workspace agent lists the active workspace (`useDeviceList`). A personal
 * agent reads the cross-workspace aggregate instead: a machine shared to one of
 * their workspaces is reachable from a personal run — the server routes by the
 * device's own workspace — so it must be pickable without entering that
 * workspace. Same rule as the chat-input switcher.
 *
 * Both hooks stay mounted; the aggregate is gated off for a workspace agent,
 * whose identity cannot reach the rows another workspace owns.
 */
export const useAgentDeviceList = (scope: DeviceScope) => {
  const isWorkspaceAgent = scope === 'workspace';
  const scopeDeviceList = useDeviceList();
  const aggregateDeviceList = useAllWorkspacesDeviceList({ enabled: !isWorkspaceAgent });
  const list = isWorkspaceAgent ? scopeDeviceList : aggregateDeviceList;

  return { ...list, pool: devicePoolForAgent(list.data, isWorkspaceAgent) };
};
