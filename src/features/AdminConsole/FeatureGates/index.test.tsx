/**
 * @vitest-environment happy-dom
 */
import type { AdminConsoleFeatureGatesConfigView, AdminUserSummary } from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminConsoleService } from '@/services/adminConsole';

import FeatureGates from './index';

const uiMocks = vi.hoisted(() => ({
  confirmModal: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  const React = await import('react');

  const Button = ({
    block: _block,
    children,
    disabled,
    icon: _icon,
    iconPosition: _iconPosition,
    loading,
    size: _size,
    type: _type,
    variant: _variant,
    ...rest
  }: any) =>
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

  const Switch = ({ checked, disabled, loading, onChange, size: _size, ...rest }: any) =>
    React.createElement('button', {
      ...rest,
      'aria-busy': loading || undefined,
      'aria-checked': Boolean(checked),
      'disabled': disabled || loading,
      'role': 'switch',
      'type': 'button',
      'onClick': (event: unknown) => onChange?.(!checked, event),
    });

  return {
    ...actual,
    Button,
    Switch,
    confirmModal: uiMocks.confirmModal,
    toast: uiMocks.toast,
  };
});

vi.mock('@/components/Avatar', () => ({
  default: () => <span data-testid={'avatar'} />,
}));

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  users: [] as AdminUserSummary[],
  view: undefined as AdminConsoleFeatureGatesConfigView | undefined,
}));

vi.mock('../hooks/useAdminFeatureGates', () => ({
  useAdminFeatureGates: () => ({
    data: state.view,
    error: undefined,
    isLoading: false,
    mutate: state.mutate,
  }),
}));

vi.mock('../hooks/useAdminUsers', () => ({
  useAdminUsers: () => ({
    data: { items: state.users, page: 1, pageSize: 50, total: state.users.length },
    error: undefined,
    isLoading: false,
  }),
}));

vi.mock('@/services/adminConsole', () => ({
  adminConsoleService: {
    updateFeatureGatesConfig: vi.fn(),
  },
}));

const UPDATED_AT = '2026-12-21T04:00:00.000Z';

const makeView = (
  gates?: Partial<AdminConsoleFeatureGatesConfigView['gates']>,
): AdminConsoleFeatureGatesConfigView => ({
  gates: {
    createAgent: { enabled: true, excludeUserIds: [] },
    marketplace: { enabled: true, excludeUserIds: [] },
    ssoAutoProvision: { enabled: true, excludeUserIds: [] },
    ...gates,
  },
  updatedAt: UPDATED_AT,
  updatedBy: 'Admin',
});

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

const ada = makeUser({
  email: 'ada@example.com',
  fullName: 'Ada Lovelace',
  id: 'u_ada',
  username: 'ada',
});
const grace = makeUser({
  email: 'grace@example.com',
  fullName: 'Grace Hopper',
  id: 'u_grace',
  username: 'grace',
});
const root = makeUser({
  email: 'root@example.com',
  fullName: 'Root Admin',
  id: 'u_root',
  role: 'admin',
  username: 'root',
});

const updateMock = () => vi.mocked(adminConsoleService.updateFeatureGatesConfig);

describe('Admin FeatureGates page', () => {
  beforeEach(() => {
    uiMocks.confirmModal.mockReset();
    uiMocks.toast.error.mockReset();
    uiMocks.toast.success.mockReset();
    state.mutate.mockReset();
    state.view = makeView();
    state.users = [ada, grace, root];
    updateMock().mockReset();
    updateMock().mockResolvedValue(makeView());
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('confirms before turning a gate off, writes nothing on cancel, and sends enabled=false on confirm', async () => {
    render(<FeatureGates />);

    fireEvent.click(screen.getAllByRole('switch')[0]);

    expect(uiMocks.confirmModal).toHaveBeenCalledTimes(1);
    const confirm = uiMocks.confirmModal.mock.calls[0][0];
    expect(confirm.title).toBe('featureGates.confirm.closeTitle');
    expect(confirm.cancelText).toBe('featureGates.confirm.cancel');
    expect(confirm.okText).toBe('featureGates.confirm.closeAction');

    // The confirmation body lists the entries that disappear and the exception count.
    const content = render(<>{confirm.content}</>);
    expect(content.getByText('featureGates.confirm.hideList')).toBeInTheDocument();
    expect(content.getByText('featureGates.gate.createAgent.entries.primary')).toBeInTheDocument();
    expect(content.getByText('featureGates.gate.createAgent.entries.sidebar')).toBeInTheDocument();
    expect(content.getByText('featureGates.confirm.excludeNote')).toBeInTheDocument();

    // Cancel: onOk never runs, so nothing is written.
    expect(updateMock()).not.toHaveBeenCalled();

    await act(async () => {
      await confirm.onOk();
    });

    expect(updateMock()).toHaveBeenCalledTimes(1);
    expect(updateMock()).toHaveBeenCalledWith({
      expectedUpdatedAt: UPDATED_AT,
      gates: {
        createAgent: { enabled: false, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: true, excludeUserIds: [] },
      },
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
    expect(state.mutate).toHaveBeenCalledWith(expect.objectContaining({ updatedAt: UPDATED_AT }), {
      revalidate: false,
    });
  });

  it('turns a closed gate on immediately without a confirmation', async () => {
    state.view = makeView({ createAgent: { enabled: false, excludeUserIds: [] } });
    updateMock().mockResolvedValue(makeView());

    render(<FeatureGates />);

    fireEvent.click(screen.getAllByRole('switch')[0]);

    await waitFor(() => expect(updateMock()).toHaveBeenCalledTimes(1));
    expect(uiMocks.confirmModal).not.toHaveBeenCalled();
    expect(updateMock()).toHaveBeenCalledWith({
      expectedUpdatedAt: UPDATED_AT,
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: true, excludeUserIds: [] },
      },
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
  });

  it('shows the conflict prompt instead of failing silently', async () => {
    state.view = makeView({ createAgent: { enabled: false, excludeUserIds: [] } });
    updateMock().mockRejectedValue(new Error(ADMIN_CONSOLE_ERROR.configConflict));

    render(<FeatureGates />);

    fireEvent.click(screen.getAllByRole('switch')[0]);

    await waitFor(() => expect(uiMocks.confirmModal).toHaveBeenCalledTimes(1));
    const conflict = uiMocks.confirmModal.mock.calls[0][0];
    expect(conflict.title).toBe('featureGates.errors.conflictTitle');
    expect(conflict.content).toBe('featureGates.errors.conflict');
    expect(conflict.okText).toBe('featureGates.errors.conflictRefresh');
    expect(uiMocks.toast.error).not.toHaveBeenCalled();
    expect(updateMock()).toHaveBeenCalledTimes(1);
  });

  it('allows clearing an existing exception list — empty selection is a valid save', async () => {
    state.view = makeView({
      createAgent: { enabled: true, excludeUserIds: ['u_ada', 'u_grace'] },
    });
    updateMock().mockResolvedValue(makeView());

    render(<FeatureGates />);

    // First row is createAgent.
    fireEvent.click(screen.getAllByRole('button', { name: 'featureGates.exclude.openAria' })[0]);

    expect(await screen.findByText('featureGates.exclude.adminNote')).toBeInTheDocument();

    // Two exceptions are pre-selected from the row's saved list.
    expect(screen.getByRole('checkbox', { name: 'Ada Lovelace' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Grace Hopper' })).toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Ada Lovelace' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Grace Hopper' }));

    // Empty selection must still be saveable: that is how a list is cleared.
    const saveButton = screen.getByRole('button', { name: 'featureGates.exclude.save' });
    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);

    await waitFor(() => expect(updateMock()).toHaveBeenCalledTimes(1));
    expect(updateMock().mock.calls[0][0].gates.createAgent).toEqual({
      enabled: true,
      excludeUserIds: [],
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
  });

  it('saves only user ids from the exception drawer and never offers admin accounts', async () => {
    const saved = makeView({
      createAgent: { enabled: true, excludeUserIds: ['u_ada', 'u_grace'] },
    });
    updateMock().mockResolvedValue(saved);

    render(<FeatureGates />);

    // First row is createAgent.
    fireEvent.click(screen.getAllByRole('button', { name: 'featureGates.exclude.openAria' })[0]);

    expect(await screen.findByText('featureGates.exclude.adminNote')).toBeInTheDocument();

    // Admin accounts are filtered out of the candidate list.
    expect(screen.queryByRole('checkbox', { name: 'Root Admin' })).not.toBeInTheDocument();
    expect(screen.queryByText('Root Admin')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Grace Hopper' })).toBeInTheDocument();

    // Empty selection is still saveable (clearing a list is a valid save).
    expect(screen.getByRole('button', { name: 'featureGates.exclude.save' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Ada Lovelace' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Grace Hopper' }));

    const saveButton = screen.getByRole('button', { name: 'featureGates.exclude.save' });
    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);

    await waitFor(() => expect(updateMock()).toHaveBeenCalledTimes(1));

    const payload = updateMock().mock.calls[0][0];
    expect(payload.expectedUpdatedAt).toBe(UPDATED_AT);
    expect(payload.gates.createAgent).toEqual({
      enabled: true,
      excludeUserIds: ['u_ada', 'u_grace'],
    });
    expect(payload.gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
    // The gate carries ids only — no name or email snapshot travels with the write.
    expect(Object.keys(payload.gates.createAgent ?? {}).sort()).toEqual([
      'enabled',
      'excludeUserIds',
    ]);
    expect(
      payload.gates.createAgent?.excludeUserIds.every((id: unknown) => typeof id === 'string'),
    ).toBe(true);

    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
    expect(state.mutate).toHaveBeenCalledWith(saved, { revalidate: false });
  });

  it('renders the SSO row open by default with a static not-applicable cell and no exception button', () => {
    render(<FeatureGates />);

    expect(screen.getByText('featureGates.gate.ssoAutoProvision.name')).toBeInTheDocument();
    expect(screen.getByText('featureGates.gate.ssoAutoProvision.desc')).toBeInTheDocument();
    expect(screen.getByText('ssoAutoProvision')).toBeInTheDocument();

    // Three switches: createAgent, marketplace, ssoAutoProvision — all open.
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(3);
    expect(switches[2]).toHaveAttribute('aria-checked', 'true');

    // Only the two entry gates have an exception button; the SSO row shows a
    // plain text cell and opens nothing.
    expect(screen.getAllByRole('button', { name: 'featureGates.exclude.openAria' })).toHaveLength(
      2,
    );
    expect(screen.getByText('featureGates.exclude.unavailable')).toBeInTheDocument();
    expect(screen.queryByText('featureGates.exclude.adminNote')).not.toBeInTheDocument();

    // Header summary counts all three gates as open.
    expect(screen.getByText(/featureGates\.summary\.open/)).toBeInTheDocument();
  });

  it('confirms turning the SSO gate off with its own copy and writes the full three-gate map', async () => {
    render(<FeatureGates />);

    fireEvent.click(screen.getAllByRole('switch')[2]);

    expect(uiMocks.confirmModal).toHaveBeenCalledTimes(1);
    const confirm = uiMocks.confirmModal.mock.calls[0][0];
    expect(confirm.title).toBe('featureGates.confirm.sso.title');
    expect(confirm.cancelText).toBe('featureGates.confirm.cancel');
    expect(confirm.okText).toBe('featureGates.confirm.closeAction');

    const content = render(<>{confirm.content}</>);
    expect(content.getByText('featureGates.confirm.sso.hideList')).toBeInTheDocument();
    expect(content.getByText('featureGates.confirm.sso.pointNoAccount')).toBeInTheDocument();
    expect(content.getByText('featureGates.confirm.sso.pointExisting')).toBeInTheDocument();
    expect(content.getByText('featureGates.confirm.sso.note')).toBeInTheDocument();
    // Entry-gate copy is not mixed into the SSO confirmation.
    expect(content.queryByText('featureGates.confirm.hideList')).not.toBeInTheDocument();
    expect(content.queryByText('featureGates.confirm.excludeNote')).not.toBeInTheDocument();

    await act(async () => {
      await confirm.onOk();
    });

    expect(updateMock()).toHaveBeenCalledTimes(1);
    expect(updateMock()).toHaveBeenCalledWith({
      expectedUpdatedAt: UPDATED_AT,
      gates: {
        createAgent: { enabled: true, excludeUserIds: [] },
        marketplace: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: false, excludeUserIds: [] },
      },
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
  });
});
