import { type BuiltinSkill } from '@lobechat/types';

// Shared with the lobehub skill: plain path→content map to inline resource metadata.
import { toResourceMeta } from '../lobehub/helpers';
import { systemPrompt } from './content';
import { TfsIdentifier, TfsManifest } from './manifest';
import rsmp from './references/rsmp.md';
import workItems from './references/work-items.md';

export { TfsIdentifier };

/** Keys match the on-disk names, so the resource tree the model sees is the real file list. */
export const TfsSkill: BuiltinSkill = {
  ...TfsManifest,
  content: systemPrompt,
  resources: toResourceMeta({
    'references/rsmp.md': rsmp,
    'references/work-items.md': workItems,
  }),
};
