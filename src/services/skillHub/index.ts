import type {
  SkillHubInstallResult,
  SkillHubLabel,
  SkillHubListResult,
  SkillHubSearchResult,
  SkillHubSkillDetail,
  SkillHubStatus,
} from '@lobechat/types';

import { lambdaClient } from '@/libs/trpc/client';

/**
 * Client for the company-internal SkillHub (ClawHub registry).
 *
 * Every call goes through the `skillHub` lambda router: the registry address is
 * server-only (`SKILLHUB_*` env), so the browser never learns the internal API
 * base and no CORS / auth is needed from the page.
 */
class SkillHubService {
  getStatus(): Promise<SkillHubStatus | undefined> {
    return lambdaClient.skillHub.getStatus.query();
  }

  listSkills(params: {
    cursor?: string;
    dir?: string;
    label?: string;
    limit?: number;
    sort?: string;
  }): Promise<SkillHubListResult | undefined> {
    return lambdaClient.skillHub.listSkills.query(params);
  }

  searchSkills(params: {
    label?: string;
    limit?: number;
    query: string;
  }): Promise<SkillHubSearchResult | undefined> {
    return lambdaClient.skillHub.searchSkills.query(params);
  }

  listLabels(): Promise<{ items: SkillHubLabel[] } | undefined> {
    return lambdaClient.skillHub.listLabels.query();
  }

  getSkillDetail(params: {
    slug: string;
    version?: string;
  }): Promise<SkillHubSkillDetail | undefined> {
    return lambdaClient.skillHub.getSkillDetail.query(params);
  }

  installSkill(params: {
    overwrite?: boolean;
    slug: string;
    version?: string;
  }): Promise<SkillHubInstallResult | undefined> {
    return lambdaClient.skillHub.installSkill.mutate(params);
  }
}

export const skillHubService = new SkillHubService();
