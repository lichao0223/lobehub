'use client';

import type {
  AdminConsoleImGatewayCallbackStatus,
  AdminConsoleImGatewayStatus,
} from '@lobechat/types';
import {
  Button,
  Center,
  confirmModal,
  copyToClipboard,
  Empty,
  Flexbox,
  Spin,
  Tag,
  Text,
  toast,
} from '@lobehub/ui';
import { Copy } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { adminConsoleService } from '@/services/adminConsole';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import CallbackCard from './CallbackCard';
import { styles } from './style';

const ImGateway = memo(() => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();

  const [status, setStatus] = useState<AdminConsoleImGatewayStatus | null>(null);
  const [callback, setCallback] = useState<AdminConsoleImGatewayCallbackStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const [nextStatus, nextCallback] = await Promise.all([
        adminConsoleService.getImGatewayStatus(),
        adminConsoleService.getImGatewayCallbackStatus(),
      ]);
      setStatus(nextStatus);
      setCallback(nextCallback);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const generate = useCallback(async () => {
    setGenerating(true);
    setCopied(false);
    try {
      const result = await adminConsoleService.generateImGatewayToken();
      // The plaintext is kept in memory only for this visit; a reload shows the mask.
      setFreshToken(result.token);
      setStatus({ configured: true, maskedToken: result.maskedToken });
      toast.success(t('imGateway.generated'));
    } catch {
      toast.error(t('imGateway.error.generateFailed'));
    } finally {
      setGenerating(false);
    }
  }, [t]);

  const copy = useCallback(async () => {
    if (!freshToken) return;
    try {
      await copyToClipboard(freshToken);
      setCopied(true);
      toast.success(t('imGateway.action.copied'));
    } catch {
      toast.error(t('imGateway.error.copyFailed'));
    }
  }, [freshToken, t]);

  const reset = useCallback(() => {
    confirmModal({
      cancelText: t('imGateway.reset.cancel'),
      content: t('imGateway.reset.content'),
      okButtonProps: { danger: true },
      okText: t('imGateway.reset.ok'),
      title: t('imGateway.reset.title'),
      onOk: async () => {
        await generate();
      },
    });
  }, [generate, t]);

  return (
    <>
      <NavHeader>
        <Text weight={500}>{t('imGateway.title')}</Text>
      </NavHeader>

      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        {loadFailed && !status ? (
          <Empty
            description={t('imGateway.error.loadFailedDesc')}
            title={t('imGateway.error.loadFailed')}
            action={
              <Button
                onClick={() => {
                  void load();
                }}
              >
                {t('imGateway.action.retry')}
              </Button>
            }
          />
        ) : !status ? (
          <Center height={320}>
            <Spin />
          </Center>
        ) : (
          <Flexbox gap={tokens.sectionGap}>
            <Flexbox gap={4}>
              <Text fontSize={12} lineHeight={1.6} type={'secondary'}>
                {t('imGateway.desc')}
              </Text>
              <Text fontSize={12} lineHeight={1.6} type={'secondary'}>
                {t('imGateway.usage')}
              </Text>
            </Flexbox>

            <div {...sx(styles.card)}>
              <div {...sx(styles.cardHeader)}>
                <div {...sx(styles.cardHeaderText)}>
                  <span {...sx(styles.cardTitle)}>{t('imGateway.card.title')}</span>
                  <span {...sx(styles.cardDesc)}>{t('imGateway.card.desc')}</span>
                </div>
                <Tag color={status.configured ? 'success' : undefined} size={'small'}>
                  {t(
                    status.configured
                      ? 'imGateway.status.configured'
                      : 'imGateway.status.unconfigured',
                  )}
                </Tag>
              </div>

              {freshToken ? (
                <div {...sx(styles.oneTime)} role={'status'}>
                  <Text weight={500}>{t('imGateway.oneTime.title')}</Text>
                  <span {...sx(styles.oneTimeDesc)}>{t('imGateway.oneTime.desc')}</span>
                  <div {...sx(styles.tokenRow)}>
                    <code {...sx(styles.tokenCode)}>{freshToken}</code>
                    <Button
                      icon={Copy}
                      size={'small'}
                      onClick={() => {
                        void copy();
                      }}
                    >
                      {copied ? t('imGateway.action.copied') : t('imGateway.action.copy')}
                    </Button>
                  </div>
                </div>
              ) : null}

              {status.configured ? (
                <div {...sx(styles.maskedRow)}>
                  <div {...sx(styles.tokenPill)}>
                    <span {...sx(styles.maskedLabel)}>{t('imGateway.masked.label')}</span>
                    <code {...sx(styles.maskedValue)}>{status.maskedToken}</code>
                  </div>
                  <Button danger loading={generating} onClick={reset}>
                    {t('imGateway.action.reset')}
                  </Button>
                </div>
              ) : (
                <div {...sx(styles.maskedRow)}>
                  <span {...sx(styles.emptyText)}>{t('imGateway.empty')}</span>
                  <Button
                    loading={generating}
                    type={'primary'}
                    onClick={() => {
                      void generate();
                    }}
                  >
                    {t('imGateway.action.generate')}
                  </Button>
                </div>
              )}
            </div>

            {callback ? <CallbackCard status={callback} onSaved={setCallback} /> : null}
          </Flexbox>
        )}
      </SettingContainer>
    </>
  );
});

ImGateway.displayName = 'AdminImGateway';

export default ImGateway;
