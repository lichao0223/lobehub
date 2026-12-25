import type { NasBindingInput, NasBindingItem } from '@lobechat/types';

import type { ReplicaSyncResult } from '@/libs/replica';
import { nasService } from '@/services/nas';
import { useFileStore } from '@/store/file';
import type { StoreSetter } from '@/store/types';
import { setNamespace } from '@/utils/storeDebug';

import { initialState, type NasState } from './initialState';
import { NasPrivateAction } from './privateAction';
import { useNasStore } from './store';

const n = setNamespace('nas');

type Setter = StoreSetter<NasState>;

/** Poll a knowledge base's bindings while one of them is mid-sync, so the card settles on its own. */
const SYNCING_POLL_INTERVAL = 3000;

const hasActiveBinding = (bindings?: NasBindingItem[]): boolean =>
  !!bindings?.some(({ status }) => status === 'syncing' || status === 'pending');

export class NasActionImpl {
  readonly #private: NasPrivateAction;
  readonly #set: Setter;

  constructor(set: Setter, get: () => NasState) {
    this.#set = set;
    this.#private = new NasPrivateAction(set, get);
  }

  /**
   * Fetch orchestration for one knowledge base's bindings; read them with
   * `nasSelectors.getBindings`. Polls while a binding is pending or syncing.
   */
  useFetchBindings = (knowledgeBaseId?: string | null): ReplicaSyncResult =>
    this.#private.bindings.useSync(knowledgeBaseId || null, {
      dedupingInterval: 10_000,
      refreshInterval: (latest?: NasBindingItem[]) =>
        hasActiveBinding(latest) ? SYNCING_POLL_INTERVAL : 0,
      revalidateOnFocus: false,
    });

  /** Fetch orchestration for the admin-maintained sources; read them with `nasSelectors.getSources`. */
  useFetchSources = (): ReplicaSyncResult =>
    this.#private.sources.useSync('all', { revalidateOnFocus: false });

  refreshBindings = async (knowledgeBaseId: string): Promise<void> => {
    await this.#private.bindings.revalidate(knowledgeBaseId);
  };

  refreshSources = async (): Promise<void> => {
    await this.#private.sources.revalidate('all');
  };

  /**
   * Bind a NAS directory to a knowledge base, then re-read the bindings and
   * the file list: the first sync starts right away and its rows land in the
   * library. Errors reach the caller.
   */
  createBinding = async (input: NasBindingInput): Promise<NasBindingItem> => {
    const binding = await nasService.createBinding(input);
    await Promise.all([
      this.#private.bindings.fetch(input.knowledgeBaseId, { fresh: true }),
      this.#refreshFileList(),
    ]);
    return binding;
  };

  /**
   * Run a write on one binding, then re-read that knowledge base's bindings.
   * `refreshFiles` also re-reads the library list (a sync changes its rows).
   */
  #writeBinding = async (
    id: string,
    knowledgeBaseId: string,
    write: () => Promise<unknown>,
    { refreshFiles = false }: { refreshFiles?: boolean } = {},
  ): Promise<void> => {
    this.#set(
      (s) => ({ pendingBindingIds: [...s.pendingBindingIds, id] }),
      false,
      n('writeBinding/start', { id }),
    );
    try {
      await write();
      await Promise.all([
        this.#private.bindings.fetch(knowledgeBaseId, { fresh: true }),
        refreshFiles ? this.#refreshFileList() : undefined,
      ]);
    } finally {
      this.#set(
        (s) => ({ pendingBindingIds: s.pendingBindingIds.filter((item) => item !== id) }),
        false,
        n('writeBinding/end', { id }),
      );
    }
  };

  pauseBinding = async (id: string, knowledgeBaseId: string): Promise<void> =>
    this.#writeBinding(id, knowledgeBaseId, () => nasService.pauseBinding(id));

  resumeBinding = async (id: string, knowledgeBaseId: string): Promise<void> =>
    this.#writeBinding(id, knowledgeBaseId, () => nasService.resumeBinding(id), {
      refreshFiles: true,
    });

  syncNowBinding = async (id: string, knowledgeBaseId: string): Promise<void> =>
    this.#writeBinding(id, knowledgeBaseId, () => nasService.syncNow(id), {
      refreshFiles: true,
    });

  deleteBinding = async (id: string, knowledgeBaseId: string): Promise<void> =>
    this.#writeBinding(id, knowledgeBaseId, () => nasService.deleteBinding(id), {
      refreshFiles: true,
    });

  reset = (): void => {
    // `clear()` advances each replica's clear generation so a read still in
    // flight from the previous data context is discarded.
    void this.#private.bindings.clear();
    void this.#private.sources.clear();
    this.#set(initialState, false, n('reset'));
  };

  #refreshFileList = async (): Promise<void> => {
    await useFileStore.getState().refreshFileList();
  };
}

const { getState, setState } = useNasStore;

export const nasActions = new NasActionImpl(setState, getState);
