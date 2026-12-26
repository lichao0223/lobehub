/**
 * @vitest-environment happy-dom
 */
import type { AdminUserSummary } from '@lobechat/types';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AddExcludeUsersModal from './AddExcludeUsersModal';

const uiMocks = vi.hoisted(() => ({
  close: vi.fn(),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  const React = await import('react');

  const Button = ({ children, disabled, loading, ...rest }: any) =>
    React.createElement(
      'button',
      {
        ...rest,
        'aria-busy': loading || undefined,
        'disabled': disabled || loading,
        'type': 'button',
      },
      children,
    );

  return {
    ...actual,
    Button,
    useModalContext: () => ({ close: uiMocks.close }),
  };
});

vi.mock('@/components/UserAvatar', () => ({
  default: () => <span data-testid={'user-avatar'} />,
}));

const state = vi.hoisted(() => ({
  error: undefined as unknown,
  isLoading: false,
  params: undefined as { page?: number; pageSize?: number; q?: string; role?: string } | undefined,
  users: [] as AdminUserSummary[],
}));

vi.mock('../hooks/useAdminUsers', () => ({
  useAdminUsers: (params: { page?: number; pageSize?: number; q?: string; role?: string }) => {
    state.params = params;
    const q = params.q?.toLowerCase();
    const items = q
      ? state.users.filter((user) =>
          [user.fullName, user.username, user.email].some((field) =>
            field?.toLowerCase().includes(q),
          ),
        )
      : state.users;
    return {
      data: { items, page: 1, pageSize: 50, total: items.length },
      error: state.error,
      isLoading: state.isLoading,
    };
  },
}));

const makeUser = (overrides: Partial<AdminUserSummary>): AdminUserSummary => ({
  avatar: null,
  banned: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  email: 'user@example.com',
  fullName: 'User',
  id: 'u_1',
  lastActiveAt: new Date('2026-12-01T00:00:00Z'),
  role: 'user',
  username: 'user',
  ...overrides,
});

const renderModal = (props: Partial<ComponentProps<typeof AddExcludeUsersModal>> = {}) =>
  render(
    <AddExcludeUsersModal
      excludeUserIds={[]}
      onSave={vi.fn().mockResolvedValue(true)}
      {...props}
    />,
  );

describe('AddExcludeUsersModal', () => {
  beforeEach(() => {
    uiMocks.close.mockReset();
    state.error = undefined;
    state.isLoading = false;
    state.params = undefined;
    state.users = [
      makeUser({
        email: 'ada@example.com',
        fullName: 'Ada Lovelace',
        id: 'u_ada',
        username: 'ada',
      }),
      makeUser({
        email: 'grace@example.com',
        fullName: 'Grace Hopper',
        id: 'u_grace',
        username: 'grace',
      }),
      makeUser({
        email: 'root@example.com',
        fullName: 'Root Admin',
        id: 'u_root',
        role: 'admin',
        username: 'root',
      }),
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('asks for regular users, hides admins and people already on the list, and shows the empty state when nobody is left', () => {
    state.users = state.users.filter((user) => user.role !== 'admin');
    renderModal({ excludeUserIds: ['u_ada', 'u_grace'] });

    // Candidate query: first page of regular users, no keyword yet.
    expect(state.params).toEqual({ page: 1, pageSize: 50, q: undefined, role: 'user' });

    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(screen.getByText('featureGates.exclude.addModal.empty')).toBeInTheDocument();
  });

  it('never offers an admin or an already-listed account even if the query returns one', () => {
    renderModal({ excludeUserIds: ['u_ada'] });

    expect(screen.queryByRole('option', { name: /Root Admin/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ada Lovelace/ })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Grace Hopper/ })).toBeInTheDocument();
  });

  it('debounces the search box and shows the no-match state instead of the nobody-left state', () => {
    vi.useFakeTimers();
    renderModal();

    expect(state.params?.q).toBeUndefined();

    fireEvent.change(screen.getByPlaceholderText('featureGates.exclude.searchPlaceholder'), {
      target: { value: 'nobody' },
    });

    // Not sent yet: the debounce window is still open.
    expect(state.params?.q).toBeUndefined();

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(state.params?.q).toBe('nobody');
    expect(screen.getByText('featureGates.exclude.empty')).toBeInTheDocument();
    expect(screen.queryByText('featureGates.exclude.addModal.empty')).not.toBeInTheDocument();
  });

  it('shows the load failure instead of the empty state when the candidate query fails', () => {
    state.error = new Error('boom');
    renderModal();

    expect(screen.getByText('featureGates.exclude.loadFailed')).toBeInTheDocument();
    expect(screen.queryByText('featureGates.exclude.addModal.empty')).not.toBeInTheDocument();
  });

  it('adds previously listed ids, keeps only the new selection, and clears chips when a tag closes', async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    renderModal({ excludeUserIds: ['u_old'], onSave });

    fireEvent.click(screen.getByRole('option', { name: /Grace Hopper/ }));
    expect(
      screen.getByRole('button', { name: 'featureGates.exclude.addModal.confirmCount' }),
    ).not.toBeDisabled();

    // Closing the chip deselects the row again.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('option', { name: /Grace Hopper/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(
      screen.getByRole('button', { name: 'featureGates.exclude.addModal.confirm' }),
    ).toBeDisabled();

    // Pick both offered candidates and confirm.
    fireEvent.click(screen.getByRole('option', { name: /Grace Hopper/ }));
    fireEvent.click(screen.getByRole('option', { name: /Ada Lovelace/ }));
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'featureGates.exclude.addModal.confirmCount' }),
      );
    });

    expect(onSave).toHaveBeenCalledWith(['u_old', 'u_grace', 'u_ada']);
    expect(uiMocks.close).toHaveBeenCalledTimes(1);
  });
});
