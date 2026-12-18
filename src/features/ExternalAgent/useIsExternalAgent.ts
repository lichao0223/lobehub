import { useAgentStore } from '@/store/agent';

/**
 * Whether the agent at `agentId` was synced from an external platform
 * (`agents.metadata.externalSource` non-empty).
 */
export const useIsExternalAgent = (agentId?: string): boolean =>
  useAgentStore((s) => Boolean(agentId && s.agentMap[agentId]?.metadata?.externalSource));
