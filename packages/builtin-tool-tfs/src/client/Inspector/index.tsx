'use client';

import type { BuiltinInspector, BuiltinInspectorProps } from '@lobechat/types';
import { cx } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { inspectorTextStyles, shinyTextStyles } from '@/styles';

import type { TfsApiNameType, TfsToolState } from '../../types';
import { TfsApiName, TfsIdentifier } from '../../types';

const styles = stylex.create({
  chip: {
    backgroundColor: cssVar.colorFillTertiary,
    borderRadius: 999,
    color: cssVar.colorTextSecondary,
    flexShrink: 1,
    fontSize: 12,
    marginInlineStart: 6,
    minWidth: 0,
    overflow: 'hidden',
    paddingBlock: 2,
    paddingInline: 8,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  iterations: { display: 'inline-flex', gap: 4, alignItems: 'center', minWidth: 0 },
});

/** A real project holds 100+ iterations; the row names the newest few and counts the rest. */
const MAX_ITERATION_CHIPS = 3;

type Props = BuiltinInspectorProps<Record<string, any>, TfsToolState>;

const createInspector = (apiName: TfsApiNameType) => {
  const Inspector = memo<Props>((props) => {
    const { t } = useTranslation('plugin');
    const args = { ...props.partialArgs, ...props.args };
    // The subject of the call; every TFS api names one except listProjects.
    const chip =
      args.project ?? (Array.isArray(args.ids) ? args.ids.join(', ') : undefined) ?? args.iteration;
    const busy = !!(props.isArgumentsStreaming || props.isLoading);
    // A failed read shows its stable code instead of a fake row count.
    const code = props.result?.error?.code;
    // Creation reads best as "would create": the type and title, plus the parent when there is one.
    const creating =
      apiName === TfsApiName.createWorkItem
        ? [args.type, args.title].filter((part) => typeof part === 'string' && part).join(' / ')
        : apiName === TfsApiName.createPullRequest
          ? [args.sourceBranch, args.targetBranch]
              .filter((part) => typeof part === 'string' && part)
              .join(' → ')
          : undefined;
    const parent = apiName === TfsApiName.createWorkItem ? (args.parentId ?? undefined) : undefined;
    // The iteration tree a listIterations call read, so the row shows what was found.
    const iterations =
      apiName === TfsApiName.listIterations
        ? (props.pluginState?.iterations ?? props.result?.state?.iterations)
        : undefined;
    const shownIterations = Array.isArray(iterations)
      ? [...iterations]
          .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
          .slice(0, MAX_ITERATION_CHIPS)
      : [];
    const restIterations = Array.isArray(iterations)
      ? iterations.length - shownIterations.length
      : 0;

    return (
      <div className={inspectorTextStyles.root}>
        <span className={cx(busy && shinyTextStyles.shinyText)}>
          {t(`builtins.${TfsIdentifier}.apiName.${apiName}`)}
        </span>
        {typeof creating === 'string' && creating && (
          <span {...stylex.props(styles.chip)}>
            {t(`builtins.${TfsIdentifier}.inspector.creating`)}: {creating}
          </span>
        )}
        {!creating && typeof chip === 'string' && chip && (
          <span {...stylex.props(styles.chip)}>{chip}</span>
        )}
        {parent !== undefined && (
          <span {...stylex.props(styles.chip)}>
            {t(`builtins.${TfsIdentifier}.inspector.parent`)}: #{String(parent)}
          </span>
        )}
        {shownIterations.length > 0 && (
          <span {...stylex.props(styles.iterations)}>
            {shownIterations.map((iteration) => (
              <span {...stylex.props(styles.chip)} key={iteration.path}>
                {iteration.name}
              </span>
            ))}
            {restIterations > 0 && (
              <span {...stylex.props(styles.chip)}>{`+${restIterations}`}</span>
            )}
          </span>
        )}
        {typeof code === 'string' && code && <span {...stylex.props(styles.chip)}>{code}</span>}
      </div>
    );
  });
  Inspector.displayName = `Tfs${apiName}Inspector`;
  return Inspector as unknown as BuiltinInspector;
};

export const TfsInspectors: Record<string, BuiltinInspector> = Object.fromEntries(
  Object.values(TfsApiName).map((apiName) => [apiName, createInspector(apiName)]),
);
