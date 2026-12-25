import type { NasBindingItem } from '@lobechat/types';

import { defineReplica } from '@/libs/replica';
import type { NasSourceOption } from '@/services/nas';

/**
 * Bindings of one knowledge base. The knowledge base root shows its bindings'
 * sync state, and the binding modal lists them — memory-only: the sync card
 * polls while a binding is `syncing` / `pending`, and a persisted copy would
 * paint a stale progress bar before the first answer.
 */
export const nasBindingsResource = defineReplica<string, NasBindingItem[]>({
  key: (knowledgeBaseId) => knowledgeBaseId,
  name: 'nasBindings',
  storage: 'memory',
  version: 1,
});

/**
 * NAS sources registered by admins, as the binding picker lists them. One
 * shared key: the list is small, read-only for users, and changes only when an
 * admin edits a source.
 */
export const nasSourcesResource = defineReplica<'all', NasSourceOption[]>({
  key: () => 'all',
  name: 'nasSources',
  storage: 'memory',
  version: 1,
});
