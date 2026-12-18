import type { TfsUserStoryAttachment } from '@lobechat/types';
import mime from 'mime';

import { ingestAttachment } from '../aiAgent/ingestAttachment';
import type { FileService } from '../file';
import type { TfsClient } from './client';
import { decodeDataImage } from './workItemImages';
import type { TfsWorkItemsService } from './workItems';

/**
 * Attachments are read for one work item at a time; a work item with more is not a
 * scenario. Everything counted here is uploaded and named, so nothing is dropped.
 */
const MAX_ATTACHMENTS = 10;

/** The storage side of a work item attachment: the same upload path bot media uses. */
export interface TfsAttachmentStore {
  fileService: FileService;
  userId: string;
  workspaceId?: string;
}

/**
 * A relation URL is absolute and already carries the collection path
 * (`/DefaultCollection/<projectGuid>/_apis/wit/attachments/<guid>`), while the
 * transport prepends the collection itself — so only the part after it is a path.
 * An `<img>` pasted into the description can be relative to the collection too.
 */
const attachmentPath = (collection: string, url: string) => {
  const base = new URL(collection);
  const parsed = new URL(url, base);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== base.origin)
    throw new Error('TFS_INVALID_ATTACHMENT');
  const prefix = base.pathname.replace(/\/$/, '');
  // The `fileName` query is for naming only; the transport takes a bare path.
  return prefix && parsed.pathname.startsWith(`${prefix}/`)
    ? parsed.pathname.slice(prefix.length)
    : parsed.pathname;
};

/** The name a downloaded image is stored under; the URL path is an opaque GUID. */
const imageName = (url: string, index: number) => {
  if (url.startsWith('data:'))
    return `inline-image-${index + 1}.${url.slice(11, url.indexOf(';'))}`;
  const name = new URL(url, 'http://tfs.invalid').searchParams.get('fileName');
  return name && !name.includes('/') && !name.includes('\\') ? name : `image-${index + 1}`;
};

/**
 * The same picture may be both an `AttachedFile` relation and an `<img>` in the
 * description — one attachment GUID, so the path is the identity. A relative src
 * and its absolute spelling differ only in the scheme and host.
 */
const sameImage = (collection: string, a: string, b: string) => {
  if (a.startsWith('data:') || b.startsWith('data:')) return a === b;
  try {
    return new URL(a, collection).pathname === new URL(b, collection).pathname;
  } catch {
    return false;
  }
};

/**
 * Reads the files attached to one work item, so the model sees a requirement
 * document the same way it sees the work item's own description.
 *
 * Every attachment — document or image — is uploaded to file storage and
 * returned by `fileId`. That id is what the send path turns into this turn's
 * `fileIds`: an image reaches the model as an image, a document is parsed into
 * text at send time and, when it outgrows the inline budget, degrades to a
 * preview the model continues with `readAttachment`. Parsing here would cap the
 * document at whatever the prompt allowed and leave no handle to read past it.
 *
 * Screenshots pasted into the description are not relations at all: they only
 * exist as `<img src>`, so they are collected from the HTML and travel the same
 * way, deduplicated by URL — a picture pasted in both fields is one upload.
 *
 * An attachment that cannot be stored is still named, so the turn never has to
 * guess whether one was there. The transport already caps a download at 16 MB,
 * so no size check is repeated here.
 */
export class TfsAttachmentsService {
  constructor(
    private client: TfsClient,
    private workItems: TfsWorkItemsService,
    private store: TfsAttachmentStore,
  ) {}

  async read(workItemId: number): Promise<TfsUserStoryAttachment[]> {
    const { images, items } = await this.workItems.attachments(workItemId);
    const files = items.slice(0, MAX_ATTACHMENTS);
    // One budget for everything that reaches the turn, relations first: a work item
    // with ten documents shows no screenshots.
    const unique = images.filter(
      (url) => !files.some((file) => sameImage(this.client.collection, file.url, url)),
    );
    const room = Math.max(MAX_ATTACHMENTS - files.length, 0);
    const inline = unique
      .slice(0, room)
      .map((url, index) => ({ name: imageName(url, index), url }));

    const out: TfsUserStoryAttachment[] = [];
    // An `<img>` is a picture whatever its file name says; a relation is classified by name.
    for (const { name, url, picture } of [
      ...files.map((file) => ({ ...file, picture: false })),
      ...inline.map((image) => ({ ...image, picture: true })),
    ]) {
      const mimeType = mime.getType(name) ?? (picture ? 'image/png' : 'application/octet-stream');
      try {
        out.push({ content: '', ...(await this.upload(url, name, mimeType)), mimeType, name });
      } catch {
        // Still an attachment, just one that never reached storage — named, not dropped.
        out.push({ content: '', mimeType, name });
      }
    }
    // A cap the turn cannot see would read as "the work item had no more files".
    const dropped = items.length + unique.length - out.length;
    if (dropped > 0)
      out.push({
        content: `附件共 ${items.length + unique.length} 个，本轮只载入了前 ${MAX_ATTACHMENTS} 个，其余 ${dropped} 个未读取。`,
        name: '更多附件',
      });
    return out;
  }

  private async upload(url: string, name: string, mimeType: string) {
    const inline = decodeDataImage(url);
    const buffer =
      inline?.buffer ?? (await this.client.download(attachmentPath(this.client.collection, url)));
    const type = inline?.mimeType ?? mimeType;
    // ponytail: reuses the bot-media ingest (image compression + quota + file row)
    // instead of a second upload path.
    const { fileId, key, resolvedUrl, size } = await ingestAttachment(
      { buffer, mimeType: type, name, size: buffer.length },
      this.store.fileService,
      this.store.userId,
      this.store.workspaceId,
    );
    // `ingestAttachment` resolves a url only for the types it compresses; a gif
    // still needs one, and in dev the access url is the storage key itself.
    return {
      fileId,
      size,
      url: resolvedUrl || (await this.store.fileService.getFileAccessUrl({ id: fileId, url: key })),
    };
  }
}
