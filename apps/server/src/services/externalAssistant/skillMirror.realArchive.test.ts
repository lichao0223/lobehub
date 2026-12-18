// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseSkillsArchive, toSkillName } from './skillMirror';

/**
 * 用对端真实导出的技能 ZIP（`/tmp/skills.zip`，来自
 * `GET {gateway}/dev/de/digital-employees/{assistantId}/skills-zip-public`）验证拆包。
 *
 * 这个文件不在仓库里，所以没有它时整组跳过——CI 上仍然只跑合成 ZIP 的那些用例。
 * 本地手工跑：
 *   curl -s http://192.168.63.22:14010/dev/de/digital-employees/<id>/skills-zip-public -o /tmp/skills.zip
 *   bunx vitest run apps/server/src/services/externalAssistant/skillMirror.realArchive.test.ts
 */
const ARCHIVE = '/tmp/skills.zip';

const readArchive = (): Buffer | undefined => {
  try {
    return readFileSync(ARCHIVE);
  } catch {
    return undefined;
  }
};

const buffer = readArchive();

describe.skipIf(!buffer)('real platform archive', () => {
  it('splits the 10-skill archive into 10 parsable skills', async () => {
    const entries = await parseSkillsArchive(buffer!);

    expect(entries).toHaveLength(10);
    // 每个技能都必须有自己的 zipHash（重打包是确定性的，同内容哈希一致）。
    const hashes = new Set(entries.map((entry) => entry.parsed.zipHash));
    expect(hashes.size).toBe(10);
  });

  it('keys idempotency on manifest.name where it differs from the directory', async () => {
    const entries = await parseSkillsArchive(buffer!);
    const byDirectory = new Map(entries.map((entry) => [entry.directory, entry]));

    // 对端实测：目录名 architecture-diagram 的 frontmatter name 是「架构图生成器」。
    const architecture = byDirectory.get('architecture-diagram');
    expect(architecture).toBeDefined();
    expect(toSkillName(architecture!.parsed.manifest.name, 'architecture-diagram')).toBe(
      '架构图生成器',
    );

    // 目录名 tfs-create-task → tfs-git-task-creator。
    const tfs = byDirectory.get('tfs-create-task');
    expect(tfs).toBeDefined();
    expect(toSkillName(tfs!.parsed.manifest.name, 'tfs-create-task')).toBe('tfs-git-task-creator');

    // 目录名 generate-ppt → ppt-workflow。
    const ppt = byDirectory.get('generate-ppt');
    expect(ppt).toBeDefined();
    expect(toSkillName(ppt!.parsed.manifest.name, 'generate-ppt')).toBe('ppt-workflow');
  });

  it('falls back to the directory name for the SKILL.md without frontmatter', async () => {
    const entries = await parseSkillsArchive(buffer!);
    const entry = entries.find((item) => item.directory === 'tfs-rsmp-ops');

    expect(entry).toBeDefined();
    expect(toSkillName(entry!.parsed.manifest.name, 'tfs-rsmp-ops')).toBe('tfs-rsmp-ops');
  });

  it('carries the resource files of each skill through the split', async () => {
    const entries = await parseSkillsArchive(buffer!);
    const byDirectory = new Map(entries.map((entry) => [entry.directory, entry]));

    // 实测资源数（SKILL.md 之外的文件）：xlsx 53、generate-ppt 7、th-dc-build-template 5。
    expect(byDirectory.get('xlsx')!.parsed.resources.size).toBe(53);
    expect(byDirectory.get('generate-ppt')!.parsed.resources.size).toBe(7);
    expect(byDirectory.get('th-dc-build-template')!.parsed.resources.size).toBe(5);
  });
});
