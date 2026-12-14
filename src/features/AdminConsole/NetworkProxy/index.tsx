'use client';

import {
  Alert,
  Button,
  Center,
  confirmModal,
  Empty,
  Flexbox,
  Spin,
  Text,
  toast,
} from '@lobehub/ui';
import { memo, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import ProxyCard from './ProxyCard';
import {
  type NetworkProxyConfig,
  networkProxyService,
  type NetworkProxyTestResult,
} from './service';
import { styles } from './style';
import TestCard from './TestCard';
import {
  formatSavedAt,
  isDraftConfigured,
  type NetworkProxyDraft,
  parsePort,
  toDraft,
  toUpdate,
} from './utils';

const NetworkProxy = memo(() => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();

  const [config, setConfig] = useState<NetworkProxyConfig | null>(null);
  const [draft, setDraft] = useState<NetworkProxyDraft | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<NetworkProxyTestResult | undefined>();

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const next = await networkProxyService.getConfig();
      setConfig(next);
      setDraft(toDraft(next));
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = useCallback((next: Partial<NetworkProxyDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...next } : prev));
  }, []);

  const save = async () => {
    if (!draft) return;

    const result = toUpdate(draft);
    if (!result.update) {
      toast.error(t(`networkProxy.error.${result.issue}`));
      return;
    }

    setSaving(true);
    try {
      const next = await networkProxyService.update(result.update);
      setConfig(next);
      setDraft(toDraft(next));
      setTestResult(undefined);
      toast.success(t('networkProxy.action.saved'));
    } catch {
      toast.error(t('networkProxy.error.generic'));
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    if (!draft) return;

    // Probe what is on screen, not what is stored: the admin edits the address
    // and then tests it, and the two differ until a save. Fields the draft
    // leaves empty fall back to the stored config server-side.
    const port = parsePort(draft.port);
    const host = draft.host.trim();

    setTesting(true);
    try {
      const result = await networkProxyService.test({
        host: host || undefined,
        // Only a password typed here travels; otherwise the server uses the
        // stored secret, so the credential never round-trips through the page.
        password: draft.password || undefined,
        port,
        protocol: draft.protocol,
        username: draft.password ? draft.username.trim() || undefined : undefined,
      });
      setTestResult(result);
      if (result.ok) {
        const latency =
          result.latencyMs < 1000
            ? `${result.latencyMs}ms`
            : `${(result.latencyMs / 1000).toFixed(2)}s`;
        toast.success(t('networkProxy.test.okToast', { latency }));
      } else {
        toast.error(t('networkProxy.test.failToast'));
      }
    } catch {
      toast.error(t('networkProxy.error.generic'));
    } finally {
      setTesting(false);
    }
  };

  const clearCredential = () => {
    if (!config) return;

    confirmModal({
      cancelText: t('networkProxy.credential.cancel'),
      content: t('networkProxy.credential.clearContent'),
      okButtonProps: { danger: true },
      okText: t('networkProxy.credential.clear'),
      title: t('networkProxy.credential.clearTitle'),
      onOk: async () => {
        const next = await networkProxyService.update({
          clearCredential: true,
          enabled: config.enabled,
          host: config.host,
          noProxy: config.noProxy,
          port: config.port,
          protocol: config.protocol,
        });
        setConfig(next);
        setDraft((prev) =>
          prev ? { ...prev, credentialEditing: false, password: '', username: '' } : prev,
        );
        toast.success(t('networkProxy.credential.cleared'));
      },
    });
  };

  const reset = () => {
    if (!config) return;
    setDraft(toDraft(config));
    setTestResult(undefined);
  };

  const canSave = Boolean(draft && isDraftConfigured(draft)) && !saving;

  const hint =
    testResult && !testResult.ok
      ? t('networkProxy.saveBar.failed')
      : config?.updatedAt
        ? config.updatedBy
          ? t('networkProxy.action.savedBy', {
              by: config.updatedBy,
              time: formatSavedAt(config.updatedAt),
            })
          : t('networkProxy.action.savedAt', { time: formatSavedAt(config.updatedAt) })
        : t('networkProxy.saveBar.unsaved');

  return (
    <>
      <NavHeader>
        <Text weight={500}>{t('networkProxy.title')}</Text>
      </NavHeader>

      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        {loadFailed && !draft ? (
          <Empty
            description={t('networkProxy.error.generic')}
            title={t('networkProxy.error.loadFailed')}
            action={
              <Button
                onClick={() => {
                  void load();
                }}
              >
                {t('networkProxy.action.retry')}
              </Button>
            }
          />
        ) : !draft || !config ? (
          <Center height={320}>
            <Spin />
          </Center>
        ) : (
          <Flexbox gap={tokens.sectionGap}>
            <Text fontSize={13} lineHeight={1.6} type={'secondary'}>
              {t('networkProxy.desc')}
            </Text>

            <ProxyCard
              config={config}
              draft={draft}
              onChange={patch}
              onClearCredential={clearCredential}
            />

            <TestCard
              disabled={!isDraftConfigured(draft)}
              result={testResult}
              testing={testing}
              onTest={() => {
                void runTest();
              }}
            />

            <Alert
              showIcon
              description={t('networkProxy.hint.text')}
              title={t('networkProxy.hint.title')}
              type={'warning'}
            />

            <div {...sx(styles.saveBar)}>
              <span {...sx(styles.footerHint)}>{hint}</span>
              <div {...sx(styles.saveActions)}>
                <Button disabled={saving} onClick={reset}>
                  {t('networkProxy.action.reset')}
                </Button>
                <Button
                  disabled={!canSave}
                  loading={saving}
                  type={'primary'}
                  onClick={() => {
                    void save();
                  }}
                >
                  {t('networkProxy.action.save')}
                </Button>
              </div>
            </div>
          </Flexbox>
        )}
      </SettingContainer>
    </>
  );
});

NetworkProxy.displayName = 'AdminNetworkProxy';

export default NetworkProxy;
