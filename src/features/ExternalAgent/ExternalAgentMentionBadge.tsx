'use client';

import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

/** Text badge appended to an external agent's label in the @ mention menu. */
const ExternalAgentMentionBadge = memo(() => {
  const { t } = useTranslation('chat');

  return (
    <span
      data-testid="external-agent-mention-badge"
      style={{
        backgroundColor: cssVar.colorFillTertiary,
        borderRadius: 4,
        color: cssVar.colorTextDescription,
        flex: 'none',
        fontSize: 10,
        fontWeight: 500,
        lineHeight: '16px',
        paddingInline: 4,
      }}
    >
      {t('external.badge')}
    </span>
  );
});

ExternalAgentMentionBadge.displayName = 'ExternalAgentMentionBadge';

export default ExternalAgentMentionBadge;
