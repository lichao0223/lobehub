import type {
  NasConnectionTestResult,
  NasDirectoryEntry,
  NasSourceInput,
  NasSourceItemView,
} from '@lobechat/types';

import {
  adminConsoleService,
  type NasSourceDeleteImpact,
  type NasSourceDirectoriesInput,
  type NasSourceTestInput,
} from '@/services/adminConsole';

export type { NasSourceDeleteImpact, NasSourceDirectoriesInput, NasSourceTestInput };

/**
 * NAS (SMB) sources as the admin page consumes them (CUST-031).
 *
 * One import for "list, write, probe, browse" so the page and its modals never
 * talk to `lambdaClient` directly. The shapes are the server contract from
 * `@lobechat/types`; the password is write-only and never comes back.
 */
export const nasSourcesService = {
  list: (): Promise<NasSourceItemView[]> => adminConsoleService.listNasSources(),

  create: (input: NasSourceInput & { password: string }): Promise<NasSourceItemView> =>
    adminConsoleService.createNasSource(input),

  update: (id: string, input: NasSourceInput): Promise<NasSourceItemView> =>
    adminConsoleService.updateNasSource({ ...input, id }),

  remove: (id: string): Promise<void> => adminConsoleService.deleteNasSource(id),

  getDeleteImpact: (id: string): Promise<NasSourceDeleteImpact> =>
    adminConsoleService.getNasSourceDeleteImpact(id),

  test: (input: NasSourceTestInput = {}): Promise<NasConnectionTestResult> =>
    adminConsoleService.testNasSourceConnection(input),

  listDirectories: (
    input: NasSourceDirectoriesInput = {},
  ): Promise<{ entries: NasDirectoryEntry[] }> => adminConsoleService.listNasDirectories(input),
};
