import type { NasBindingItem } from '@lobechat/types';

import type { NasSourceOption } from '@/services/nas';

import type { NasState } from './initialState';

/** One knowledge base's bindings, or `undefined` before the first paint. */
const getBindings =
  (knowledgeBaseId?: string | null) =>
  (s: NasState): NasBindingItem[] | undefined =>
    knowledgeBaseId ? s.bindingsMap[knowledgeBaseId] : undefined;

/** The admin-maintained NAS sources, or `undefined` before the first paint. */
const getSources = (s: NasState): NasSourceOption[] | undefined => s.sourcesMap.all;

/** Whether a write on this binding is in flight. */
const isBindingBusy =
  (id: string) =>
  (s: NasState): boolean =>
    s.pendingBindingIds.includes(id);

export const nasSelectors = {
  getBindings,
  getSources,
  isBindingBusy,
};
