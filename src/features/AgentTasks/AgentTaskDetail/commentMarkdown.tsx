import { type MarkdownProps } from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import { visit } from 'unist-util-visit';

import { useWorkspaceMemberProfiles } from '@/business/client/hooks/useWorkspaceMemberProfiles';
import { MENTION_TAG } from '@/const/plugin';
import { parseFileLinkHref } from '@/features/Conversation/Markdown/plugins/FileLink/parse';
import { getCurrentOrigins } from '@/features/Conversation/Markdown/plugins/FileLink/rehypePlugin';
import { createRemarkSelfClosingTagPlugin } from '@/features/Conversation/Markdown/plugins/remarkPlugins/createRemarkSelfClosingTagPlugin';
import { useUserStore } from '@/store/user';
import { userProfileSelectors } from '@/store/user/selectors';
import { mentionTokens } from '@/styles/mention.stylex';

import { resolveCommentMentionName } from './commentMentionName';

const styles = stylex.create({
  mention: {
    color: mentionTokens.color,
    wordBreak: 'break-word',
  },
});

interface CommentMentionProps {
  node?: { properties?: { id?: string; name?: string } };
}

/**
 * Markdown-only comments (CLI, agent tools) carry member mentions as the same
 * `<mention name="…" id="…" />` tag the comment editor serializes. Render it
 * like the rich-text mention instead of dropping it as raw HTML.
 */
const CommentMention = memo<CommentMentionProps>(({ node }) => {
  const { id, name } = node?.properties || {};
  const memberProfiles = useWorkspaceMemberProfiles();
  const currentUser = useUserStore(userProfileSelectors.userProfile);

  const displayName = resolveCommentMentionName({ currentUser, id, memberProfiles, name });
  if (!displayName) return null;

  const { className, style } = stylex.props(styles.mention);
  return (
    <span className={`editor_mention ${className ?? ''}`} style={style}>
      @{displayName}
    </span>
  );
});

CommentMention.displayName = 'TaskCommentMention';

/**
 * `![](/resource/file/:id)` points at the Docs page route, so an `<img>` decodes
 * the SPA HTML it serves and fails into the placeholder. Rewrite the image src
 * to the `/f/:id` file proxy. Only `src` changes, keeping the Markdown Image
 * renderer (and its click-to-zoom preview) in place.
 */
export const rehypeCommentImageSrc = () => (tree: any) => {
  const origins = getCurrentOrigins();

  visit(tree, 'element', (node: any) => {
    if (node.tagName !== 'img') return;

    const src = node.properties?.src;
    if (typeof src !== 'string') return;

    for (const origin of origins.length === 0 ? [undefined] : origins) {
      const parsed = parseFileLinkHref(src, origin);
      if (!parsed) continue;
      node.properties.src = parsed.proxyHref;
      return;
    }
  });
};

export const commentMarkdownProps = {
  components: { [MENTION_TAG]: CommentMention },
  rehypePlugins: [rehypeCommentImageSrc],
  // Inline code stays literal, matching the server: a quoted tag is not a mention.
  remarkPlugins: [createRemarkSelfClosingTagPlugin(MENTION_TAG, { inlineCode: false })],
} satisfies Partial<MarkdownProps>;
