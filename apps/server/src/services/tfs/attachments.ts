import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { TfsUserStoryAttachment } from '@lobechat/types';
import mime from 'mime';

import { ingestAttachment } from '../aiAgent/ingestAttachment';
import type { FileService } from '../file';
import { parseFileInWorker } from '../fileParse';
import type { TfsClient } from './client';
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
 */
const attachmentPath = (collection: string, url: string) => {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('TFS_INVALID_ATTACHMENT');
  const base = new URL(collection).pathname.replace(/\/$/, '');
  return base && parsed.pathname.startsWith(`${base}/`)
    ? parsed.pathname.slice(base.length)
    : parsed.pathname;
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
    const { items } = await this.workItems.attachments(workItemId);
    const out: TfsUserStoryAttachment[] = [];
    for (const attachment of items.slice(0, MAX_ATTACHMENTS)) {
      // The relation name carries the extension; that is what classifies the file.
      const mimeType = mime.getType(attachment.name) ?? 'application/octet-stream';
      try {
        out.push(
          IMAGE_TYPES.has(mimeType)
            ? {
                content: '',
                ...(await this.upload(attachment.url, attachment.name, mimeType)),
                mimeType,
                name: attachment.name,
              }
            : {
                content: await this.download(attachment.url, attachment.name),
                name: attachment.name,
              },
        );
      } catch {
        // One unreadable attachment must not hide the rest of the story. An image
        // keeps its type so the turn can say it was a picture that failed to load,
        // not a document nobody could read.
        out.push({
          content: '',
          name: attachment.name,
          ...(IMAGE_TYPES.has(mimeType) ? { mimeType } : {}),
        });
      }
    }
    return out;
  }

  private async upload(url: string, name: string, mimeType: string) {
    const buffer = await this.client.download(attachmentPath(this.client.collection, url));
    // ponytail: reuses the bot-media ingest (image compression + quota + file row)
    // instead of a second upload path.
    const { fileId, key, resolvedUrl } = await ingestAttachment(
      { buffer, mimeType, name, size: buffer.length },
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
