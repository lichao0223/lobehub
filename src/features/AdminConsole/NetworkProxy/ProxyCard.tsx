'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import { Button, Flexbox, Icon, Input, Segmented, Switch, Tag } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { Check } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { sx } from '@/styles/sx';

import FieldRow from '../ModelService/FieldRow';
import { type NetworkProxyConfig, type NetworkProxyTestResult, PROXY_PROTOCOLS } from './service';
import { styles } from './style';
import {
  buildProxyUrl,
  DEFAULT_NO_PROXY,
  formatRelativeTime,
  isDraftConfigured,
  type NetworkProxyDraft,
} from './utils';

interface ProxyCardProps {
  config: NetworkProxyConfig;
  draft: NetworkProxyDraft;
  onChange: (patch: Partial<NetworkProxyDraft>) => void;
  onClearCredential: () => void;
  onTest: () => void;
  result?: NetworkProxyTestResult;
  testing: boolean;
}

const formatLatency = (latencyMs: number) =>
  latencyMs < 1000 ? `${latencyMs}ms` : `${(latencyMs / 1000).toFixed(2)}s`;

const ProxyCard = memo<ProxyCardProps>(
  ({ config, draft, onChange, onClearCredential, onTest, result, testing }) => {
    const { t, i18n } = useTranslation('adminConsole');

    const proxyUrl = buildProxyUrl(draft, config.credentialConfigured);
    const editingCredential = !config.credentialConfigured || draft.credentialEditing;
    const canTest = isDraftConfigured(draft);
    const failed = result && !result.ok;
    const succeeded = result?.ok === true;

    return (
      <div {...sx(styles.card)}>
        <div {...sx(styles.cardHeader)}>
          <div {...sx(styles.cardHeaderText)}>
            <span {...sx(styles.cardTitle)}>{t('networkProxy.card.title')}</span>
            <span {...sx(styles.cardDesc)}>{t('networkProxy.card.desc')}</span>
          </div>
          <Tag color={config.enabled ? 'success' : undefined} size={'small'}>
            {t(config.enabled ? 'networkProxy.status.enabled' : 'networkProxy.status.disabled')}
          </Tag>
        </div>

        <div>
          <FieldRow description={t('networkProxy.enabledDesc')} label={t('networkProxy.enabled')}>
            <Switch checked={draft.enabled} onChange={(enabled) => onChange({ enabled })} />
          </FieldRow>

          <FieldRow description={t('networkProxy.protocolDesc')} label={t('networkProxy.protocol')}>
            <Segmented
              block
              options={PROXY_PROTOCOLS.map((protocol) => ({ label: protocol, value: protocol }))}
              value={draft.protocol}
              onChange={(protocol) => onChange({ protocol })}
            />
          </FieldRow>

          <FieldRow description={t('networkProxy.hostDesc')} label={t('networkProxy.host')}>
            <Input
              placeholder={t('networkProxy.hostPlaceholder')}
              style={{ fontFamily: cssVar.fontFamilyCode, width: '100%' }}
              value={draft.host}
              onChange={(event) => onChange({ host: event.target.value })}
            />
          </FieldRow>

          <FieldRow label={t('networkProxy.port')}>
            <Input
              inputMode={'numeric'}
              placeholder={t('networkProxy.portPlaceholder')}
              style={{ fontFamily: cssVar.fontFamilyCode, maxWidth: 120 }}
              value={draft.port}
              onChange={(event) => onChange({ port: event.target.value })}
            />
          </FieldRow>

          <FieldRow
            description={t('networkProxy.credentialDesc')}
            label={t('networkProxy.credential')}
          >
            {editingCredential ? (
              <Flexbox gap={8} width={'100%'}>
                <Input
                  autoComplete={'off'}
                  placeholder={t('networkProxy.credential.usernamePlaceholder')}
                  value={draft.username}
                  onChange={(event) => onChange({ username: event.target.value })}
                />
                <Input
                  autoComplete={'new-password'}
                  type={'password'}
                  value={draft.password}
                  placeholder={t(
                    draft.credentialEditing
                      ? 'networkProxy.credential.newPasswordPlaceholder'
                      : 'networkProxy.credential.passwordPlaceholder',
                  )}
                  onChange={(event) => onChange({ password: event.target.value })}
                />
                {draft.credentialEditing && (
                  <Flexbox horizontal justify={'flex-end'}>
                    <Button
                      size={'small'}
                      type={'text'}
                      onClick={() =>
                        onChange({ credentialEditing: false, password: '', username: '' })
                      }
                    >
                      {t('networkProxy.credential.cancel')}
                    </Button>
                  </Flexbox>
                )}
              </Flexbox>
            ) : (
              <div {...sx(styles.credential)}>
                <div {...sx(styles.credentialPill)}>
                  <span {...sx(styles.credentialTick)}>
                    <Icon icon={Check} size={ICON_SIZE.sm} />
                  </span>
                  <span
                    style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {t('networkProxy.credential.configured', {
                      time: formatRelativeTime(config.credentialUpdatedAt, i18n.language),
                    })}
                  </span>
                </div>
                <Button size={'small'} onClick={() => onChange({ credentialEditing: true })}>
                  {t('networkProxy.credential.replace')}
                </Button>
                <Button size={'small'} type={'text'} onClick={onClearCredential}>
                  {t('networkProxy.credential.clear')}
                </Button>
              </div>
            )}
          </FieldRow>

          <FieldRow description={t('networkProxy.noProxyDesc')} label={t('networkProxy.noProxy')}>
            <Input
              placeholder={DEFAULT_NO_PROXY}
              style={{ fontFamily: cssVar.fontFamilyCode, width: '100%' }}
              value={draft.noProxy}
              onChange={(event) => onChange({ noProxy: event.target.value })}
            />
          </FieldRow>

          <FieldRow
            last
            description={t('networkProxy.test.desc')}
            label={t('networkProxy.test.title')}
          >
            <Flexbox align={'flex-end'} gap={4} style={{ minWidth: 0 }}>
              <Flexbox horizontal align={'center'} gap={8} wrap={'wrap'}>
                <Tag color={result ? (succeeded ? 'success' : 'error') : undefined} size={'small'}>
                  {t(
                    succeeded
                      ? 'networkProxy.test.okTitle'
                      : failed
                        ? 'networkProxy.test.failed'
                        : 'networkProxy.test.idleTitle',
                  )}
                </Tag>
                <Button disabled={!canTest} loading={testing} size={'small'} onClick={onTest}>
                  {t(
                    testing
                      ? 'networkProxy.test.testing'
                      : result
                        ? 'networkProxy.test.again'
                        : 'networkProxy.test.start',
                  )}
                </Button>
              </Flexbox>
              <span {...sx(styles.meta)}>
                {succeeded
                  ? t('networkProxy.test.okDesc', {
                      latency: formatLatency(result.latencyMs),
                    })
                  : failed
                    ? t('networkProxy.test.failDesc')
                    : t('networkProxy.test.idleDesc')}
              </span>
              {result && failed && (
                <span {...sx(styles.probeMeta)}>
                  {t('networkProxy.test.elapsed', { latency: formatLatency(result.latencyMs) })}
                </span>
              )}
              {!canTest && <span {...sx(styles.meta)}>{t('networkProxy.test.needsConfig')}</span>}
              {/* The raw failure text, verbatim: it is the only diagnostic the admin gets. */}
              {failed && result.error && <div {...sx(styles.probeError)}>{result.error}</div>}
            </Flexbox>
          </FieldRow>
        </div>

        <div {...sx(styles.preview)}>
          <div {...sx(styles.previewLine)}>
            <span {...sx(styles.previewKey)}>http.proxy</span>
            <span {...sx(styles.previewValue)}>{proxyUrl ?? '—'}</span>
          </div>
          <div {...sx(styles.previewLine)}>
            <span {...sx(styles.previewKey)}>http.noProxy</span>
            <span {...sx(styles.previewValue)}>{draft.noProxy.trim() || '—'}</span>
          </div>
          <span {...sx(styles.previewNote)}>{t('networkProxy.preview.note')}</span>
        </div>
      </div>
    );
  },
);

ProxyCard.displayName = 'AdminNetworkProxyCard';

export default ProxyCard;
