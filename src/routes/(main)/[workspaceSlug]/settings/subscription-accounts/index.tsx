'use client';

import { useEffect } from 'react';

import { useFeatureGateEnabled } from '@/features/AdminConsole/FeatureGates/useFeatureGates';
import SubscriptionAccounts from '@/features/SubscriptionAccounts';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { WorkspaceAdminOnly } from '@/features/WorkspaceSetting';
import { WorkspaceSettingsTabs } from '@/types/workspaceSettings';

/**
 * CUST-030: a closed subscription accounts gate falls back to the workspace
 * General tab for anyone who cannot see the page — the sidebar entry is hidden
 * for the same reason. Nothing renders in the meantime, so the dead page never
 * flashes.
 */
const WorkspaceSubscriptionAccountsSetting = () => {
  const subscriptionAccountsEnabled = useFeatureGateEnabled('subscriptionAccounts');
  const navigate = useWorkspaceAwareNavigate();

  useEffect(() => {
    if (!subscriptionAccountsEnabled) {
      navigate(`/settings/${WorkspaceSettingsTabs.General}`, { replace: true });
    }
  }, [navigate, subscriptionAccountsEnabled]);

  if (!subscriptionAccountsEnabled) return null;

  return (
    <WorkspaceAdminOnly>
      <SubscriptionAccounts />
    </WorkspaceAdminOnly>
  );
};

WorkspaceSubscriptionAccountsSetting.displayName = 'WorkspaceSubscriptionAccountsSetting';

export default WorkspaceSubscriptionAccountsSetting;
