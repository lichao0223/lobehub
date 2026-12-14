'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import { Button, Flexbox, Icon, Input, Segmented, Switch, Tag } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { Check } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { sx } from '@/styles/sx';

import FieldRow from '../ModelService/FieldRow';
import { type NetworkProxyConfig, PROXY_PROTOCOLS } from './service';
import { styles } from './style';
import type { NetworkProxyDraft } from './utils';
import { buildProxyUrl, DEFAULT_NO_PROXY, formatRelativeTime } from './utils';

interface ProxyCardProps {
  config: NetworkProxyConfig;
  draft: NetworkProxyDraft;
  onChange: (patch: Partial<NetworkProxyDraft>) => void;
  onClearCredential: () => void;
}

const ProxyCard = memo<ProxyCardProps>(({ config, draft, onChange, onClearCredential }) => {
  const { t, i18n } = useTranslation('adminConsole');

  const proxyUrl = buildProxyUrl(draft, config.credentialConfigured);
  const editingCredential = !config.credentialConfigured || draft.credentialEditing;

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

        <FieldRow
          last
          description={t('networkProxy.noProxyDesc')}
          label={t('networkProxy.noProxy')}
        >
          <Input
            placeholder={DEFAULT_NO_PROXY}
            style={{ fontFamily: cssVar.fontFamilyCode, width: '100%' }}
            value={draft.noProxy}
            onChange={(event) => onChange({ noProxy: event.target.value })}
          />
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
});

ProxyCard.displayName = 'AdminNetworkProxyCard';

export default ProxyCard;
