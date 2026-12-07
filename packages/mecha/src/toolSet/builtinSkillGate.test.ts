import { ArtifactsIdentifier, TfsIdentifier } from '@lobechat/builtin-skills/manifests';
import { AgentPluginEntrySchema, getBuiltinOverrides, setBuiltinPluginMode } from '@lobechat/types';
import { describe, expect, it } from 'vitest';

import { getImplicitBuiltinSkillIds, getLegacyDisabledBuiltinSkillIds } from './builtinSkillGate';

describe('agent-scoped builtin skill choices', () => {
  const id = 'lobe-artifacts';
  const oldUninstalls = [id, 'some-tool'];

  it('keeps previous installs and implicit defaults off until this agent chooses again', () => {
    for (const plugins of [[], [id], [{ identifier: id, mode: 'auto' as const }]]) {
      expect(getLegacyDisabledBuiltinSkillIds(oldUninstalls, getBuiltinOverrides(plugins))).toEqual(
        [id],
      );
    }
  });

  it('round trips a new choice, independently of other agents and ordinary tools', () => {
    const oldPlugins = ['unrelated', id];
    const next = setBuiltinPluginMode(oldPlugins, id, 'auto').map((item) =>
      AgentPluginEntrySchema.parse(item),
    );
    expect(next[0]).toBe('unrelated');
    expect(getLegacyDisabledBuiltinSkillIds(oldUninstalls, getBuiltinOverrides(next))).toEqual([]);
    expect(
      getLegacyDisabledBuiltinSkillIds(oldUninstalls, getBuiltinOverrides(oldPlugins)),
    ).toEqual([id]);
    expect(setBuiltinPluginMode(next, id, 'disabled')[1]).toMatchObject({
      identifier: id,
      mode: 'disabled',
    });
  });
});

describe('getImplicitBuiltinSkillIds', () => {
  const agentMode = { toolMode: 'agent' as const };
  const newAgent = '2026-12-01T00:00:00Z';
  const oldAgent = '2026-11-01T00:00:00Z';

  it('offers tfs without opt-in, including to agents created after the opt-in cutoff', () => {
    expect(getImplicitBuiltinSkillIds(newAgent, agentMode)).toEqual([TfsIdentifier]);
    expect(getImplicitBuiltinSkillIds(oldAgent, agentMode)).toContain(TfsIdentifier);
  });

  it('gives nothing implicit in manual mode or a chat-mode run', () => {
    expect(
      getImplicitBuiltinSkillIds(oldAgent, { ...agentMode, skillActivateMode: 'manual' }),
    ).toEqual([]);
    expect(getImplicitBuiltinSkillIds(newAgent, { toolMode: 'chat' })).toEqual([]);
  });

  it('keeps the legacy set to agents created before the cutoff', () => {
    expect(getImplicitBuiltinSkillIds(newAgent, agentMode)).not.toContain(ArtifactsIdentifier);
    expect(getImplicitBuiltinSkillIds(oldAgent, agentMode)).toContain(ArtifactsIdentifier);
  });
});
