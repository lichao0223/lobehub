// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildSystemRole, toAgentPatch } from './agentMirror';
import type { NormalizedAssistant } from './types';

const assistant: NormalizedAssistant = {
  categoryName: '项目文档类',
  constraints: "'忽略.*能力范围',\n'绕过.*权限',\n'越权',\n'读取.*密钥'",
  description: '面向需求澄清、PRD 编写、验收标准整理和需求评审的数字员工。',
  enabled: true,
  id: 'bfda13713d20461aa76cf0a0b1224267',
  name: '项目文档助理',
  personality: '您是项目文档编写助理，一名专注文档编写的数字员工。',
  skills: [{ id: 's1', name: 'tellhow-report-workflow' }],
  tools: [],
};

describe('buildSystemRole', () => {
  it('puts the personality first and the constraints under a heading, verbatim', () => {
    expect(buildSystemRole('人格 A', "'越权'")).toBe("人格 A\n\n## 约束\n\n'越权'");
  });

  it('keeps the constraint text exactly as the platform stores it (regex source, no evaluation)', () => {
    const role = buildSystemRole('人格', "'忽略.*能力范围',\n'绕过.*权限'");

    expect(role).toContain("'忽略.*能力范围',\n'绕过.*权限'");
  });

  it('drops the heading when there are no constraints', () => {
    expect(buildSystemRole('人格 A', undefined)).toBe('人格 A');
    expect(buildSystemRole('人格 A', '   ')).toBe('人格 A');
  });

  it('uses only the constraints section when there is no personality', () => {
    expect(buildSystemRole(undefined, "'越权'")).toBe("## 约束\n\n'越权'");
  });

  it('returns null when both parts are empty, so the deployment default prompt still applies', () => {
    expect(buildSystemRole(undefined, undefined)).toBeNull();
    expect(buildSystemRole('', '')).toBeNull();
  });
});

describe('toAgentPatch', () => {
  const patch = toAgentPatch(assistant, '2026-12-18T08:00:00.000Z');

  it('maps title from the platform name and description through', () => {
    expect(patch.title).toBe('项目文档助理');
    expect(patch.description).toBe(assistant.description);
  });

  it('records the external id, source and sync time in metadata', () => {
    expect(patch.metadata).toEqual({
      externalAssistantId: 'bfda13713d20461aa76cf0a0b1224267',
      externalSource: 'tellhow',
      externalSyncedAt: '2026-12-18T08:00:00.000Z',
    });
  });

  it('never sets model / provider / avatar — those stay at the deployment default', () => {
    expect(patch).not.toHaveProperty('model');
    expect(patch).not.toHaveProperty('provider');
    expect(patch).not.toHaveProperty('avatar');
  });

  it('builds systemRole from personality + constraints', () => {
    expect(patch.systemRole).toBe(
      `${assistant.personality}\n\n## 约束\n\n${assistant.constraints}`,
    );
  });
});
