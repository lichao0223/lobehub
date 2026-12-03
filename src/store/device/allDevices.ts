import type {
  AggregateDeviceListItem,
  AggregateDeviceWorkspace,
  DeviceListItem,
} from '@lobechat/types';

/**
 * UI rows of the cross-workspace aggregate.
 *
 * A workspace row shared from the caller's own personal device is the same
 * machine under a derived identity; the personal row is the one card, so the
 * twin is dropped and its source workspaces are merged into the personal row.
 * Everything is then deduped by `deviceId` — the server already does that, and
 * this is the client-side backstop that guarantees one card per machine.
 *
 * Source workspaces keep only their names, so these rows carry no per-workspace
 * visibility: the detail page reads a personal row's full share entries from
 * the personal list, and the workspace page never uses this aggregate.
 */
export const toAggregateDeviceRows = (rows: AggregateDeviceListItem[]): DeviceListItem[] => {
  const personalDeviceIds = new Set(
    rows.filter((row) => row.scope === 'personal').map((row) => row.deviceId),
  );

  // Sources the shared twins add to the personal card (the aggregate groups by
  // `deviceId`, so the twin's workspaces are not on the personal row itself).
  const sharedSources = new Map<string, AggregateDeviceWorkspace[]>();
  for (const row of rows) {
    if (!row.sharedFromDeviceId || !personalDeviceIds.has(row.sharedFromDeviceId)) continue;
    if (row.scope !== 'workspace') continue;
    sharedSources.set(row.sharedFromDeviceId, [
      ...(sharedSources.get(row.sharedFromDeviceId) ?? []),
      ...row.sharedWorkspaces,
    ]);
  }

  const seen = new Set<string>();
  const devices: DeviceListItem[] = [];

  for (const row of rows) {
    if (
      row.scope === 'workspace' &&
      row.sharedFromDeviceId &&
      personalDeviceIds.has(row.sharedFromDeviceId)
    ) {
      continue;
    }
    if (seen.has(row.deviceId)) continue;
    seen.add(row.deviceId);

    const sources = [
      ...row.sharedWorkspaces,
      ...(row.scope === 'personal' ? (sharedSources.get(row.deviceId) ?? []) : []),
    ];
    devices.push({
      ...row,
      sharedWorkspaces: [...new Map(sources.map((source) => [source.id, source])).values()]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((workspace) => ({
          deviceId: row.deviceId,
          // Placeholder: only the source name is known for aggregate rows.
          visibility: 'public',
          workspaceId: workspace.id,
          workspaceName: workspace.name,
        })),
    });
  }

  return devices;
};
