// @vitest-environment node
import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { type SkillHubClient } from './client';
import { MAX_FILE_COUNT, MAX_TOTAL_SIZE, SkillHubInstaller } from './installer';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  findByIdentifier: vi.fn(),
  findByName: vi.fn(),
  replaceImportedSkill: vi.fn(),
  storeResources: vi.fn(),
}));

vi.mock('@/database/models/agentSkill', () => ({
  AgentSkillModel: class {
    create = mocks.create;
    findByIdentifier = mocks.findByIdentifier;
    findByName = mocks.findByName;
    replaceImportedSkill = mocks.replaceImportedSkill;
    withImportLock = (write: (model: unknown) => Promise<unknown>) => write(this);
  },
}));

vi.mock('@/server/services/skill/resource', () => ({
  SkillResourceService: class {
    storeResources = mocks.storeResources;
  },
}));

const sha256 = (content: string) => createHash('sha256').update(content).digest('hex');

const SKILL_MD = `---
name: Demo Skill
description: A demo skill
---

# Demo Skill

Use it.
`;

const SCRIPT = 'print("hello")\n';

const files = [
  { path: 'SKILL.md', sha256: sha256(SKILL_MD), size: Buffer.byteLength(SKILL_MD) },
  { path: 'scripts/run.py', sha256: sha256(SCRIPT), size: Buffer.byteLength(SCRIPT) },
];

const contents: Record<string, string> = { 'SKILL.md': SKILL_MD, 'scripts/run.py': SCRIPT };

const client = (overrides?: {
  downloadFile?: (slug: string, path: string, version: string) => Promise<Buffer>;
  files?: { path: string; sha256?: string; size: number }[];
  version?: string;
}) =>
  ({
    downloadFile: vi.fn(
      overrides?.downloadFile ??
        (async (_slug: string, path: string) => Buffer.from(contents[path] ?? '')),
    ),
    getVersionFiles: vi.fn(async () => overrides?.files ?? files),
    resolveVersion: vi.fn(async () => ({
      meta: { displayName: 'Demo Skill', labels: [], slug: 'demo-skill', stats: {} },
      version: overrides?.version ?? '1.2.0',
      versions: [],
    })),
  }) as unknown as SkillHubClient;

const config = {
  apiBaseUrl: 'http://192.168.63.50:3001',
  enabled: true,
  siteUrl: 'http://192.168.63.50:3003/skills',
};

const installer = (
  hub: SkillHubClient = client(),
  options?: { userId?: string; workspaceId?: string; workspaceRole?: string },
) =>
  new SkillHubInstaller(
    {} as never,
    options?.userId ?? 'user1',
    options?.workspaceId,
    hub,
    config,
    { workspaceRole: options?.workspaceRole },
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findByIdentifier.mockResolvedValue(undefined);
  mocks.findByName.mockResolvedValue(undefined);
  mocks.storeResources.mockImplementation(async (_hash: string, resources: Map<string, Buffer>) =>
    Object.fromEntries([...resources.keys()].map((path) => [path, { fileHash: 'h', size: 1 }])),
  );
  mocks.create.mockImplementation(async (data: { name: string }) => ({ id: 'skill1', ...data }));
  mocks.replaceImportedSkill.mockImplementation(async (existing: { name: string }, data) => ({
    ...existing,
    ...data,
  }));
});

describe('SkillHubInstaller.install', () => {
  it('downloads every file, stores resources and creates skillhub.<slug>', async () => {
    const hub = client();

    const result = await installer(hub).install({ slug: 'demo-skill' });

    expect(result).toEqual({
      identifier: 'skillhub.demo-skill',
      name: 'Demo Skill',
      status: 'created',
    });

    // Every file of the version is fetched, not just SKILL.md.
    expect(hub.downloadFile).toHaveBeenCalledTimes(2);
    expect(hub.downloadFile).toHaveBeenCalledWith('demo-skill', 'scripts/run.py', '1.2.0');

    // SKILL.md is the row content, every other file is a stored resource.
    const [packageHash, resources] = mocks.storeResources.mock.calls[0] as [
      string,
      Map<string, Buffer>,
    ];
    expect(packageHash).toMatch(/^[\da-f]{64}$/);
    expect([...resources.keys()]).toEqual(['scripts/run.py']);
    expect(resources.get('scripts/run.py')!.toString()).toBe(SCRIPT);

    expect(mocks.create).toHaveBeenCalledWith({
      content: expect.stringContaining('# Demo Skill'),
      description: 'A demo skill',
      identifier: 'skillhub.demo-skill',
      manifest: {
        description: 'A demo skill',
        name: 'Demo Skill',
        sourceUrl: 'http://192.168.63.50:3003/skills/demo-skill',
        version: '1.2.0',
      },
      name: 'Demo Skill',
      resources: { 'scripts/run.py': { fileHash: 'h', size: 1 } },
      source: 'user',
    });
  });

  it('is idempotent per release: the same package hashes to the same resource prefix', async () => {
    await installer().install({ slug: 'demo-skill' });
    await installer().install({ slug: 'demo-skill' });

    const [first] = mocks.storeResources.mock.calls[0] as [string];
    const [second] = mocks.storeResources.mock.calls[1] as [string];
    expect(second).toBe(first);
  });

  it('reports a conflict without downloading when the skill is already installed', async () => {
    mocks.findByIdentifier.mockResolvedValue({ id: 'old', name: 'Demo Skill', userId: 'user1' });
    const hub = client();

    await expect(installer(hub).install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('already installed'),
    });
    expect(hub.resolveVersion).not.toHaveBeenCalled();
    expect(hub.downloadFile).not.toHaveBeenCalled();
    expect(mocks.storeResources).not.toHaveBeenCalled();
  });

  it('replaces the installed row when overwrite is requested', async () => {
    mocks.findByIdentifier.mockResolvedValue({ id: 'old', name: 'Demo Skill', userId: 'user1' });
    mocks.findByName.mockResolvedValue({ id: 'old', name: 'Demo Skill', userId: 'user1' });

    const result = await installer().install({ overwrite: true, slug: 'demo-skill' });

    expect(result.status).toBe('updated');
    expect(mocks.replaceImportedSkill).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'old' }),
      expect.objectContaining({ identifier: 'skillhub.demo-skill' }),
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('refuses a name already used by another skill', async () => {
    mocks.findByName.mockResolvedValue({ id: 'other', name: 'Demo Skill', userId: 'user1' });

    await expect(installer().install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('already in use'),
    });
  });

  it('refuses to overwrite a teammate row in workspace mode', async () => {
    mocks.findByIdentifier.mockResolvedValue({ id: 'old', name: 'Demo Skill', userId: 'someone' });

    await expect(
      installer(client(), { userId: 'user1', workspaceId: 'ws1', workspaceRole: 'member' }).install(
        {
          overwrite: true,
          slug: 'demo-skill',
        },
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('rejects a package over the file-count limit before downloading anything', async () => {
    const hub = client({
      files: Array.from({ length: MAX_FILE_COUNT + 1 }, (_, index) => ({
        path: `cache/${index}.md`,
        size: 1,
      })),
    });

    await expect(installer(hub).install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
      message: expect.stringContaining('file limit'),
    });
    expect(hub.downloadFile).not.toHaveBeenCalled();
  });

  it('rejects a package over the total size limit before downloading anything', async () => {
    const hub = client({
      files: [{ path: 'SKILL.md', size: MAX_TOTAL_SIZE + 1 }],
    });

    await expect(installer(hub).install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'LIMIT_EXCEEDED',
    });
    expect(hub.downloadFile).not.toHaveBeenCalled();
  });

  it('rejects a file whose bytes do not match the registry checksum', async () => {
    const hub = client({ downloadFile: async () => Buffer.from('tampered') });

    await expect(installer(hub).install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      message: expect.stringContaining('checksum'),
    });
  });

  it('rejects a package without SKILL.md', async () => {
    const hub = client({ files: [{ path: 'scripts/run.py', size: 10 }] });

    await expect(installer(hub).install({ slug: 'demo-skill' })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      message: expect.stringContaining('SKILL.md'),
    });
    expect(hub.downloadFile).not.toHaveBeenCalled();
  });

  it('falls back to the registry metadata when SKILL.md carries no usable manifest', async () => {
    const hub = client({
      downloadFile: async () => Buffer.from(''),
      files: [{ path: 'SKILL.md', size: 0 }],
    });

    const result = await installer(hub).install({ slug: 'demo-skill' });

    expect(result.name).toBe('Demo Skill');
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Demo Skill', name: 'Demo Skill' }),
    );
  });

  it('keeps nested skill directories at their relative resource paths', async () => {
    const nested = {
      ...contents,
    };
    const hub = client({
      downloadFile: async (_slug: string, path: string) =>
        Buffer.from(nested[path.replace('demo/', '')] ?? ''),
      files: [
        { path: 'demo/SKILL.md', sha256: sha256(SKILL_MD), size: Buffer.byteLength(SKILL_MD) },
        { path: 'demo/scripts/run.py', sha256: sha256(SCRIPT), size: Buffer.byteLength(SCRIPT) },
      ],
    });

    await installer(hub).install({ slug: 'demo-skill' });

    const [, resources] = mocks.storeResources.mock.calls[0] as [string, Map<string, Buffer>];
    expect([...resources.keys()]).toEqual(['scripts/run.py']);
  });
});
