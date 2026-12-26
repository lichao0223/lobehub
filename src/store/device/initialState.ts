import type { AggregateDeviceListItem, DeviceListItem, DeviceMetricSeries } from '@lobechat/types';

import { createReplicaState, type ReplicaState } from '@/libs/replica';

export interface DeviceState {
  /**
   * `allDevicesMap.all`: the personal-scope aggregate across every workspace
   * (own devices + visible workspace devices, deduped with source workspaces).
   * A separate, identity-partitioned replica — never mixed with
   * `deviceListMap`.
   */
  allDevicesMap: Record<string, AggregateDeviceListItem[]>;
  /** Replica bookkeeping for `allDevicesMap`. */
  allDevicesReplica: ReplicaState<AggregateDeviceListItem[]>;
  /**
   * `deviceListMap.all`: every device of the active scope, or `undefined` until
   * the persisted copy or the server answers. Read it through `deviceSelectors`.
   */
  deviceListMap: Record<string, DeviceListItem[]>;
  /** Replica bookkeeping for `deviceListMap`. */
  deviceListReplica: ReplicaState<DeviceListItem[]>;
  /** Health series per `deviceMetricSeriesKey`; read it through `deviceSelectors.getMetricSeries`. */
  deviceMetricSeriesMap: Record<string, DeviceMetricSeries>;
  /** Replica bookkeeping for `deviceMetricSeriesMap`. */
  deviceMetricSeriesReplica: ReplicaState<DeviceMetricSeries>;
}

export const initialState: DeviceState = {
  allDevicesMap: {},
  allDevicesReplica: createReplicaState(),
  deviceListMap: {},
  deviceListReplica: createReplicaState(),
  deviceMetricSeriesMap: {},
  deviceMetricSeriesReplica: createReplicaState(),
};
