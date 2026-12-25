import type {
  NasBindingInput,
  NasBindingItem,
  NasDirectoryEntry,
  NasFileTypeGroup,
  NasSourceStatus,
} from '@lobechat/types';

import { lambdaClient } from '@/libs/trpc/client';

/** The fields of a NAS source a binding picker needs — never the password. */
export interface NasSourceOption {
  basePath: string;
  host: string;
  id: string;
  name: string;
  share: string;
  status: NasSourceStatus;
}

export interface NasBindingPatch {
  fileTypes?: NasFileTypeGroup[];
  frequencyMinutes?: number;
  includeSubfolders?: boolean;
  path?: string;
}

class NasService {
  listSources = async (): Promise<NasSourceOption[]> => lambdaClient.nas.listNasSources.query();

  listDirectories = async (params: {
    knowledgeBaseId: string;
    path?: string;
    sourceId: string;
  }): Promise<NasDirectoryEntry[]> => {
    const { entries } = await lambdaClient.nas.listNasDirectories.query(params);
    return entries;
  };

  listBindings = async (knowledgeBaseId: string): Promise<NasBindingItem[]> =>
    lambdaClient.nas.listNasBindings.query({ knowledgeBaseId });

  createBinding = async (input: NasBindingInput): Promise<NasBindingItem> =>
    lambdaClient.nas.createNasBinding.mutate(input);

  updateBinding = async (id: string, patch: NasBindingPatch): Promise<NasBindingItem> =>
    lambdaClient.nas.updateNasBinding.mutate({ id, ...patch });

  pauseBinding = async (id: string): Promise<NasBindingItem> =>
    lambdaClient.nas.pauseNasBinding.mutate({ id });

  resumeBinding = async (id: string): Promise<NasBindingItem> =>
    lambdaClient.nas.resumeNasBinding.mutate({ id });

  syncNow = async (id: string): Promise<NasBindingItem> =>
    lambdaClient.nas.syncNasBindingNow.mutate({ id });

  deleteBinding = async (id: string): Promise<void> => {
    await lambdaClient.nas.deleteNasBinding.mutate({ id });
  };
}

export const nasService = new NasService();
