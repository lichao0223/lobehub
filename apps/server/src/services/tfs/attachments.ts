import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseFileInWorker } from '../fileParse';
import type { TfsClient } from './client';
import type { TfsWorkItemsService } from './workItems';

/** Attachments are read for one User Story at a time; a story with more is not a scenario. */
const MAX_ATTACHMENTS = 10;

/** Keeps one scenario selection inside a prompt budget; a longer document is cut, not dropped. */
const MAX_ATTACHMENT_CHARS = 20_000;

export interface TfsAttachmentText {
  content: string;
  name: string;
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
 * Reads the documents attached to one work item as plain text, so the model sees
 * a requirement document the same way it sees the story's own description.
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
  ) {}

  async read(workItemId: number): Promise<TfsAttachmentText[]> {
    const { items } = await this.workItems.attachments(workItemId);
    const out: TfsAttachmentText[] = [];
    for (const attachment of items.slice(0, MAX_ATTACHMENTS)) {
      try {
        out.push({
          content: await this.download(attachment.url, attachment.name),
          name: attachment.name,
        });
      } catch {
        // One unreadable attachment must not hide the rest of the story.
        out.push({ content: '', name: attachment.name });
      }
    }
    return out;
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
