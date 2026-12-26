'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import { Icon, Tooltip } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { LockIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Marks an agent synced from an external platform (e.g. Tellhow). Shown right
 * after the agent name in the sidebar; hovering explains what the lock means.
 */
const ExternalAgentLock = memo(() => {
  const { t } = useTranslation('chat');
  const label = t('external.tooltip');

  return (
    <Tooltip title={label}>
      <span
        aria-label={label}
        data-testid="external-agent-lock"
        role="img"
        style={{
          color: cssVar.colorTextDescription,
          display: 'inline-flex',
          flex: 'none',
          marginInlineStart: 4,
          verticalAlign: 'middle',
        }}
      >
        <Icon icon={LockIcon} size={ICON_SIZE.xxs} />
      </span>
    </Tooltip>
  );
});

ExternalAgentLock.displayName = 'ExternalAgentLock';

export default ExternalAgentLock;
