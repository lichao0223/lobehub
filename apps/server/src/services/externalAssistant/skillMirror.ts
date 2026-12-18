/**
 * CUST-029: 对端技能 ZIP → agent 自有技能。
 *
 * 与「库技能」的区别（设计文档 §5.3）：
 * - 写 `owner_agent_id = agentId`，agent 直接用，不需要 `agent_skill_bindings`；
 * - **不以全局库身份存在**，所以别的 agent / 技能页看不到它们；
 * - 幂等键是 `manifest.name`（SKILL.md 里 frontmatter 的 name），**不是** ZIP 目录名——
 *   对端实测有 4 个目录名与 name 不一致（`architecture-diagram` → 「架构图生成器」、
 *   `tfs-create-task` → `tfs-git-task-creator` 等）。
 *
 * 坑 A / B / C（设计文档 §5.3）：
 * - A：公开 REST 两条路都不适用（`POST /api/v1/agents` 不收 metadata；skills import 的
 *   `parseZipPackage` 只取第一个 SKILL.md），所以全部走服务层模型；
 * - B：一个 ZIP 里有多个技能目录，`readGitHubArchive` 拆包后逐个 `parseGitHubDirectory`；
 * - C：目录名与 `manifest.name` 不一致时幂等键必须取后者，否则每次登录都重复建技能。
 */
import { buildAgentSkillIdentifier } from '@lobechat/const';
import { type LobeChatDatabase } from '@lobechat/database';
import { type ParsedZipSkill, type SkillResourceMeta, type SkillVisibility } from '@lobechat/types';
import debug from 'debug';

import { AgentSkillRegistryModel, type RegistrySkill } from '@/database/models/agentSkillRegistry';
import { FileService } from '@/server/services/file';
import { readGitHubArchive } from '@/server/services/skill/githubArchive';
import { SkillParser } from '@/server/services/skill/parser';
import { SkillResourceService } from '@/server/services/skill/resource';

const log = debug('lobe-chat:service:external-assistant');

export interface ParsedSkillEntry {
  /** SKILL.md 所在目录（ZIP 内相对路径），仅用于日志与兜底名。 */
  directory: string;
  parsed: ParsedZipSkill;
}

/**
 * 拆包：一个 ZIP → 多个技能。
 *
 * `fallbackName` 用目录名，只在对端 SKILL.md 既没有 frontmatter name、也没有 `# H1`
 * 时生效（实测 `tfs-rsmp-ops` 就是这种情况）。任一目录解析失败只跳过该目录。
 */
export const parseSkillsArchive = async (buffer: Buffer): Promise<ParsedSkillEntry[]> => {
  const directories = await readGitHubArchive(buffer);
  const parser = new SkillParser();
  const entries: ParsedSkillEntry[] = [];

  for (const [directory, dir] of directories) {
    try {
      const parsed = await parser.parseGitHubDirectory(dir, directory.split('/').at(-1));
      entries.push({ directory, parsed });
    } catch (error) {
      // 一个坏技能不能挡住同一助理的其它技能（§3.4）。
      log('skip unparsable skill directory %s: %o', directory, error);
    }
  }

  return entries;
};

/**
 * 幂等键：`manifest.name`，只做最小规范化（压缩空白 + 限长）。
 *
 * 不做 slug 化：对端 name 可能是中文（「架构图生成器」），转写会丢语义，而幂等只需要
 * 「同一输入得到同一输出」。唯一性由 `(owner_agent_id, name)` 唯一索引保证，因此
 * 查询侧与写入侧必须用同一个函数。
 */
export const toSkillName = (manifestName: string, fallback: string): string => {
  const name = (manifestName || fallback).trim().replaceAll(/\s+/g, ' ');

  return name.slice(0, 200);
};

export interface SkillMirrorResult {
  created: number;
  failed: number;
  updated: number;
}

/**
 * 技能镜像依赖。生产路径由此拿到真实模型与对象存储；单测注入假实现，避免为了验证
 * 「幂等键 / 归属」而启动 S3。
 */
export interface SkillMirrorDeps {
  registry: Pick<
    AgentSkillRegistryModel,
    'createOwned' | 'deleteOwned' | 'listOwned' | 'publishVersion'
  >;
  storeResources: (
    zipHash: string,
    files: Map<string, Buffer>,
  ) => Promise<Record<string, SkillResourceMeta>>;
  /** 把重打包后的技能 ZIP 落到 `global_files`（`zip_file_hash` 的外键目标）。 */
  storeZip: (zipHash: string, parsed: ParsedZipSkill) => Promise<void>;
}

/** 生产实现：真实模型 + 真实对象存储。 */
export const createSkillMirrorDeps = (
  db: LobeChatDatabase,
  userId: string,
  workspaceId?: string,
): SkillMirrorDeps => {
  const resourceService = new SkillResourceService(db, userId, workspaceId);
  const fileService = new FileService(db, userId, workspaceId);

  return {
    registry: new AgentSkillRegistryModel(db, userId, workspaceId),
    storeResources: (zipHash, files) => resourceService.storeResources(zipHash, files),
    storeZip: async (zipHash, parsed) => {
      if (!parsed.skillZipBuffer) return;
      const key = `skills/zip/${zipHash}.zip`;
      await fileService.uploadBuffer(key, parsed.skillZipBuffer, 'application/zip');
      await fileService.createGlobalFile({
        fileHash: zipHash,
        fileType: 'application/zip',
        metadata: { dirname: 'skills/zip', filename: `${zipHash}.zip`, path: key },
        size: parsed.skillZipBuffer.length,
        url: key,
      });
    },
  };
};

/**
 * 把一个助理的全部技能写进它的自有技能集。
 *
 * 语义是「覆盖」：
 * - name 命中已有行 → 内容变了才 `publishVersion` 出新版本；
 * - 本轮没出现的旧自有技能 → 删掉（对端已经没有这个技能了）。
 *
 * 只有 `parseSkillsArchive` 至少解析出一个技能时才做这轮覆盖：ZIP 整体坏了（下载成功
 * 但不是有效压缩包）时不能把本地技能当成「对端为空」全清空（§3.4）。
 */
export const mirrorAssistantSkills = async (
  params: {
    agentId: string;
    buffer: Buffer;
    db: LobeChatDatabase;
    userId: string;
    visibility?: SkillVisibility;
    workspaceId?: string;
  },
  deps?: SkillMirrorDeps,
): Promise<SkillMirrorResult> => {
  const { agentId, buffer, db, userId, visibility = 'public', workspaceId } = params;

  const entries = await parseSkillsArchive(buffer);
  if (entries.length === 0) {
    log(
      'skill archive of agent %s yielded no parsable skill, leave local skills untouched',
      agentId,
    );
    return { created: 0, failed: 0, updated: 0 };
  }

  // 生产依赖延后构造：它会把对象存储客户端建起来，而没有任何技能的轮次不该碰它。
  let resolved = deps;
  const getDeps = () => (resolved ??= createSkillMirrorDeps(db, userId, workspaceId));

  const existingByName = new Map(
    (await getDeps().registry.listOwned(agentId)).map((s) => [s.name, s]),
  );

  const result: SkillMirrorResult = { created: 0, failed: 0, updated: 0 };
  const seen = new Set<string>();

  for (const { directory, parsed } of entries) {
    const name = toSkillName(parsed.manifest.name, directory.split('/').at(-1) ?? 'skill');

    // 同一 ZIP 里两个目录解析成同一个 name：只写一次（后者覆盖前者）。
    if (seen.has(name)) continue;
    seen.add(name);

    try {
      const outcome = await writeSkill({
        agentId,
        deps: getDeps(),
        existing: existingByName.get(name),
        name,
        parsed,
        visibility,
      });
      if (outcome !== 'unchanged') result[outcome] += 1;
    } catch (error) {
      // 单个技能失败只跳过它自己（§3.4）。
      result.failed += 1;
      log('failed to mirror skill %s of agent %s: %o', name, agentId, error);
    }
  }

  for (const [name, skill] of existingByName) {
    if (seen.has(name)) continue;

    try {
      await getDeps().registry.deleteOwned(agentId, skill.id);
    } catch (error) {
      result.failed += 1;
      log('failed to delete stale skill %s of agent %s: %o', name, agentId, error);
    }
  }

  return result;
};

/**
 * 写入（或更新）一个技能。
 *
 * 抽出来是为了让主循环只负责编排与失败隔离。`unchanged` 不落库：一次 SSO 登录触发
 * 全量同步，绝大多数技能的包没变。
 */
async function writeSkill(params: {
  agentId: string;
  deps: SkillMirrorDeps;
  existing?: RegistrySkill;
  name: string;
  parsed: ParsedZipSkill;
  visibility: SkillVisibility;
}): Promise<'created' | 'unchanged' | 'updated'> {
  const { agentId, deps, existing, name, parsed, visibility } = params;

  if (
    existing &&
    parsed.zipHash &&
    existing.zipFileHash === parsed.zipHash &&
    existing.content === parsed.content
  )
    return 'unchanged';

  // `zip_file_hash` 外键指向 `global_files`，包本身必须先落到对象存储。
  const zipFileHash = parsed.zipHash ?? existing?.zipFileHash ?? null;
  if (parsed.zipHash) await deps.storeZip(parsed.zipHash, parsed);

  const resources =
    parsed.resources.size > 0 && parsed.zipHash
      ? await deps.storeResources(parsed.zipHash, parsed.resources)
      : {};

  const pkg = {
    content: parsed.content,
    description: parsed.manifest.description,
    manifest: parsed.manifest,
    resources,
    zipFileHash,
  };

  if (existing) {
    const updated = await deps.registry.publishVersion(
      existing.id,
      existing.latestVersion ?? 0,
      pkg,
    );

    // 并发同步（同一个人两个浏览器同时登录）会撞上 stale：对方刚写了新版本，
    // 内容一样，跳过即可，不当作失败。
    return updated === 'stale' || updated === undefined ? 'unchanged' : 'updated';
  }

  try {
    await deps.registry.createOwned({
      ...pkg,
      agentId,
      identifier: buildAgentSkillIdentifier(name),
      name,
      visibility,
    });

    return 'created';
  } catch (error) {
    // 并发创建撞唯一索引 `(owner_agent_id, name)`：对方已经建好，本轮跳过。
    if (isUniqueViolation(error)) return 'unchanged';
    throw error;
  }
}

/** PostgreSQL 唯一约束冲突（含被 drizzle 包了一层 cause 的形态）。 */
const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: string })?.code === '23505' ||
  (error as { cause?: { code?: string } })?.cause?.code === '23505';
