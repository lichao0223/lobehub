import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { WorktreeToggle } from '../DraftGit/WorktreeToggle';

const mode = vi.hoisted(() => ({ enabled: false, ready: true, setEnabled: vi.fn() }));
const isolation = vi.hoisted(() => ({ running: 0, shared: false }));

vi.mock('../DraftGit/useWorktreeMode', () => ({
  useWorktreeMode: () => ({
    enabled: mode.enabled,
    ready: mode.ready,
    setEnabled: mode.setEnabled,
  }),
}));

vi.mock('../DraftGit/useWorktreeIsolation', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useWorktreeIsolation: () => ({ running: isolation.running, shared: isolation.shared }),
  };
});

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    Icon: () => <span data-testid="icon" />,
    Tooltip: ({ children, title }: { children: ReactNode; title: ReactNode }) => (
      <span data-testid="tooltip">
        {children}
        <span data-testid="tooltip-title">{title}</span>
      </span>
    ),
  };
});

const COPY: Record<string, string> = {
  'workingDirectory.worktreeToggle': 'New worktree',
  'workingDirectory.worktreeToggleOffHint':
    'Sending leaves this directory as it is. Turn it on to work in a new worktree.',
  'workingDirectory.worktreeToggleOn': 'New worktree: on',
  'workingDirectory.worktreeToggleOnHint':
    'Sending creates a new branch and worktree from trunk; this directory stays as it is',
  'workingDirectory.worktreeToggleShared': 'New worktree: always on',
  'workingDirectory.worktreeToggleSharedHint':
    'This machine is shared with the whole workspace, so several people use it. Every conversation works in its own worktree to keep you out of each other’s branches, which is why this can’t be turned off.',
  'workingDirectory.worktreeToggleSharedRunning':
    '{{count}} conversations are already running in this directory; each works in its own worktree so they don’t affect each other.',
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const text = COPY[key] ?? key;
      return values?.count === undefined
        ? text
        : text.replace('{{count}}', String(values.count)).replace('{{branch}}', 'trunk');
    },
  }),
}));

const renderToggle = () => render(<WorktreeToggle baseBranch={'trunk'} path={'/repo'} />);
const getToggle = () => screen.getByRole('button');

describe('WorktreeToggle rendering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mode.enabled = false;
    mode.ready = true;
    isolation.running = 0;
    isolation.shared = false;
  });

  it('renders an administrator-shared machine as on, disabled and explained', () => {
    isolation.shared = true;
    renderToggle();

    expect(getToggle()).toHaveAttribute('aria-pressed', 'true');
    expect(getToggle()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('tooltip-title')).toHaveTextContent('New worktree: always on');
    expect(screen.getByTestId('tooltip-title')).toHaveTextContent(
      'This machine is shared with the whole workspace',
    );

    fireEvent.click(getToggle());
    fireEvent.keyDown(getToggle(), { key: 'Enter' });
    fireEvent.keyDown(getToggle(), { key: ' ' });
    expect(mode.setEnabled).not.toHaveBeenCalled();
  });

  it('keeps a personal device clickable, with no disabled state or forced copy', () => {
    renderToggle();

    expect(getToggle()).not.toHaveAttribute('aria-disabled');
    expect(getToggle()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('tooltip-title')).not.toHaveTextContent(
      'This machine is shared with the whole workspace',
    );

    fireEvent.click(getToggle());
    expect(mode.setEnabled).toHaveBeenCalledWith(true);
  });

  it('keeps the existing keyboard behaviour for a personal device', () => {
    renderToggle();

    fireEvent.keyDown(getToggle(), { key: 'Enter' });
    expect(mode.setEnabled).toHaveBeenCalledWith(true);
  });

  it('hides the running count for zero or one conversation and shows it from two', () => {
    isolation.shared = true;
    isolation.running = 1;
    const { rerender } = render(<WorktreeToggle baseBranch={'trunk'} path={'/repo'} />);
    expect(screen.getByTestId('tooltip-title')).not.toHaveTextContent('already running');

    isolation.running = 2;
    rerender(<WorktreeToggle baseBranch={'trunk'} path={'/repo'} />);
    expect(screen.getByTestId('tooltip-title')).toHaveTextContent(
      '2 conversations are already running in this directory',
    );
  });
});
