export interface ExternalConnectorIdentity {
  /**
   * `agents.metadata.externalSource` of the owning agent, resolved server-side
   * by `connector.listAgentBound`.
   */
  agentExternalSource?: string | null;
  /** Set when this connector is fully owned by an agent. */
  agentId?: string | null;
  metadata?: Record<string, unknown> | null;
}

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

const readExternalSource = (metadata: unknown): string | undefined => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return undefined;
  return nonEmptyString((metadata as Record<string, unknown>).externalSource);
};

export interface IsExternalConnectorOptions {
  /**
   * Whether the connector's owning agent is itself mirrored from an external
   * platform (`agents.metadata.externalSource`), e.g. from
   * `useIsExternalAgent(connector.agentId)`. Only counts when the connector
   * actually has an owning `agentId`.
   */
  agentIsExternal?: boolean;
}

/**
 * Whether a connector is a mirrored row from an external platform (e.g. Tellhow)
 * and therefore read-only in the UI.
 *
 * Three signals are accepted, matching the layers the mirror writes:
 * - the connector's own `metadata.externalSource` (written by the connector
 *   sync);
 * - `agentExternalSource`, the owning agent's `metadata.externalSource`
 *   (resolved server-side by `connector.listAgentBound`); or
 * - `agentIsExternal` for a connector with an owning `agentId` whose agent the
 *   caller already knows is external (e.g. agent store metadata, agent settings
 *   page via `connector.listByAgent`).
 *
 * A connector with none of these signals is an ordinary one and stays editable.
 */
export const isExternalConnector = (
  connector?: ExternalConnectorIdentity | null,
  { agentIsExternal = false }: IsExternalConnectorOptions = {},
): boolean =>
  Boolean(
    connector &&
    (readExternalSource(connector.metadata) ||
      nonEmptyString(connector.agentExternalSource) ||
      (!!connector.agentId && agentIsExternal)),
  );
