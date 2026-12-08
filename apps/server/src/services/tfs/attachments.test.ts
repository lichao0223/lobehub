// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TfsAttachmentsService } from './attachments';
import type { TfsClient } from './client';
import type { TfsWorkItemsService } from './workItems';

vi.mock('../fileParse', () => ({
  parseFileInWorker: vi.fn(async () => ({ content: '  需求正文  ' })),
}));

const { parseFileInWorker } = await import('../fileParse');

const workItems = (relations: { name?: string; url: string }[]) =>
  ({
    attachments: vi.fn(async () => ({
      items: relations.map((relation) => ({
        name: relation.name ?? new URL(relation.url).searchParams.get('fileName') ?? 'attachment',
        url: relation.url,
      })),
      total: relations.length,
      truncated: false,
    })),
  }) as unknown as TfsWorkItemsService;

const client = (bytes = Buffer.from('docx-bytes')) =>
  ({
    collection: 'https://tfs.example.com/Collection',
    download: vi.fn(async () => bytes),
  }) as unknown as TfsClient;

const attachmentUrl = (name: string) =>
  `https://tfs.example.com/Collection/90b855b0-4b51-4539-8b61-50a923f6152c/_apis/wit/attachments/guid-1?fileName=${encodeURIComponent(name)}`;

afterEach(() => vi.clearAllMocks());

describe('TfsAttachmentsService', () => {
  it('downloads each attached file and returns its parsed text', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      workItems([{ url: attachmentUrl('需求说明.docx') }]),
    );

    await expect(service.read(1632756)).resolves.toEqual([
      { content: '需求正文', name: '需求说明.docx' },
    ]);
    // The relation URL already carries the collection; the transport prepends it.
    expect(vi.mocked(tfs.download).mock.calls[0][0]).toBe(
      '/90b855b0-4b51-4539-8b61-50a923f6152c/_apis/wit/attachments/guid-1',
    );
    expect(vi.mocked(parseFileInWorker).mock.calls[0][0]).toMatch(/需求说明\.docx$/);
  });

  it('writes the file under the relation name, not the opaque URL segment', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      // Real relations carry no `fileName` query parameter; the name is on attributes.
      workItems([
        {
          name: 'codex-clipboard-f5248700.png',
          url: 'https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/2fa11d12',
        },
      ]),
    );

    await service.read(1);
    expect(vi.mocked(parseFileInWorker).mock.calls[0][0]).toMatch(/codex-clipboard-f5248700\.png$/);
  });

  it('keeps the other attachments when one cannot be read', async () => {
    const tfs = client();
    vi.mocked(tfs.download)
      .mockRejectedValueOnce(new Error('TFS_NOT_FOUND'))
      .mockResolvedValueOnce(Buffer.from('ok'));
    const service = new TfsAttachmentsService(
      tfs,
      workItems([{ url: attachmentUrl('a.docx') }, { url: attachmentUrl('b.txt') }]),
    );

    const result = await service.read(1);
    expect(result.map((item) => item.name)).toEqual(['a.docx', 'b.txt']);
    expect(result[0].content).toBe('');
    expect(result[1].content).toBe('需求正文');
  });

  it('cuts a document longer than the prompt budget instead of dropping it', async () => {
    vi.mocked(parseFileInWorker).mockResolvedValueOnce({ content: 'x'.repeat(25_000) } as never);
    const service = new TfsAttachmentsService(
      client(),
      workItems([{ url: attachmentUrl('a.txt') }]),
    );

    const [attachment] = await service.read(1);
    expect(attachment.content).toHaveLength(20_002);
    expect(attachment.content.endsWith('\n…')).toBe(true);
  });

  it('reads at most ten attachments per story', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      workItems(Array.from({ length: 12 }, (_, index) => ({ url: attachmentUrl(`${index}.txt`) }))),
    );

    await service.read(1);
    expect(vi.mocked(tfs.download).mock.calls).toHaveLength(10);
  });
});
