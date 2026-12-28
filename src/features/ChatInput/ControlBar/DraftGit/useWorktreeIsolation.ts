import { requiresIsolatedWorktree } from '@lobechat/types';
import { useEffect, useState } from 'react';

import { deviceService } from '@/services/device';
import { deviceSelectors, useDeviceStore } from '@/store/device';
import type { DeviceState } from '@/store/device/initialState';

/** Which copy the tooltip and the ARIA name render. */
export type WorktreeToggleState = 'on' | 'off' | 'shared';

export interface WorktreeToggleView {
  /** False on a workspace-shared machine: it is on by policy, not by preference. */
  interactive: boolean;
  on: boolean;
  /** Rendered only on a shared machine; personal devices keep the old tooltip. */
  runningCount: number;
  state: WorktreeToggleState;
}

/**
 * The "New worktree" switch's presentation, as a pure function of the member's
 * preference, whether the target machine is admin-shared, and how many
 * conversations already run in this directory.
 *
 * On a workspace-shared machine the switch reads as on and does not toggle:
 * several members use the same physical checkout, so the server forces a
 * worktree there whatever this member's preference says. The reason lives in the tooltip,
 * together with the running count once more than one conversation shares the
 * directory, because both explain the same rule.
 */
export const describeWorktreeToggle = ({
  enabled,
  ready,
  running,
  shared,
}: {
  enabled: boolean;
  ready: boolean;
  running: number;
  shared: boolean;
}): WorktreeToggleView => {
  if (shared) {
    // "Multiple" means more than one: a single other conversation is not a crowd.
    return {
      interactive: false,
      on: true,
      runningCount: running > 1 ? running : 0,
      state: 'shared',
    };
  }

  return {
    interactive: ready,
    on: enabled,
    runningCount: 0,
    state: enabled ? 'on' : 'off',
  };
};

/**
 * Whether `deviceId` is a machine shared with a workspace — the same verdict
 * the server enforces (`requiresIsolatedWorktree`, reading the row's
 * `visibility` / `share_origin`).
 *
 * The row is read from the active scope first and from the cross-workspace
 * aggregate second: a personal-scope conversation can target a workspace device
 * (T-240), and only the aggregate carries that row there. Every decision that
 * follows this rule — the switch's forced-on state, and forcing the worktree at
 * send time — reads it through here, or the two disagree.
 */
export const selectDeviceSharedWithWorkspace =
  (deviceId: string | undefined) =>
  (s: DeviceState): boolean => {
    if (deviceId == null) return false;
    const scoped = deviceSelectors.getDeviceById(deviceId)(s);
    const aggregate = deviceSelectors.allDevicesList(s).find((row) => row.deviceId === deviceId);
    return requiresIsolatedWorktree(scoped) || requiresIsolatedWorktree(aggregate);
  };

/**
 * Whether the device behind the switch is shared with the workspace, plus how
 * many conversations already run in this directory.
 *
 * The count comes from the same `countRunningTopicsInDirectory` read the send-time
 * branch-switch confirmation uses — one concurrency source, not a second gate.
 * It is only read on a shared machine, and a failed read leaves the switch
 * readable: the count is a hint, not a condition.
 */
export const useWorktreeIsolation = (deviceId: string | undefined, path: string) => {
  const shared = useDeviceStore(selectDeviceSharedWithWorkspace(deviceId));
  // Keyed so switching directories never shows the previous directory's count.
  const [counted, setCounted] = useState<{ count: number; key: string }>();
  const key = `${deviceId ?? ''}::${path}`;

  useEffect(() => {
    if (!shared || !deviceId) return;

    let alive = true;
    deviceService
      .countRunningTopicsInDirectory(deviceId, path)
      .then((count) => {
        if (alive) setCounted({ count, key });
      })
      .catch((error) => {
        console.warn('[WorktreeToggle] could not count running topics', error);
      });
    return () => {
      alive = false;
    };
  }, [shared, deviceId, path, key]);

  return { running: counted?.key === key ? counted.count : 0, shared };
};
