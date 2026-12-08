import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { TfsUserStoryAttachment } from '@lobechat/types';
import mime from 'mime';

import { ingestAttachment } from '../aiAgent/ingestAttachment';
import type { FileService } from '../file';
import { parseFileInWorker } from '../fileParse';
import type { TfsClient } from './client';
import { decodeDataImage } from './workItemImages';
import type { TfsWorkItemsService } from './workItems';

/** Attachments are read for one User Story at a time; a story with more is not a scenario. */
const MAX_ATTACHMENTS = 10;

/** Keeps one scenario selection inside a prompt budget; a longer document is cut, not dropped. */
const MAX_ATTACHMENT_CHARS = 20_000;

/**
 * Raster formats the vision pipeline renders. Anything else that claims to be
 * an image (svg, tiff) stays on the text path, so it cannot break the turn.
 */
const IMAGE_TYPES = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp']);

/** The storage side of a User Story attachment: the same upload path bot media uses. */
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
 * document the same way it sees the story's own description.
 *
 * An image cannot be parsed into text — handing it to the file-parse worker made
 * it come back empty and the turn never learned it existed. Images are uploaded
 * to file storage instead and returned by `fileId`, which is what the send path
 * turns into `imageList`. Everything else still becomes plain text.
 *
 * Screenshots pasted into the description are not relations at all: they only
 * exist as `<img src>`, so they are collected from the HTML and travel the same
 * way, deduplicated by URL — a picture pasted in both fields is one upload.
 *
 * Parsing runs on the shared file-parse worker (the same one knowledge-base
 * uploads use): heavy loaders never reach the request thread, and an attachment
 * that cannot be read is reported by name instead of failing the whole turn.
 * The transport already caps a download at 16 MB, so no size check is repeated here.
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
    // One budget for everything that reaches the turn, relations first: a story
    // with ten documents shows no screenshots, and the cap is stated, not silent.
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
      if (picture || IMAGE_TYPES.has(mimeType)) {
        try {
          out.push({ content: '', ...(await this.upload(url, name, mimeType)), mimeType, name });
        } catch {
          // Still a picture, just one that never reached storage — the text says so.
          out.push({ content: '', mimeType, name });
        }
      } else {
        try {
          out.push({ content: await this.download(url, name), name });
        } catch {
          out.push({ content: '', name });
        }
      }
    }
    // A cap the turn cannot see would read as "the story had no more pictures".
    if (unique.length > room)
      out.push({
        content: `正文共 ${unique.length} 张图片，本轮只载入了前 ${room} 张，其余未读取。`,
        name: '更多正文图片',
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
    const { fileId, key, resolvedUrl } = await ingestAttachment(
      { buffer, mimeType: type, name, size: buffer.length },
      this.store.fileService,
      this.store.userId,
      this.store.workspaceId,
    );
    // `ingestAttachment` resolves a url only for the types it compresses; a gif
    // still needs one, and in dev the access url is the storage key itself.
    return {
      fileId,
      url: resolvedUrl || (await this.store.fileService.getFileAccessUrl({ id: fileId, url: key })),
    };
  }

  private async download(url: string, name: string) {
    const bytes = await this.client.download(attachmentPath(this.client.collection, url));

    const dir = await mkdtemp(path.join(tmpdir(), 'lobe-tfs-attachment-'));
    try {
      // The relation's name carries the extension; the URL path is an opaque GUID,
      // and the parser picks its loader from the extension.
      const filePath = path.join(dir, path.basename(name) || 'attachment');
      await writeFile(filePath, bytes);
      const { content } = await parseFileInWorker(filePath, { mode: 'document' });
      const text = content.trim();
      return text.length > MAX_ATTACHMENT_CHARS
        ? `${text.slice(0, MAX_ATTACHMENT_CHARS)}\n…`
        : text;
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  }
}
