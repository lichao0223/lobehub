import type { NasBindingItem } from '@lobechat/types';

import { createReplicaState, type ReplicaState } from '@/libs/replica';
import type { NasSourceOption } from '@/services/nas';

export interface NasState {
  /** Bindings per knowledge base (replica view). */
  bindingsMap: Record<string, NasBindingItem[]>;
  /** Local-first bookkeeping for `bindingsMap`. */
  bindingsReplica: ReplicaState<NasBindingItem[]>;
  /** Binding ids with a write request in flight, for disabled buttons. */
  pendingBindingIds: string[];
  /** Sources under the shared `all` key (replica view). */
  sourcesMap: Record<string, NasSourceOption[]>;
  /** Local-first bookkeeping for `sourcesMap`. */
  sourcesReplica: ReplicaState<NasSourceOption[]>;
}

export const initialState: NasState = {
  bindingsMap: {},
  bindingsReplica: createReplicaState(),
  pendingBindingIds: [],
  sourcesMap: {},
  sourcesReplica: createReplicaState(),
};
