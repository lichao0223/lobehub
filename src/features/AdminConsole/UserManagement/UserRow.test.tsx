/**
 * @vitest-environment happy-dom
 */
import type { AdminUserSummary } from '@lobechat/types';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import UserRow from './UserRow';

vi.mock('@/components/Avatar', () => ({
  default: () => <span data-testid={'avatar'} />,
}));

vi.mock('@/styles/density', () => ({
  useDensityTokens: () => ({ listRowHeight: 56 }),
}));

const user = (overrides: Partial<AdminUserSummary> = {}): AdminUserSummary => ({
  avatar: null,
  banned: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  email: 'ada@example.com',
  fullName: 'Ada Lovelace',
  id: 'user_1',
  lastActiveAt: new Date('2026-11-30T10:00:00Z'),
  role: 'user',
  username: 'ada',
  ...overrides,
});

const renderRow = (props: Partial<ComponentProps<typeof UserRow>> = {}) => {
  const onSelect = vi.fn();
  const onToggleSelect = vi.fn();
  render(
    <UserRow
      selectable
      selected={false}
      user={user()}
      onSelect={onSelect}
      onToggleSelect={onToggleSelect}
      {...props}
    />,
  );
  return { onSelect, onToggleSelect };
};

describe('UserRow bulk selection', () => {
  it('disables the checkbox of an admin row and explains why', () => {
    const { onSelect, onToggleSelect } = renderRow({
      disabledHint: 'admin',
      selectable: false,
      user: user({ role: 'admin' }),
    });

    const checkbox = screen.getByRole('checkbox');
    // Base UI renders a span, so `disabled` is reported through aria.
    expect(checkbox).toHaveAttribute('aria-disabled', 'true');
    expect(checkbox.parentElement).toHaveAttribute('title', 'admin');

    fireEvent.click(checkbox);
    expect(onToggleSelect).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('toggles selection without opening the detail drawer', () => {
    const { onSelect, onToggleSelect } = renderRow();

    fireEvent.click(screen.getByRole('checkbox'));

    expect(onToggleSelect).toHaveBeenCalledWith('user_1');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('still opens the detail drawer from the row itself', () => {
    const { onSelect } = renderRow();

    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }));

    expect(onSelect).toHaveBeenCalledWith('user_1');
  });
});
