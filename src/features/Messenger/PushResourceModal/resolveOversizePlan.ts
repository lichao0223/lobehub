import type { MessengerAttachmentBudget } from '@lobechat/const';
import {
  MESSENGER_ATTACHMENT_BUDGETS,
  MESSENGER_MAX_COMPRESSION_SOURCE_BYTES,
} from '@lobechat/const';

import type { MessengerPlatform } from '../constants';
import type { MessengerAttachmentType } from './resolveAttachmentType';

/** Yufeng v6 phase 1 has no media surface, so it is absent from the budget table. */
const BUDGETS: Partial<Record<MessengerPlatform, MessengerAttachmentBudget>> =
  MESSENGER_ATTACHMENT_BUDGETS;

export interface OversizePlan {
  /** The byte cap this attachment is measured against, for the copy. */
  limit: number;
  /**
   * Whether the sender gets to pick between a recompressed image and a link.
   *
   * Only an image the server will actually attempt to recompress earns a
   * choice. Offering one anywhere else states a consequence that does not
   * happen: a non-image has no smaller representation, and an image past
   * `MESSENGER_MAX_COMPRESSION_SOURCE_BYTES` is refused before the re-encode,
   * so "compress it" would behave exactly like "send a link".
   */
  offersChoice: boolean;
  /** Whether the attachment is over its platform budget at all. */
  oversize: boolean;
  /**
   * The platform accepts no attachments at all (no budget entry — e.g. Yufeng
   * v6 phase 1). The server drops the file, so the modal must say so instead
   * of quoting a 0-byte limit or a download-link fallback.
   */
  unsupported: boolean;
}

/**
 * Decide what the push modal may promise about one attachment.
 *
 * Kept out of the component and off the same constants the server reads, so the
 * two cannot drift into telling the sender different stories.
 */
export const resolveOversizePlan = ({
  attachmentType,
  platform,
  size,
}: {
  attachmentType: MessengerAttachmentType;
  platform: MessengerPlatform;
  size?: number;
}): OversizePlan => {
  const budget = BUDGETS[platform];
  if (!budget) return { limit: 0, offersChoice: false, oversize: true, unsupported: true };
  const limit = attachmentType === 'image' ? budget.imageMaxBytes : budget.fileMaxBytes;

  // An unmeasured attachment promises nothing: the server applies the same
  // budget on send, but there is no size here to state a consequence from.
  if (!size) return { limit, offersChoice: false, oversize: false, unsupported: false };

  const oversize = size > limit;
  return {
    limit,
    offersChoice:
      oversize && attachmentType === 'image' && size <= MESSENGER_MAX_COMPRESSION_SOURCE_BYTES,
    oversize,
    unsupported: false,
  };
};
