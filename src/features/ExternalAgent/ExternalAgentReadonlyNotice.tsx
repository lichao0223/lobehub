'use client';

import { AGENT_PROFILE_URL } from '@lobechat/const';
import { Alert, Button } from '@lobehub/ui';
import { CopyIcon } from 'lucide-react';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { usePermission } from '@/hooks/usePermission';
import { useHomeStore } from '@/store/home';

import { useIsExternalAgent } from './useIsExternalAgent';

interface ExternalAgentReadonlyNoticeProps {
  agentId?: string;
}

/**
 * Read-only banner for the profile/settings pages of an agent synced from an
 * external platform. The only way to change one is to duplicate it into an
 * ordinary local agent.
 */
const ExternalAgentReadonlyNotice = memo<ExternalAgentReadonlyNoticeProps>(({ agentId }) => {
  const { t } = useTranslation('chat');
  const isExternal = useIsExternalAgent(agentId);
  const duplicateAgent = useHomeStore((s) => s.duplicateAgent);
  const navigate = useWorkspaceAwareNavigate();
  const { allowed: canCreate } = usePermission('create_content');
  const [pending, setPending] = useState(false);

  const handleDuplicate = useCallback(async () => {
    if (!agentId || pending) return;
    setPending(true);
    try {
      const newAgentId = await duplicateAgent(agentId);
      if (newAgentId) navigate(AGENT_PROFILE_URL(newAgentId));
    } finally {
      setPending(false);
    }
  }, [agentId, duplicateAgent, navigate, pending]);

  if (!isExternal) return null;

  return (
    <div data-testid="external-agent-readonly-notice" style={{ marginBlock: '8px 16px' }}>
      <Alert
        showIcon
        description={t('external.sourceLine')}
        title={t('external.readonlyHint')}
        type={'info'}
        action={
          <Button
            disabled={!canCreate}
            icon={CopyIcon}
            loading={pending}
            size={'small'}
            onClick={handleDuplicate}
          >
            {t('external.duplicateAsMine')}
          </Button>
        }
      />
    </div>
  );
});

ExternalAgentReadonlyNotice.displayName = 'ExternalAgentReadonlyNotice';

export default ExternalAgentReadonlyNotice;
