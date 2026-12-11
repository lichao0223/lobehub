'use client';

import { Icon, Tooltip } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { SplitIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { ICON_SIZE } from '@/const/iconSize';

import { describeWorktreeToggle, useWorktreeIsolation } from './useWorktreeIsolation';
import { useWorktreeMode } from './useWorktreeMode';

const styles = stylex.create({
  // Lucide's Split stands upright (trunk below, branching up); turned a quarter
  // clockwise the trunk comes in from the left and forks to the right.
  icon: { transform: 'rotate(90deg)' },
  off: {
    color: { 'default': cssVar.colorTextTertiary, ':hover': cssVar.colorText },
    backgroundColor: { 'default': null, ':hover': cssVar.colorFillTertiary },
  },
  // Info blue, like the composer's other "on" switches (Memory, the SDK runtime
  // chip): the neutral primary barely differs from the off state at this size.
  on: {
    color: cssVar.colorInfo,
    backgroundColor: { 'default': cssVar.colorInfoBg, ':hover': cssVar.colorInfoBgHover },
  },
  // On, and staying on: the reason lives in the tooltip, and the cursor says the
  // click will not do anything before the tooltip has been read.
  forced: {
    cursor: 'not-allowed',
    backgroundColor: { 'default': cssVar.colorInfoBg, ':hover': cssVar.colorInfoBg },
  },
  pending: { cursor: 'progress', opacity: 0.5 },
  toggle: {
    cursor: 'pointer',
    display: 'inline-flex',
    flex: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '22px',
    borderRadius: '4px',
    transition: 'background 0.2s, color 0.2s',
    backgroundImage: 'none',
  },
  tooltip: { display: 'flex', flexDirection: 'column', gap: '2px' },
  tooltipHint: { fontSize: '12px', opacity: 0.75 },
});

interface WorktreeToggleProps {
  /** The branch the new worktree would be cut from, named in the tooltip. */
  baseBranch?: string;
  keyDeviceId?: string;
  path: string;
}

/**
 * The new-topic composer's "New worktree" switch. On, the first send cuts a
 * new `lobehub/…` branch from the picked branch into its own worktree and runs
 * the topic there, leaving this directory untouched. Remembered per directory.
 *
 * On a machine an administrator shared into the workspace, several members use
 * the same physical checkout, so the switch reads as permanently on and the
 * tooltip carries the reason plus how many conversations already run there.
 * See `describeWorktreeToggle` for that copy.
 *
 * The icon is a sideways Split: one line in from the left, forking into two
 * paths to the right — "branch off a separate line of work from here". Not
 * `GitFork`: the worktree switcher and `StaleGitSnapshot` already use it to say
 * "you are inside a linked worktree", a state rather than this action.
 */
export const WorktreeToggle = ({ baseBranch, keyDeviceId, path }: WorktreeToggleProps) => {
  const { t } = useTranslation('device');
  const { enabled, ready, setEnabled } = useWorktreeMode(keyDeviceId, path);
  const { running, shared } = useWorktreeIsolation(keyDeviceId, path);
  const view = describeWorktreeToggle({ enabled, ready, running, shared });

  return (
    <Tooltip
      title={
        <div {...stylex.props(styles.tooltip)}>
          <span>
            {view.state === 'shared'
              ? t('workingDirectory.worktreeToggleShared')
              : view.state === 'on'
                ? t('workingDirectory.worktreeToggleOn')
                : t('workingDirectory.worktreeToggle')}
          </span>
          <span {...stylex.props(styles.tooltipHint)}>
            {view.state === 'shared'
              ? t('workingDirectory.worktreeToggleSharedHint')
              : view.state === 'on'
                ? t('workingDirectory.worktreeToggleOnHint', { branch: baseBranch ?? '' })
                : t('workingDirectory.worktreeToggleOffHint')}
          </span>
          {view.runningCount > 0 && (
            <span {...stylex.props(styles.tooltipHint)}>
              {t('workingDirectory.worktreeToggleSharedRunning', { count: view.runningCount })}
            </span>
          )}
        </div>
      }
    >
      <div
        aria-busy={!shared && !ready}
        aria-disabled={shared || undefined}
        aria-pressed={view.on}
        role="button"
        tabIndex={0}
        aria-label={
          view.state === 'shared'
            ? t('workingDirectory.worktreeToggleShared')
            : t('workingDirectory.worktreeToggle')
        }
        {...stylex.props(
          styles.toggle,
          view.on ? styles.on : styles.off,
          shared && styles.forced,
          !shared && !ready && styles.pending,
        )}
        onClick={view.interactive ? () => void setEnabled(!enabled) : undefined}
        onKeyDown={(event) => {
          if (!view.interactive || (event.key !== 'Enter' && event.key !== ' ')) return;
          event.preventDefault();
          void setEnabled(!enabled);
        }}
      >
        <Icon icon={SplitIcon} size={ICON_SIZE.sm} {...stylex.props(styles.icon)} />
      </div>
    </Tooltip>
  );
};
