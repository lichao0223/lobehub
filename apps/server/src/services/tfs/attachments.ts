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

/** `http://tfs/Collection/_apis/wit/attachments/<guid>?fileName=x.docx` → path + name. */
const splitAttachmentUrl = (url: string) => {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('TFS_INVALID_ATTACHMENT');
  return {
    fileName: parsed.searchParams.get('fileName') ?? 'attachment',
    pathname: parsed.pathname,
  };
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
      const name = splitAttachmentUrl(attachment.url).fileName;
      try {
        out.push({ content: await this.download(attachment.url), name });
      } catch {
        // One unreadable attachment must not hide the rest of the story.
        out.push({ content: '', name });
      }
    }
    return out;
  }

  private async download(url: string) {
    const { fileName, pathname } = splitAttachmentUrl(url);
    const bytes = await this.client.download(pathname);

    const dir = await mkdtemp(path.join(tmpdir(), 'lobe-tfs-attachment-'));
    try {
      // The relation URL carries the original name as a query parameter; the path
      // itself is an opaque GUID, so the extension has to come from there.
      const filePath = path.join(dir, path.basename(fileName) || 'attachment');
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
