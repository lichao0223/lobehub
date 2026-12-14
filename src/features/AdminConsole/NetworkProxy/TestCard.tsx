'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import { Button, Icon, Tag } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { Check, Radar, X } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { sx } from '@/styles/sx';

import type { NetworkProxyTestResult } from './service';
import { styles } from './style';

interface TestCardProps {
  /** Host and port are still missing, so there is nothing to probe. */
  disabled: boolean;
  onTest: () => void;
  result?: NetworkProxyTestResult;
  testing: boolean;
}

const formatLatency = (latencyMs: number) =>
  latencyMs < 1000 ? `${latencyMs}ms` : `${(latencyMs / 1000).toFixed(2)}s`;

const TestCard = memo<TestCardProps>(({ disabled, onTest, result, testing }) => {
  const { t } = useTranslation('adminConsole');

  const failed = result && !result.ok;
  const succeeded = result?.ok === true;

  const probeStyle = succeeded
    ? styles.probeSuccess
    : failed
      ? styles.probeFailed
      : styles.probeIdle;

  const titleStyle = succeeded
    ? styles.probeTitleSuccess
    : failed
      ? styles.probeTitleFailed
      : styles.probeTitleIdle;

  return (
    <div {...sx(styles.card)}>
      <div {...sx(styles.cardHeader)}>
        <div {...sx(styles.cardHeaderText)}>
          <span {...sx(styles.cardTitle)}>{t('networkProxy.test.title')}</span>
          <span {...sx(styles.cardDesc)}>{t('networkProxy.test.desc')}</span>
        </div>
        {failed && (
          <Tag color={'error'} size={'small'}>
            {t('networkProxy.test.failed')}
          </Tag>
        )}
      </div>

      <div {...sx(styles.probe, probeStyle)}>
        <div {...sx(styles.probeIcon)}>
          {succeeded ? (
            <Icon icon={Check} size={ICON_SIZE.md} style={{ color: cssVar.colorSuccess }} />
          ) : failed ? (
            <Icon icon={X} size={ICON_SIZE.md} style={{ color: cssVar.colorError }} />
          ) : (
            <Icon icon={Radar} size={ICON_SIZE.md} style={{ color: cssVar.colorTextTertiary }} />
          )}
        </div>

        <div {...sx(styles.probeBody)}>
          <span {...sx(styles.probeTitle, titleStyle)}>
            {t(
              succeeded
                ? 'networkProxy.test.okTitle'
                : failed
                  ? 'networkProxy.test.failTitle'
                  : 'networkProxy.test.idleTitle',
            )}
          </span>
          <span {...sx(styles.probeDesc)}>
            {succeeded
              ? t('networkProxy.test.okDesc', { latency: formatLatency(result.latencyMs) })
              : failed
                ? t('networkProxy.test.failDesc')
                : t('networkProxy.test.idleDesc')}
          </span>

          {/* The raw failure text, verbatim: it is the only diagnostic the admin gets. */}
          {failed && result.error && <div {...sx(styles.probeError)}>{result.error}</div>}

          <div {...sx(styles.actionRow)}>
            <Button
              disabled={disabled}
              loading={testing}
              size={'small'}
              type={failed ? 'primary' : 'default'}
              onClick={onTest}
            >
              {t(
                testing
                  ? 'networkProxy.test.testing'
                  : result
                    ? 'networkProxy.test.again'
                    : 'networkProxy.test.start',
              )}
            </Button>
            {result && (
              <span {...sx(styles.probeMeta)}>
                {t('networkProxy.test.elapsed', { latency: formatLatency(result.latencyMs) })}
              </span>
            )}
            {disabled && (
              <span {...sx(styles.probeMeta)}>{t('networkProxy.test.needsConfig')}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

TestCard.displayName = 'AdminNetworkProxyTestCard';

export default TestCard;
