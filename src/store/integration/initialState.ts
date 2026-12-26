import { createReplicaState, type ReplicaState } from '@/libs/replica';

import type {
  GithubPatStatus,
  ScmConfig,
  ScmIdentityEntry,
  ScmInstallationItem,
} from './projection';

export interface IntegrationState {
  githubPatMap: Record<string, GithubPatStatus>;
  githubPatReplica: ReplicaState<GithubPatStatus>;
  scmConfigMap: Record<string, ScmConfig>;
  scmConfigReplica: ReplicaState<ScmConfig>;
  scmIdentityMap: Record<string, ScmIdentityEntry>;
  scmIdentityReplica: ReplicaState<ScmIdentityEntry>;
  scmInstallationsMap: Record<string, ScmInstallationItem[]>;
  scmInstallationsReplica: ReplicaState<ScmInstallationItem[]>;
}

export const initialIntegrationState: IntegrationState = {
  githubPatMap: {},
  githubPatReplica: createReplicaState(),
  scmConfigMap: {},
  scmConfigReplica: createReplicaState(),
  scmIdentityMap: {},
  scmIdentityReplica: createReplicaState(),
  scmInstallationsMap: {},
  scmInstallationsReplica: createReplicaState(),
};
