'use client';

import type { AdminConsoleFeatureGate, AdminConsoleFeatureGateId } from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR, ADMIN_FEATURE_GATE_IDS } from '@lobechat/types';
import {
  Button,
  Center,
  confirmModal,
  Empty,
  Flexbox,
  Spin,
  Switch,
  Tag,
  Text,
  toast,
} from '@lobehub/ui';
import dayjs from 'dayjs';
import { ChevronRight } from 'lucide-react';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import NavHeader from '@/features/NavHeader';
import SettingContainer from '@/features/Setting/SettingContainer';
import { adminConsoleService } from '@/services/adminConsole';
import { useDensityTokens } from '@/styles/density';
import { sx } from '@/styles/sx';

import { useAdminFeatureGates } from '../hooks/useAdminFeatureGates';
import { errorCodeOf } from '../ModelService/utils';
import ExcludeUsersDrawer from './ExcludeUsersDrawer';
import { FEATURE_GATES_COLUMNS, styles } from './style';
import { GATE_COPY, isAuthGate, normalizeGates, summarizeGates, toUpdateGates } from './utils';

const RULE_KEYS = [
  'featureGates.rules.user',
  'featureGates.rules.exclude',
  'featureGates.rules.admin',
  'featureGates.rules.open',
  'featureGates.rules.sso',
] as const;

interface GateRowProps {
  gate: AdminConsoleFeatureGate;
  gateId: AdminConsoleFeatureGateId;
  last: boolean;
  onOpenExclude: (gateId: AdminConsoleFeatureGateId) => void;
  onToggle: (gateId: AdminConsoleFeatureGateId, next: boolean) => void;
  pending: boolean;
}

const GateRow = memo<GateRowProps>(({ gate, gateId, last, onOpenExclude, onToggle, pending }) => {
  const { t } = useTranslation('adminConsole');
  const copy = GATE_COPY[gateId];
  const name = t(copy.nameKey);

  return (
    <div
      {...sx(styles.row, { gridTemplateColumns: FEATURE_GATES_COLUMNS }, last && styles.rowLast)}
    >
      <div {...sx(styles.gateCell)}>
        <Text weight={500}>{name}</Text>
        <span {...sx(styles.gateDesc)}>{t(copy.descKey)}</span>
        <span {...sx(styles.gateCode)}>{gateId}</span>
      </div>

      <div>
        <Tag color={gate.enabled ? 'success' : 'error'} size={'small'}>
          {t(gate.enabled ? 'featureGates.status.open' : 'featureGates.status.closed')}
        </Tag>
      </div>

      <div>
        {isAuthGate(gateId) ? (
          <Text fontSize={12} type={'secondary'}>
            {t('featureGates.exclude.unavailable')}
          </Text>
        ) : (
          <Button
            aria-label={t('featureGates.exclude.openAria', { name })}
            icon={ChevronRight}
            iconPosition={'end'}
            size={'small'}
            variant={'text'}
            onClick={() => onOpenExclude(gateId)}
          >
            {t('featureGates.exclude.count', { count: gate.excludeUserIds.length })}
          </Button>
        )}
      </div>

      <Switch
        aria-label={t('featureGates.toggleAria', { name })}
        checked={gate.enabled}
        disabled={pending}
        size={'small'}
        onChange={(next) => onToggle(gateId, next)}
      />
    </div>
  );
});

GateRow.displayName = 'AdminFeatureGateRow';

const FeatureGates = memo(() => {
  const { t } = useTranslation('adminConsole');
  const tokens = useDensityTokens();
  const { data, error, isLoading, mutate } = useAdminFeatureGates();

  const [pendingGate, setPendingGate] = useState<AdminConsoleFeatureGateId | null>(null);
  const [drawerGate, setDrawerGate] = useState<AdminConsoleFeatureGateId | null>(null);

  const gates = useMemo(() => normalizeGates(data?.gates), [data?.gates]);
  const summary = useMemo(() => summarizeGates(gates), [gates]);

  const handleError = useCallback(
    (cause: unknown) => {
      const code = errorCodeOf(cause);

      if (code === ADMIN_CONSOLE_ERROR.configConflict) {
        confirmModal({
          cancelText: t('featureGates.errors.conflictDismiss'),
          content: t('featureGates.errors.conflict'),
          okText: t('featureGates.errors.conflictRefresh'),
          title: t('featureGates.errors.conflictTitle'),
          onOk: async () => {
            await mutate();
          },
        });
        return;
      }

      if (code === ADMIN_CONSOLE_ERROR.invalidFeatureGatesConfig) {
        toast.error(t('featureGates.errors.invalid'));
        return;
      }

      toast.error(code ?? t('featureGates.errors.generic'));
    },
    [mutate, t],
  );

  /**
   * Write one gate and paint the saved row immediately.
   *
   * The whole gate map is replaced on the server, so the payload always carries
   * every rendered row with just the one row changed.
   */
  const writeGates = useCallback(
    async (gateId: AdminConsoleFeatureGateId, next: AdminConsoleFeatureGate): Promise<boolean> => {
      setPendingGate(gateId);
      try {
        const result = await adminConsoleService.updateFeatureGatesConfig({
          expectedUpdatedAt: data?.updatedAt ?? undefined,
          gates: toUpdateGates(gates, gateId, next),
        });
        toast.success(t('featureGates.savedAt', { time: dayjs().format('HH:mm') }));
        void mutate(result, { revalidate: false });
        return true;
      } catch (cause) {
        handleError(cause);
        return false;
      } finally {
        setPendingGate(null);
      }
    },
    [data?.updatedAt, gates, handleError, mutate, t],
  );

  const onToggle = useCallback(
    (gateId: AdminConsoleFeatureGateId, nextEnabled: boolean) => {
      if (pendingGate) return;

      const gate = gates[gateId];

      // Turning a gate on takes effect immediately; there is nothing to confirm.
      if (nextEnabled) {
        void writeGates(gateId, { ...gate, enabled: true });
        return;
      }

      const copy = GATE_COPY[gateId];
      confirmModal({
        cancelText: t('featureGates.confirm.cancel'),
        content: isAuthGate(gateId) ? (
          <Flexbox gap={8}>
            <span>{t('featureGates.confirm.sso.hideList')}</span>
            <ul {...sx(styles.confirmList)}>
              <li>{t('featureGates.confirm.sso.pointNoAccount')}</li>
              <li>{t('featureGates.confirm.sso.pointExisting')}</li>
            </ul>
            <span>{t('featureGates.confirm.sso.note')}</span>
          </Flexbox>
        ) : (
          <Flexbox gap={8}>
            <span>{t('featureGates.confirm.hideList')}</span>
            <ul {...sx(styles.confirmList)}>
              {copy.entryKeys.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
            <span>
              {t('featureGates.confirm.excludeNote', { count: gate.excludeUserIds.length })}
            </span>
          </Flexbox>
        ),
        okText: t('featureGates.confirm.closeAction'),
        title: isAuthGate(gateId)
          ? t('featureGates.confirm.sso.title', { name: t(copy.nameKey) })
          : t('featureGates.confirm.closeTitle', { name: t(copy.nameKey) }),
        onOk: async () => {
          await writeGates(gateId, { ...gate, enabled: false });
        },
      });
    },
    [gates, pendingGate, t, writeGates],
  );

  const onSaveExclude = useCallback(
    async (userIds: string[]): Promise<boolean> => {
      if (!drawerGate || isAuthGate(drawerGate)) return false;

      // The drawer stays open after a save so the refreshed list (and a picker
      // dialog that only closes on success) lands in place.
      return writeGates(drawerGate, { ...gates[drawerGate], excludeUserIds: userIds });
    },
    [drawerGate, gates, writeGates],
  );

  // The auth gate has no exception list: guard the drawer against a stray open.
  const onOpenExclude = useCallback((gateId: AdminConsoleFeatureGateId) => {
    if (isAuthGate(gateId)) return;
    setDrawerGate(gateId);
  }, []);

  return (
    <>
      <NavHeader>
        <Text weight={500}>{t('featureGates.title')}</Text>
      </NavHeader>
      <SettingContainer
        maxWidth={1024}
        paddingBlock={`${tokens.pagePaddingBlockStart}px 128px`}
        paddingInline={tokens.pagePaddingInline}
      >
        <Flexbox gap={16}>
          <Text fontSize={12} lineHeight={1.6} type={'secondary'}>
            {t('featureGates.description')}
          </Text>

          {isLoading && !data ? (
            <Center height={240}>
              <Spin />
            </Center>
          ) : error && !data ? (
            <Empty
              description={t('featureGates.errors.loadFailed')}
              title={t('featureGates.title')}
              action={
                <Button onClick={() => void mutate()}>
                  {t('featureGates.errors.conflictRefresh')}
                </Button>
              }
            />
          ) : data ? (
            <>
              <div {...sx(styles.card)}>
                <div {...sx(styles.cardHeader)}>
                  <div {...sx(styles.cardHeaderText)}>
                    <span {...sx(styles.cardTitle)}>{t('featureGates.list.title')}</span>
                    <span {...sx(styles.cardDesc)}>{t('featureGates.list.desc')}</span>
                  </div>
                  <Text fontSize={12} type={'secondary'}>
                    {t('featureGates.summary.open', { count: summary.open })}
                    {' / '}
                    {t('featureGates.summary.closed', { count: summary.closed })}
                  </Text>
                </div>

                <div {...sx(styles.headerRow, { gridTemplateColumns: FEATURE_GATES_COLUMNS })}>
                  <span>{t('featureGates.columns.feature')}</span>
                  <span>{t('featureGates.columns.status')}</span>
                  <span>{t('featureGates.columns.exclude')}</span>
                  <span>{t('featureGates.columns.enabled')}</span>
                </div>

                {ADMIN_FEATURE_GATE_IDS.map((gateId, index) => (
                  <GateRow
                    gate={gates[gateId]}
                    gateId={gateId}
                    key={gateId}
                    last={index === ADMIN_FEATURE_GATE_IDS.length - 1}
                    pending={pendingGate === gateId}
                    onOpenExclude={onOpenExclude}
                    onToggle={onToggle}
                  />
                ))}
              </div>

              <div {...sx(styles.card)}>
                <span {...sx(styles.cardTitle)}>{t('featureGates.rules.title')}</span>
                <div {...sx(styles.rules)}>
                  {RULE_KEYS.map((key) => (
                    <div key={key} {...sx(styles.rule)}>
                      <span {...sx(styles.ruleTitle)}>{t(`${key}.title`)}</span>
                      <span {...sx(styles.cardDesc)}>{t(`${key}.desc`)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </Flexbox>
      </SettingContainer>

      <ExcludeUsersDrawer
        excludeUserIds={drawerGate ? gates[drawerGate].excludeUserIds : []}
        gateId={drawerGate}
        onClose={() => setDrawerGate(null)}
        onSave={onSaveExclude}
      />
    </>
  );
});

FeatureGates.displayName = 'AdminFeatureGates';

export default FeatureGates;
