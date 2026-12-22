import { describe, expect, it } from 'vitest';

import { isExternalConnector } from './externalConnector';

describe('isExternalConnector', () => {
  it('treats a connector whose own metadata carries externalSource as external', () => {
    expect(isExternalConnector({ metadata: { externalSource: 'tellhow' } })).toBe(true);
  });

  it('treats a connector owned by an external agent as external', () => {
    expect(isExternalConnector({ agentExternalSource: 'tellhow', metadata: null })).toBe(true);
  });

  it('treats a connector whose owning agent is known to be external as external', () => {
    // e.g. rows loaded through listByAgent, which carry agentId but no agentExternalSource
    expect(
      isExternalConnector(
        { agentId: 'agent-ext', metadata: { description: 'plain' } },
        { agentIsExternal: true },
      ),
    ).toBe(true);
  });

  it('accepts any non-empty external source string', () => {
    expect(isExternalConnector({ metadata: { externalSource: 'other-platform' } })).toBe(true);
  });

  it('leaves an ordinary connector editable', () => {
    expect(isExternalConnector({ metadata: {} })).toBe(false);
    expect(isExternalConnector({ agentExternalSource: null, metadata: null })).toBe(false);
    expect(isExternalConnector({ metadata: { description: 'plain' } })).toBe(false);
    expect(isExternalConnector({ agentId: 'agent-1', metadata: { description: 'plain' } })).toBe(
      false,
    );
    expect(isExternalConnector(undefined)).toBe(false);
  });

  it('does not flag a base connector when only an unrelated agent is external', () => {
    // A base connector has no owning agent: an external agent signal cannot mark it.
    expect(isExternalConnector({ agentId: null, metadata: {} }, { agentIsExternal: true })).toBe(
      false,
    );
  });

  it('ignores blank or non-string externalSource values', () => {
    expect(isExternalConnector({ metadata: { externalSource: '  ' } })).toBe(false);
    expect(isExternalConnector({ metadata: { externalSource: '' } })).toBe(false);
    expect(isExternalConnector({ metadata: { externalSource: 1 } })).toBe(false);
    expect(isExternalConnector({ agentExternalSource: '  ' })).toBe(false);
    expect(isExternalConnector({ agentExternalSource: 0 as never })).toBe(false);
  });
});
