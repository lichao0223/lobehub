import { RedisKeys } from '@/server/modules/Redis';

import { claimRedisOnce } from './cache';
import { getRedisServiceClient } from './client';

const client = () => getRedisServiceClient('nasSweep');

/** One 60 second cluster-wide lease for the opportunistic NAS sweep. */
export const nasSweep = {
  async claimSweep() {
    return claimRedisOnce(await client(), RedisKeys.nasSweep.sweep(), 60_000);
  },
};
