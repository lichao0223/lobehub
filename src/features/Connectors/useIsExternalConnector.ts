'use client';

import { useIsExternalAgent } from '@/features/ExternalAgent/useIsExternalAgent';
import {
  type ExternalConnectorIdentity,
  isExternalConnector,
} from '@/store/tool/slices/connector/externalConnector';

/**
 * The single read-only criterion shared by the MCP list rows
 * (`AgentConnectorItem`) and `ConnectorDetail`, so a list row and its detail
 * never disagree.
 *
 * A connector is read-only when either the connector itself or the agent that
 * owns it was mirrored from an external platform. The connector-level signals
 * come from the row; the agent-level signal falls back to the agent store for
 * rows that do not carry the server-resolved `agentExternalSource` (e.g. rows
 * loaded through `connector.listByAgent`).
 */
export const useIsExternalConnector = (connector?: ExternalConnectorIdentity | null): boolean => {
  const agentIsExternal = useIsExternalAgent(connector?.agentId ?? undefined);
  return isExternalConnector(connector, { agentIsExternal });
};
