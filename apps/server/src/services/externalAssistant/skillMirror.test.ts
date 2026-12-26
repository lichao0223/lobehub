// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import type { SkillVisibility } from '@lobechat/types';
import { zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import type { RegistrySkill } from '@/database/models/agentSkillRegistry';

import type { SkillMirrorDeps } from './skillMirror';
import { mirrorAssistantSkills, parseSkillsArchive, toSkillName } from './skillMirror';

const db = {} as LobeChatDatabase;

/**
 * 造一个与对端同形状的技能 ZIP：顶层是目录，每个目录一个 SKILL.md，其它文件是资源。
 *
 * 关键点是**目录名与 frontmatter name 故意不同**——对端 10 个技能里有 4 个是这种，
 * 幂等键必须取 manifest.name 而不是目录名。
 */
const buildArchive = (skills: { directory: string; frontmatter: string; files?: string[] }[]) => {
  const files: Record<string, Uint8Array> = {};
  const encoder = new TextEncoder();

  for (const skill of skills) {
    files[`${skill.directory}/SKILL.md`] = encoder.encode(skill.frontmatter);
    for (const file of skill.files ?? []) {
      files[`${skill.directory}/${file}`] = encoder.encode(`content of ${file}`);
    }
  }

  return Buffer.from(zipSync(files));
};

const skillMd = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

/** 记录 registry 的调用，并用内存 Map 模拟 `(ownerAgentId, name)` 唯一约束。 */
const createRegistry = (initial: { agentId: string; name: string }[] = []) => {
  const rows = new Map<string, RegistrySkill>(
    initial.map(({ agentId, name }, index) => [
      `${agentId}:${name}`,
      {
        content: 'old content',
        description: 'old',
        id: `skill-${index}`,
        latestVersion: 1,
        manifest: { description: 'old', name },
        name,
        ownerAgentId: agentId,
        resources: {},
        source: 'user',
        zipFileHash: 'old-hash',
      } as unknown as RegistrySkill,
    ]),
  );

  return {
    createOwned: vi.fn(async (input: { agentId: string; name: string }) => {
      const key = `${input.agentId}:${input.name}`;
      if (rows.has(key)) {
        const error = Object.assign(new Error('duplicate key'), { code: '23505' });
        throw error;
      }
      const row = {
        ...input,
        id: `new-${rows.size}`,
        latestVersion: 1,
        // 真实 `createOwned` 返回的列里带 ownerAgentId；桩必须一致，否则
        // `listOwned` 过滤不出它们，「第二次同步仍然 unchanged」的断言会假失败。
        ownerAgentId: input.agentId,
      } as unknown as RegistrySkill;
      rows.set(key, row);

      return row;
    }),
    deleteOwned: vi.fn(async (agentId: string, skillId: string) => {
      for (const [key, row] of rows) {
        if (row.ownerAgentId === agentId && row.id === skillId) {
          rows.delete(key);

          return row;
        }
      }

      return undefined;
    }),
    listOwned: vi.fn(async (agentId: string) =>
      [...rows.values()].filter((row) => row.ownerAgentId === agentId),
    ),
    publishVersion: vi.fn(async () => ({}) as RegistrySkill),
    rows,
  };
};

const createDeps = (registry: ReturnType<typeof createRegistry>): SkillMirrorDeps => ({
  registry: registry as unknown as SkillMirrorDeps['registry'],
  storeResources: vi.fn(async () => ({})),
  storeZip: vi.fn(async () => {}),
});

describe('toSkillName', () => {
  it('keeps a Chinese manifest name as the idempotency key', () => {
    expect(toSkillName('架构图生成器', 'architecture-diagram')).toBe('架构图生成器');
  });

  it('falls back to the directory name only when the manifest name is empty', () => {
    expect(toSkillName('', 'tfs-rsmp-ops')).toBe('tfs-rsmp-ops');
  });
});

describe('parseSkillsArchive', () => {
  it('splits one archive into every SKILL.md directory', async () => {
    const entries = await parseSkillsArchive(
      buildArchive([
        {
          directory: 'tellhow-report-workflow',
          frontmatter: skillMd('tellhow-report-workflow', 'A'),
        },
        { directory: 'xlsx', frontmatter: skillMd('xlsx', 'B'), files: ['scripts/run.py'] },
      ]),
    );

    expect(entries.map((entry) => entry.directory).sort()).toEqual([
      'tellhow-report-workflow',
      'xlsx',
    ]);
    expect(entries.find((entry) => entry.directory === 'xlsx')?.parsed.resources.size).toBe(1);
  });

  it('skips a broken directory instead of failing the whole archive', async () => {
    const archive = buildArchive([
      { directory: 'good', frontmatter: skillMd('good', 'ok') },
      // 缺 description → 不符合 skillManifestSchema，必须被跳过而不是整包失败。
      { directory: 'bad', frontmatter: '---\nname: bad\n---\n\n# bad\n' },
    ]);

    const entries = await parseSkillsArchive(archive);

    expect(entries.map((entry) => entry.directory)).toEqual(['good']);
  });
});

describe('mirrorAssistantSkills — 幂等键是 manifest.name（§5.3 坑 C）', () => {
  it('uses the manifest name, not the ZIP directory name', async () => {
    const registry = createRegistry();
    const deps = createDeps(registry);

    await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([
          {
            directory: 'architecture-diagram',
            frontmatter: skillMd('架构图生成器', '把架构描述画成图'),
          },
        ]),
        db,
        userId: 'user-1',
      },
      deps,
    );

    expect(registry.createOwned).toHaveBeenCalledTimes(1);
    expect(registry.createOwned).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        identifier: 'agent-skills:架构图生成器',
        name: '架构图生成器',
      }),
    );
    // 目录名不能成为行名。
    expect(registry.createOwned).not.toHaveBeenCalledWith(
      expect.objectContaining({ name: 'architecture-diagram' }),
    );
  });

  it('is idempotent: re-running the same archive creates nothing new', async () => {
    const registry = createRegistry();
    const deps = createDeps(registry);
    const buffer = buildArchive([
      { directory: 'tfs-create-task', frontmatter: skillMd('tfs-git-task-creator', 'A') },
      { directory: 'generate-ppt', frontmatter: skillMd('ppt-workflow', 'B') },
    ]);

    const first = await mirrorAssistantSkills(
      { agentId: 'agent-1', buffer, db, userId: 'user-1' },
      deps,
    );
    expect(first).toEqual({ created: 2, failed: 0, updated: 0 });

    const second = await mirrorAssistantSkills(
      { agentId: 'agent-1', buffer, db, userId: 'user-1' },
      deps,
    );

    // 目录名与 name 不同也不该重复建：第二次全部 unchanged。
    expect(second).toEqual({ created: 0, failed: 0, updated: 0 });
    expect(registry.createOwned).toHaveBeenCalledTimes(2);
    expect(registry.rows.size).toBe(2);
  });

  it('turns a concurrent duplicate (23505) into a no-op instead of a failure', async () => {
    const registry = createRegistry();
    // 第一次 listOwned 看不到行（模拟并发未提交），createOwned 则撞唯一索引。
    registry.listOwned.mockResolvedValueOnce([] as never);
    registry.createOwned.mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { cause: { code: '23505' } }),
    );

    const result = await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([{ directory: 'x', frontmatter: skillMd('x', 'X') }]),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    expect(result.failed).toBe(0);
  });
});

describe('mirrorAssistantSkills — agent 自有技能（§5.3）', () => {
  it('writes ownerAgentId and never a library skill / binding', async () => {
    const registry = createRegistry();

    await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([{ directory: 'xlsx', frontmatter: skillMd('xlsx', '表格处理') }]),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    const [input] = registry.createOwned.mock.calls[0];
    expect(input.agentId).toBe('agent-1');
    // 该接口本身就是「agent 自有」——没有 bind，也没有入库到公共技能库的路径。
    expect(Object.keys(input)).not.toContain('bind');
    expect(input).not.toHaveProperty('workspaceId');
  });

  it('keeps same-named skills of two assistants separate', async () => {
    const registry = createRegistry();
    const deps = createDeps(registry);
    const buffer = buildArchive([
      { directory: 'shared', frontmatter: skillMd('shared-skill', '共用') },
    ]);

    await mirrorAssistantSkills({ agentId: 'agent-a', buffer, db, userId: 'user-1' }, deps);
    await mirrorAssistantSkills({ agentId: 'agent-b', buffer, db, userId: 'user-1' }, deps);

    expect(registry.createOwned).toHaveBeenCalledTimes(2);
    expect(registry.createOwned).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ agentId: 'agent-a', name: 'shared-skill' }),
    );
    expect(registry.createOwned).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ agentId: 'agent-b', name: 'shared-skill' }),
    );
    expect(registry.rows.size).toBe(2);
  });

  it('publishes a new version when the skill content changed', async () => {
    const registry = createRegistry([{ agentId: 'agent-1', name: 'xlsx' }]);

    const result = await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([{ directory: 'xlsx', frontmatter: skillMd('xlsx', '新描述') }]),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    expect(result.updated).toBe(1);
    expect(registry.publishVersion).toHaveBeenCalledWith('skill-0', 1, expect.any(Object));
    expect(registry.createOwned).not.toHaveBeenCalled();
  });

  it('deletes skills the platform no longer has', async () => {
    const registry = createRegistry([
      { agentId: 'agent-1', name: 'gone-skill' },
      { agentId: 'agent-1', name: 'kept-skill' },
    ]);

    await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([
          { directory: 'kept', frontmatter: skillMd('kept-skill', 'still here') },
        ]),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    expect(registry.deleteOwned).toHaveBeenCalledTimes(1);
    expect(registry.deleteOwned).toHaveBeenCalledWith('agent-1', 'skill-0');
  });

  it('leaves local skills untouched when the archive yields no parsable skill', async () => {
    const registry = createRegistry([{ agentId: 'agent-1', name: 'kept-skill' }]);

    const result = await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        // 一个有效 ZIP，但里面没有任何 SKILL.md。
        buffer: Buffer.from(zipSync({ 'readme.txt': new TextEncoder().encode('nothing here') })),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    expect(result).toEqual({ created: 0, failed: 0, updated: 0 });
    expect(registry.deleteOwned).not.toHaveBeenCalled();
    expect(registry.rows.size).toBe(1);
  });

  it('isolates a single failing skill from the rest', async () => {
    const registry = createRegistry();
    registry.createOwned.mockRejectedValueOnce(new Error('s3 exploded'));

    const result = await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([
          { directory: 'a', frontmatter: skillMd('a-skill', 'A') },
          { directory: 'b', frontmatter: skillMd('b-skill', 'B') },
        ]),
        db,
        userId: 'user-1',
      },
      createDeps(registry),
    );

    expect(result.failed).toBe(1);
    expect(result.created).toBe(1);
  });

  it('passes the requested visibility through', async () => {
    const registry = createRegistry();
    const visibility: SkillVisibility = 'private';

    await mirrorAssistantSkills(
      {
        agentId: 'agent-1',
        buffer: buildArchive([{ directory: 'a', frontmatter: skillMd('a-skill', 'A') }]),
        db,
        userId: 'user-1',
        visibility,
      },
      createDeps(registry),
    );

    expect(registry.createOwned).toHaveBeenCalledWith(expect.objectContaining({ visibility }));
  });
});

describe('createSkillMirrorDeps', () => {
  it('is only built when a skill actually has to be written', async () => {
    // 一个有效 ZIP 但没有任何 SKILL.md：不该去构造对象存储客户端（无 S3 配置时会抛）。
    const result = await mirrorAssistantSkills({
      agentId: 'agent-1',
      buffer: Buffer.from(zipSync({ 'readme.txt': new TextEncoder().encode('nothing') })),
      db,
      userId: 'user-1',
    });

    expect(result).toEqual({ created: 0, failed: 0, updated: 0 });
  });
});
