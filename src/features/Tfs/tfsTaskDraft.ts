import type { TfsUserStoryAttachment } from '@lobechat/types';
import { $getNodeById, type IEditor, INSERT_MARKDOWN_COMMAND } from '@lobehub/editor';
import { $getRoot } from 'lexical';

import {
  type ExistingEditorAttachment,
  insertExistingAttachmentsIntoEditor,
} from '@/features/EditorCanvas/editorAttachments';

import type { TfsScenarioPick } from './TfsScenarioModal';

const TEXT_NODE = 3;

/**
 * TFS descriptions and acceptance criteria are HTML; the task body takes
 * Markdown. The only HTML→Markdown converter in the repo lives in the
 * server-side web-crawler package, so this walks the handful of tags TFS
 * actually emits.
 *
 * TFS's rich-text editor wraps every block in a heading — a plain line can
 * arrive as `<h3><article><h3>文字</h3></article></h3>` — so the markdown `#`
 * markers are written once by the outermost heading only. Repeating them builds
 * `### ### 文字`, which is not a heading and shows up literally.
 *
 * ponytail: no table or nested-quote fidelity — a work item body is paragraphs,
 * lists, bold text and links. Add a branch when a real item flattens badly.
 */
const serialize = (node: Node, inHeading = false): string => {
  if (node.nodeType === TEXT_NODE) {
    return (node.textContent ?? '').replaceAll(/[ \t\u00A0]+/g, ' ');
  }

  const element = node as HTMLElement;
  const tag = element.tagName?.toLowerCase();
  if (!tag) return '';

  const heading = /^h([1-6])$/.exec(tag);
  const children = [...element.childNodes]
    .map((child) => serialize(child, inHeading || Boolean(heading)))
    .join('');
  const trimmed = children.trim();

  if (heading) {
    // TFS nests a heading inside the heading it wraps a block in, and a repeated
    // marker set (`### ### 文字`) is not a heading — the extra `###` would show
    // up as literal text. Only the outermost heading writes the markers.
    if (inHeading) return children;
    return `\n\n${'#'.repeat(Number(heading[1]))} ${trimmed}\n\n`;
  }
  if (tag === 'br') return '\n';

  if (['p', 'div', 'section', 'article', 'tr'].includes(tag)) {
    return trimmed ? `\n\n${trimmed}\n\n` : '';
  }

  if (tag === 'ul' || tag === 'ol') {
    const items = [...element.children].map(
      (item, index) =>
        `${tag === 'ol' ? `${index + 1}.` : '-'} ${serialize(item, inHeading).trim()}`,
    );

    return `\n\n${items.join('\n')}\n\n`;
  }

  if (tag === 'li') return children;
  if (tag === 'strong' || tag === 'b') return trimmed ? `**${trimmed}**` : '';
  if (tag === 'em' || tag === 'i') return trimmed ? `*${trimmed}*` : '';
  if (tag === 'code') return trimmed ? `\`${trimmed}\`` : '';
  if (tag === 'pre') return `\n\n\`\`\`\n${element.textContent?.trimEnd() ?? ''}\n\`\`\`\n\n`;

  if (tag === 'blockquote') {
    const quoted = trimmed
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');

    return `\n\n${quoted}\n\n`;
  }

  if (tag === 'a') {
    const href = element.getAttribute('href');

    return href && trimmed ? `[${trimmed}](${href})` : trimmed;
  }

  // An inline TFS image points at an endpoint that needs the session; the pick
  // already attaches the real files, so the body never carries a broken `img`.
  if (tag === 'img') return '';

  return children;
};

export const htmlToMarkdown = (html?: string): string => {
  if (!html?.trim()) return '';

  const { body } = new DOMParser().parseFromString(html, 'text/html');

  return [...body.childNodes]
    .map((child) => serialize(child))
    .join('')
    .replaceAll(/[ \t]+\n/g, '\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim();
};

/** Acceptance criteria as one bullet list, whatever list syntax TFS used. The
 * criteria are plain items: a heading marker TFS's editor wrapped them in is
 * stripped, or the list would read `- ### 1`. */
export const toMarkdownList = (html?: string): string =>
  htmlToMarkdown(html)
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)]|#{1,6}(?=\s))\s*/, '').trim())
    .filter(Boolean)
    .map((line) => `- ${line}`)
    .join('\n');

export interface TfsDraftLabels {
  /** Heading of the acceptance-criteria section. */
  acceptance: string;
}

/**
 * One picked resource as the block appended to the draft: the description, then
 * the acceptance criteria. An empty part drops out instead of leaving a bare
 * heading behind. The work item itself is named by the task title (`#id …`) and
 * linked from the toolbar chip, so the body carries no reference quote.
 */
export const buildTfsSection = (pick: TfsScenarioPick, labels: TfsDraftLabels): string => {
  const description = htmlToMarkdown(pick.resource.description);
  const acceptance = toMarkdownList(pick.resource.acceptanceCriteria);

  return [description, acceptance && `### ${labels.acceptance}\n\n${acceptance}`]
    .filter(Boolean)
    .join('\n\n');
};

/** The toolbar chip: one resource names it, several collapse to a count. */
export const tfsDraftChipLabel = (picks: TfsScenarioPick[]): string =>
  picks.length === 1 ? `TFS #${picks[0].resource.id}` : `TFS × ${picks.length}`;

/** The task title a pick names: the work item id leads so the item is findable. */
export const tfsDraftTitle = (pick: TfsScenarioPick): string => {
  const title = pick.resource.title?.trim();
  return title ? `#${pick.resource.id} ${title}` : `#${pick.resource.id}`;
};

/** Attachments are already stored files: only the ones with a stored id attach. */
export const toDraftAttachments = (
  attachments: TfsUserStoryAttachment[],
): ExistingEditorAttachment[] =>
  attachments.flatMap((attachment) =>
    attachment.fileId && attachment.url
      ? [
          {
            fileId: attachment.fileId,
            fileType: attachment.mimeType || 'application/octet-stream',
            name: attachment.name,
            size: attachment.size ?? 0,
            url: attachment.url,
          },
        ]
      : [],
  );

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Every content node id, in document order — the handle for taking one
 * appended block back out without touching what the user wrote. */
const nodeIds = (editor: IEditor): string[] => {
  const xml = String(editor.getDocument?.('litexml') ?? '');

  return [...xml.matchAll(/id="([^"]+)"/g)].map(([_, id]) => id);
};

/**
 * Append one picked resource to the task body and return the ids of everything
 * it added, so the toolbar chip can take exactly that back out again.
 *
 * A pick always lands at the end: a caret the user left mid-text must not
 * split their writing. The markdown command inserts on a `setTimeout` and the
 * attachment commands adopt the current selection, so each step waits one tick
 * and re-selects the end before it runs.
 */
export const appendTfsSectionToEditor = async (
  editor: IEditor | undefined,
  pick: TfsScenarioPick,
  labels: TfsDraftLabels,
): Promise<string[]> => {
  const lexicalEditor = editor?.getLexicalEditor?.();
  if (!editor || !lexicalEditor) return [];

  const before = new Set(nodeIds(editor));
  const selectEnd = () => lexicalEditor.update(() => $getRoot().selectEnd());
  const section = buildTfsSection(pick, labels);
  if (!section) return [];

  selectEnd();
  editor.dispatchCommand(INSERT_MARKDOWN_COMMAND, {
    historyState: null,
    // The rule keeps a second pick readable; the first one into an empty body
    // has nothing to separate from.
    markdown: editor.isEmpty ? section : `---\n\n${section}`,
  });
  await flush();

  selectEnd();
  insertExistingAttachmentsIntoEditor(editor, toDraftAttachments(pick.attachments));
  await flush();

  return nodeIds(editor).filter((id) => !before.has(id));
};

/** Take back every node the picks added, leaving hand-written content in place. */
export const removeTfsBlocksFromEditor = (editor: IEditor | undefined, ids: string[]): void => {
  const lexicalEditor = editor?.getLexicalEditor?.();
  if (!lexicalEditor || ids.length === 0) return;

  lexicalEditor.update(() => {
    for (const id of ids) $getNodeById(id)?.remove();
  });
};
