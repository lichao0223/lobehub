'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import { Icon, Tooltip } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { LockIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Marks a connector mirrored from an external platform (e.g. Tellhow). Shown
 * right after the connector name in the MCP list and in the detail header;
 * hovering explains why every write control is unavailable.
 */
const ExternalConnectorLock = memo(() => {
  const { t } = useTranslation('tool');
  const label = t('connector.external.tooltip');

  return (
    <Tooltip title={label}>
      <span
        aria-label={label}
        data-testid="external-connector-lock"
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

ExternalConnectorLock.displayName = 'ExternalConnectorLock';

export default ExternalConnectorLock;
