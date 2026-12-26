// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TfsAttachmentsService } from './attachments';
import type { TfsClient } from './client';
import type { TfsWorkItemsService } from './workItems';

vi.mock('../aiAgent/ingestAttachment', () => ({
  ingestAttachment: vi.fn(async () => ({
    fileId: 'file-image-1',
    isAudio: false,
    isImage: true,
    isVideo: false,
    key: 'files/u/1/shot.png',
    resolvedUrl: 'https://cdn.example.com/files/u/1/shot.png',
    size: 10,
  })),
}));

const { ingestAttachment } = await import('../aiAgent/ingestAttachment');

const workItems = (relations: { name?: string; url: string }[], images: string[] = []) =>
  ({
    attachments: vi.fn(async () => ({
      images,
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

const store = () =>
  ({
    fileService: { getFileAccessUrl: vi.fn(async () => 'https://cdn.example.com/f/file-image-1') },
    userId: 'user-1',
  }) as never;

const attachmentUrl = (name: string) =>
  `https://tfs.example.com/Collection/90b855b0-4b51-4539-8b61-50a923f6152c/_apis/wit/attachments/guid-1?fileName=${encodeURIComponent(name)}`;

afterEach(() => vi.clearAllMocks());

describe('TfsAttachmentsService', () => {
  it('stores a document and returns its fileId with no inline text', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      workItems([{ url: attachmentUrl('需求说明.docx') }]),
      store(),
    );

    // The document is not parsed here: the send path parses it and, when it is
    // long, previews it and pages through with `readAttachment`. Inlining text
    // here would cap the document and leave no handle to read past the cap.
    await expect(service.read(1632756)).resolves.toEqual([
      {
        content: '',
        fileId: 'file-image-1',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        name: '需求说明.docx',
        // The stored size travels with the attachment: the composer chip shows it.
        size: 10,
        url: 'https://cdn.example.com/files/u/1/shot.png',
      },
    ]);
    // The relation URL already carries the collection; the transport prepends it.
    expect(vi.mocked(tfs.download).mock.calls[0][0]).toBe(
      '/90b855b0-4b51-4539-8b61-50a923f6152c/_apis/wit/attachments/guid-1',
    );
    expect(vi.mocked(ingestAttachment).mock.calls[0][0]).toMatchObject({
      name: '需求说明.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it('stores an image instead of parsing it, so the turn can attach it as an image', async () => {
    const tfs = client(Buffer.from('png-bytes'));
    const service = new TfsAttachmentsService(
      tfs,
      // Real relations carry no `fileName` query parameter; the name is on attributes.
      workItems([
        {
          name: 'codex-clipboard-f5248700.png',
          url: 'https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/2fa11d12',
        },
      ]),
      store(),
    );

    const [attachment] = await service.read(1);

    // The regression: a png used to be parsed, fail, and come back as ''.
    expect(attachment).toEqual({
      content: '',
      fileId: 'file-image-1',
      mimeType: 'image/png',
      name: 'codex-clipboard-f5248700.png',
      size: 10,
      url: 'https://cdn.example.com/files/u/1/shot.png',
    });
    // Storage keeps the relation name: the URL path is an opaque GUID.
    expect(vi.mocked(ingestAttachment).mock.calls[0][0]).toMatchObject({
      mimeType: 'image/png',
      name: 'codex-clipboard-f5248700.png',
    });
  });

  it('keeps the other attachments when one cannot be read', async () => {
    const tfs = client();
    vi.mocked(tfs.download)
      .mockRejectedValueOnce(new Error('TFS_NOT_FOUND'))
      .mockResolvedValueOnce(Buffer.from('ok'));
    const service = new TfsAttachmentsService(
      tfs,
      workItems([{ url: attachmentUrl('a.docx') }, { url: attachmentUrl('b.txt') }]),
      store(),
    );

    const result = await service.read(1);
    expect(result.map((item) => item.name)).toEqual(['a.docx', 'b.txt']);
    // The failed one is still named, without a fileId the turn could attach.
    expect(result[0]).toMatchObject({ content: '', name: 'a.docx' });
    expect(result[0].fileId).toBeUndefined();
    expect(result[1].fileId).toBe('file-image-1');
  });

  it('keeps an image the upload rejected as a visible, unparsed attachment', async () => {
    vi.mocked(ingestAttachment).mockRejectedValueOnce(new Error('QUOTA_EXCEEDED'));
    const service = new TfsAttachmentsService(
      client(),
      workItems([{ name: 'shot.png', url: attachmentUrl('shot.png') }]),
      store(),
    );

    // Still a picture, just one that never reached storage — the text says so.
    await expect(service.read(1)).resolves.toEqual([
      { content: '', mimeType: 'image/png', name: 'shot.png' },
    ]);
  });

  it('reads at most ten attachments per story and says what it left out', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      workItems(Array.from({ length: 12 }, (_, index) => ({ url: attachmentUrl(`${index}.txt`) }))),
      store(),
    );

    const result = await service.read(1);

    expect(vi.mocked(tfs.download).mock.calls).toHaveLength(10);
    // A cap the turn cannot see would read as "the story had only ten files".
    expect(result).toHaveLength(11);
    expect(result.at(-1)).toMatchObject({
      content: expect.stringContaining('附件共 12 个'),
      name: '更多附件',
    });
  });

  it('downloads a picture pasted into the description through the collection base', async () => {
    const tfs = client(Buffer.from('png-bytes'));
    const service = new TfsAttachmentsService(
      tfs,
      // #1761360's real shape: an absolute attachment URL, no relation at all.
      workItems(
        [],
        [
          'https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/aaa?fileName=image.png',
        ],
      ),
      store(),
    );

    const [attachment] = await service.read(1);

    expect(attachment).toMatchObject({
      fileId: 'file-image-1',
      mimeType: 'image/png',
      name: 'image.png',
    });
    // The collection prefix is stripped; the transport prepends it again with credentials.
    expect(vi.mocked(tfs.download).mock.calls[0][0]).toBe('/90b855b0/_apis/wit/attachments/aaa');
    expect(vi.mocked(ingestAttachment).mock.calls[0][0]).toMatchObject({ mimeType: 'image/png' });
  });

  it('resolves a collection-relative img src without a hardcoded host', async () => {
    const tfs = client(Buffer.from('png-bytes'));
    const service = new TfsAttachmentsService(
      tfs,
      workItems([], ['/Collection/90b855b0/_apis/wit/attachments/bbb?fileName=shot.png']),
      store(),
    );

    await service.read(1);

    expect(vi.mocked(tfs.download).mock.calls[0][0]).toBe('/90b855b0/_apis/wit/attachments/bbb');
  });

  it('stores a base64 data image without asking TFS for it', async () => {
    const tfs = client();
    const service = new TfsAttachmentsService(
      tfs,
      workItems([], ['data:image/png;base64,iVBORw0KGgo=']),
      store(),
    );

    const [attachment] = await service.read(1);

    expect(tfs.download).not.toHaveBeenCalled();
    expect(attachment).toMatchObject({ fileId: 'file-image-1', mimeType: 'image/png' });
    // Decoded bytes, not the data URL string.
    expect(vi.mocked(ingestAttachment).mock.calls[0][0].buffer).toEqual(
      Buffer.from('iVBORw0KGgo=', 'base64'),
    );
  });

  it('uploads a picture once when it is both a relation and a body image', async () => {
    const service = new TfsAttachmentsService(
      client(Buffer.from('png-bytes')),
      workItems(
        [
          {
            name: 'shot.png',
            url: 'https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/ccc?fileName=shot.png',
          },
        ],
        // Same GUID, different query spelling.
        [
          'https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/ccc?fileName=other.png',
        ],
      ),
      store(),
    );

    const result = await service.read(1);

    expect(result).toHaveLength(1);
    expect(ingestAttachment).toHaveBeenCalledTimes(1);
  });

  it('says so instead of silently dropping pictures past the cap', async () => {
    const service = new TfsAttachmentsService(
      client(Buffer.from('png-bytes')),
      workItems(
        [],
        Array.from(
          { length: 12 },
          (_, index) =>
            `https://tfs.example.com/Collection/90b855b0/_apis/wit/attachments/${index}?fileName=${index}.png`,
        ),
      ),
      store(),
    );

    const result = await service.read(1);

    expect(result).toHaveLength(11);
    expect(result.at(-1)).toMatchObject({ content: expect.stringContaining('附件共 12 个') });
    expect(ingestAttachment).toHaveBeenCalledTimes(10);
  });
});
