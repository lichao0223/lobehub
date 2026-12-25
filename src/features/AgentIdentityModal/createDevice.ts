import type { DeviceListItem, DeviceScope, LobeAgentAgencyConfig } from '@lobechat/types';

import type { CreateAgentCloudHostState } from '@/business/client/hooks/useBusinessCreateAgentCloudHost';
import { devicePoolForAgent } from '@/features/ExecutionTargetPicker';

/**
 * Where a new agent runs, as the create form offers it. `cloudHost` is a
 * managed cloud device provisioned for the agent right after it is created,
 * where the deployment offers one (see `useBusinessCreateAgentCloudHost`).
 */
export type CreateAgentDevice = 'auto' | 'cloudHost' | 'local' | 'sandbox';

/** An existing device the create-agent form binds the new agent to directly. */
export interface PreboundAgentDevice {
  deviceId: string;
  displayName?: string | null;
  isCloud?: boolean;
  visibility?: 'private' | 'public';
}

/**
 * An existing device picked on the create form's device list. It is bound
 * directly (`executionTarget: 'device'`) instead of a built-in target row.
 */
export interface SelectedAgentDevice {
  deviceId: string;
  scope?: DeviceScope;
  visibility?: 'private' | 'public';
}

/**
 * The rows in reading order: auto (the user's online device, else the cloud
 * sandbox) first, this computer
 * where there is one (the desktop app), then the cloud sandbox. The cloud host
 * leads the list once the account can choose it; while it is only locked for
 * the account it stays last, listed so the form says the host exists; a
 * deployment without hosts lists none. The web never points at the desktop
 * app here: its answer to "where does it run" is the cloud.
 */
export const resolveCreateAgentDeviceOptions = (
  desktop: boolean,
  cloudHost: CreateAgentCloudHostState = 'hidden',
): CreateAgentDevice[] => {
  const base: CreateAgentDevice[] = desktop ? ['auto', 'local', 'sandbox'] : ['auto', 'sandbox'];
  if (cloudHost === 'available') return ['cloudHost', ...base];
  if (cloudHost === 'locked') return [...base, 'cloudHost'];
  return base;
};

/**
 * The existing devices the create form offers: the ones the new agent's runs
 * can reach (`devicePoolForAgent`). A workspace agent only sees its own
 * workspace's pool, so a row naming another workspace is dropped even if a
 * caller passed the cross-workspace aggregate.
 */
export const resolveCreateAgentDevicePool = (
  devices: DeviceListItem[] | undefined,
  workspaceAgent: boolean,
  activeWorkspaceId?: string,
): DeviceListItem[] => {
  const scoped =
    workspaceAgent && activeWorkspaceId
      ? (devices ?? []).filter(
          (device) =>
            device.scope !== 'workspace' ||
            !device.workspaceId ||
            device.workspaceId === activeWorkspaceId,
        )
      : devices;

  return devicePoolForAgent(scoped, workspaceAgent);
};

/**
 * The row an arrow key moves to, among the rows that can be chosen: a locked
 * row is skipped, and the ends wrap around as in a native radio group.
 * Undefined for any other key.
 */
export const stepCreateAgentDevice = (
  value: CreateAgentDevice,
  key: string,
  options: CreateAgentDevice[],
  locked?: CreateAgentDevice,
): CreateAgentDevice | undefined => {
  const step =
    key === 'ArrowDown' || key === 'ArrowRight'
      ? 1
      : key === 'ArrowUp' || key === 'ArrowLeft'
        ? -1
        : 0;
  if (!step) return undefined;

  const selectable = options.filter((option) => option !== locked);
  const index = selectable.indexOf(value);
  return selectable[(index + step + selectable.length) % selectable.length];
};

/**
 * The `agencyConfig` a new agent is created with. `local` carries this
 * machine's gateway device id when it is known, so a run dispatched from the
 * web can still route to this desktop. `cloudHost` binds the host once it is
 * provisioned; until then the agent runs on `auto`, as it does when the user
 * leaves the provisioning without a host. `device` binds an existing device
 * picked on the form. No pick writes `none`: an agent in agent mode always has
 * somewhere to run (`keepsNoneTarget`).
 */
export const createAgentDeviceAgencyConfig = (
  device: CreateAgentDevice | 'device',
  boundDeviceId?: string,
): LobeAgentAgencyConfig => {
  if (device === 'cloudHost' || device === 'device') {
    return boundDeviceId
      ? { boundDeviceId, executionTarget: 'device' }
      : { executionTarget: 'auto' };
  }
  return device === 'local' && boundDeviceId
    ? { boundDeviceId, executionTarget: 'local' }
    : { executionTarget: device };
};

/**
 * A new agent always has somewhere to run, so it opens on its chat, ready for
 * its first task.
 */
export const resolveCreatedAgentPath = (agentId: string) => `/agent/${agentId}`;
