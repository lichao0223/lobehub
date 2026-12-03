import { describe, expect, it } from 'vitest';

import { deviceShareSourceNames } from './deviceShareSources';

const share = (workspaceId: string, workspaceName: string | null) => ({
  deviceId: 'dev-1',
  visibility: 'public' as const,
  workspaceId,
  workspaceName,
});

describe('deviceShareSourceNames', () => {
  it('lists every source workspace, in the order the server returned them', () => {
    expect(
      deviceShareSourceNames({
        sharedWorkspaces: [share('ws-a', 'Devices A'), share('ws-b', 'Devices B')],
      }),
    ).toEqual(['Devices A', 'Devices B']);
  });

  it('falls back to the workspace id when the name is missing', () => {
    expect(deviceShareSourceNames({ sharedWorkspaces: [share('ws-a', null)] })).toEqual(['ws-a']);
  });

  it('returns nothing for a device that only exists personally', () => {
    expect(deviceShareSourceNames({})).toEqual([]);
  });
});
