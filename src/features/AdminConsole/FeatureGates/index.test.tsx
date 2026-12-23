/**
 * @vitest-environment happy-dom
 */
import type {
  AdminConsoleFeatureGatesConfigView,
  AdminUserSummary,
  AdminWorkspaceMemberCandidate,
} from '@lobechat/types';
import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminConsoleService } from '@/services/adminConsole';

import FeatureGates from './index';

const uiMocks = vi.hoisted(() => ({
  closeModal: vi.fn(),
  confirmModal: vi.fn(),
  createModal: vi.fn(),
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
    createModal: uiMocks.createModal,
    toast: uiMocks.toast,
    useModalContext: () => ({ close: uiMocks.closeModal }),
  };
});

vi.mock('@/components/Avatar', () => ({
  default: () => <span data-testid={'avatar'} />,
}));

vi.mock('@/components/UserAvatar', () => ({
  default: () => <span data-testid={'user-avatar'} />,
}));

const state = vi.hoisted(() => ({
  byIds: {} as Record<string, AdminWorkspaceMemberCandidate>,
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
  useAdminUsersByIds: (ids: string[]) => ({
    data: ids.map((id) => state.byIds[id]).filter(Boolean),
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
    subscriptionAccounts: { enabled: true, excludeUserIds: [] },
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

const makeCandidate = (
  overrides: Partial<AdminWorkspaceMemberCandidate>,
): AdminWorkspaceMemberCandidate => ({
  avatar: null,
  email: 'user@example.com',
  fullName: 'User',
  userId: 'u_1',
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
const heidi = makeUser({
  email: 'heidi@example.com',
  fullName: 'Heidi Lamarr',
  id: 'u_heidi',
  username: 'heidi',
});
const root = makeUser({
  email: 'root@example.com',
  fullName: 'Root Admin',
  id: 'u_root',
  role: 'admin',
  username: 'root',
});

const adaPerson = makeCandidate({
  email: 'ada@example.com',
  fullName: 'Ada Lovelace',
  userId: 'u_ada',
  username: 'ada',
});
const gracePerson = makeCandidate({
  email: 'grace@example.com',
  fullName: 'Grace Hopper',
  userId: 'u_grace',
  username: 'grace',
});
const heidiPerson = makeCandidate({
  email: 'heidi@example.com',
  fullName: 'Heidi Lamarr',
  userId: 'u_heidi',
  username: 'heidi',
});
const rootPerson = makeCandidate({
  email: 'root@example.com',
  fullName: 'Root Admin',
  userId: 'u_root',
  username: 'root',
});

const updateMock = () => vi.mocked(adminConsoleService.updateFeatureGatesConfig);

const openFirstExceptionDrawer = () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'featureGates.exclude.openAria' })[0]);
};

/** Pull the modal content out of the last `createModal` call and render it. */
const renderLastModal = () => {
  const config = uiMocks.createModal.mock.calls.at(-1)![0] as {
    content: ReactElement;
    footer: unknown;
    maskClosable?: boolean;
    styles?: { content?: Record<string, unknown> };
    title: string;
    width: string;
  };
  const view = render(<>{config.content}</>);
  return { config, view };
};

describe('Admin FeatureGates page', () => {
  beforeEach(() => {
    uiMocks.closeModal.mockReset();
    uiMocks.confirmModal.mockReset();
    uiMocks.createModal.mockReset();
    uiMocks.toast.error.mockReset();
    uiMocks.toast.success.mockReset();
    state.mutate.mockReset();
    state.view = makeView();
    state.users = [ada, grace, heidi, root];
    state.byIds = Object.fromEntries(
      [adaPerson, gracePerson, heidiPerson, rootPerson].map((person) => [person.userId, person]),
    );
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
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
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
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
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

  it('opens on the current exception list — no candidate checkboxes and no save button', async () => {
    state.view = makeView({
      createAgent: { enabled: true, excludeUserIds: ['u_ada', 'u_grace'] },
    });

    render(<FeatureGates />);
    openFirstExceptionDrawer();

    // The drawer lists the saved exceptions with their identity, not a picker.
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('Grace Hopper')).toBeInTheDocument();
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
    expect(screen.getByText('grace@example.com')).toBeInTheDocument();

    // The hint and the add action head the list; there are no checkboxes and no
    // bottom "save exceptions" button from the old picker.
    expect(screen.getByText('featureGates.exclude.hint')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'featureGates.exclude.add' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'featureGates.exclude.save' }),
    ).not.toBeInTheDocument();

    // Both listed people have a remove action.
    expect(screen.getAllByRole('button', { name: 'featureGates.exclude.removeUser' })).toHaveLength(
      2,
    );

    // No admin account leaked into the exception list.
    expect(screen.queryByText('Root Admin')).not.toBeInTheDocument();
  });

  it('removes a listed user after confirmation and keeps the drawer open', async () => {
    state.view = makeView({
      createAgent: { enabled: true, excludeUserIds: ['u_ada', 'u_grace'] },
    });
    updateMock().mockResolvedValue(
      makeView({ createAgent: { enabled: true, excludeUserIds: ['u_grace'] } }),
    );

    render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();

    // The first row is Ada (the list keeps the saved order).
    fireEvent.click(screen.getAllByRole('button', { name: 'featureGates.exclude.removeUser' })[0]);

    expect(uiMocks.confirmModal).toHaveBeenCalledTimes(1);
    const confirm = uiMocks.confirmModal.mock.calls[0][0];
    expect(confirm.title).toBe('featureGates.exclude.removeTitle');
    expect(confirm.content).toBe('featureGates.exclude.removeContent');
    expect(confirm.okText).toBe('featureGates.exclude.remove');
    expect(confirm.cancelText).toBe('cancel');
    expect(confirm.okButtonProps).toEqual({ danger: true });

    await act(async () => {
      await confirm.onOk();
    });

    expect(updateMock()).toHaveBeenCalledTimes(1);
    const payload = updateMock().mock.calls[0][0];
    expect(payload.expectedUpdatedAt).toBe(UPDATED_AT);
    expect(payload.gates.createAgent).toEqual({ enabled: true, excludeUserIds: ['u_grace'] });
    expect(payload.gates.marketplace).toEqual({ enabled: true, excludeUserIds: [] });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');

    // The drawer stays open and shows the add action so the refreshed list can
    // be seen right away.
    expect(screen.getByRole('button', { name: 'featureGates.exclude.add' })).toBeInTheDocument();
    expect(screen.getByText('featureGates.exclude.hint')).toBeInTheDocument();
  });

  it('removing the last exception writes an empty list and the drawer shows the empty state', async () => {
    state.view = makeView({ createAgent: { enabled: true, excludeUserIds: ['u_ada'] } });
    updateMock().mockResolvedValue(makeView());

    const { unmount } = render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'featureGates.exclude.removeUser' }));
    const confirm = uiMocks.confirmModal.mock.calls[0][0];

    await act(async () => {
      await confirm.onOk();
    });

    expect(updateMock()).toHaveBeenCalledTimes(1);
    expect(updateMock().mock.calls[0][0].gates.createAgent).toEqual({
      enabled: true,
      excludeUserIds: [],
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');

    // The refreshed gate comes back empty (in the app the SWR cache update
    // re-renders in place); the drawer opened again shows the empty-list state.
    unmount();
    state.view = makeView();
    render(<FeatureGates />);
    openFirstExceptionDrawer();
    expect(await screen.findByText('featureGates.exclude.emptyList')).toBeInTheDocument();
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument();
  });

  it('keeps a stored id whose account is gone, labelled by the id, and still removable', async () => {
    state.view = makeView({
      createAgent: { enabled: true, excludeUserIds: ['u_ada', 'u_deleted'] },
    });
    updateMock().mockResolvedValue(
      makeView({ createAgent: { enabled: true, excludeUserIds: ['u_ada'] } }),
    );

    render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('u_deleted')).toBeInTheDocument();
    const removeButtons = screen.getAllByRole('button', {
      name: 'featureGates.exclude.removeUser',
    });
    expect(removeButtons).toHaveLength(2);

    // Remove the second row (the deleted account).
    fireEvent.click(removeButtons[1]);
    const confirm = uiMocks.confirmModal.mock.calls[0][0];
    await act(async () => {
      await confirm.onOk();
    });

    expect(updateMock()).toHaveBeenCalledTimes(1);
    expect(updateMock().mock.calls[0][0].gates.createAgent).toEqual({
      enabled: true,
      excludeUserIds: ['u_ada'],
    });
  });

  it('shows the empty-list state when the gate has no exceptions', async () => {
    render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('featureGates.exclude.emptyList')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'featureGates.exclude.removeUser' })).toBeNull();
  });

  it('shows the no-match state when the drawer search filters everyone out', async () => {
    state.view = makeView({ createAgent: { enabled: true, excludeUserIds: ['u_ada'] } });

    render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('featureGates.exclude.searchList'), {
      target: { value: 'nobody-matches' },
    });

    expect(await screen.findByText('featureGates.exclude.noMatch')).toBeInTheDocument();
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument();
    // The header row survives the search so the box can still be cleared.
    expect(screen.getByRole('button', { name: 'featureGates.exclude.add' })).toBeInTheDocument();
  });

  it('adds exceptions through the picker modal: admins and listed users are not offered, and only ids are saved', async () => {
    state.view = makeView({ createAgent: { enabled: true, excludeUserIds: ['u_ada'] } });

    render(<FeatureGates />);
    openFirstExceptionDrawer();

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'featureGates.exclude.add' }));

    expect(uiMocks.createModal).toHaveBeenCalledTimes(1);
    const { config } = renderLastModal();

    // Dialog chrome mirrors the workspace add-member modal.
    expect(config.title).toBe('featureGates.exclude.addModal.title');
    expect(config.width).toBe('min(90vw, 520px)');
    expect(config.footer).toBeNull();
    expect(config.styles?.content).toEqual({ overflow: 'hidden', padding: 0 });
    expect(config.maskClosable).toBe(true);

    // Candidates: no admin account, no one already on the exception list.
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(0);
    expect(screen.queryByRole('option', { name: /Root Admin/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ada Lovelace/ })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Grace Hopper/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Heidi Lamarr/ })).toBeInTheDocument();

    // Confirm is disabled until something is picked.
    const confirmButton = screen.getByRole('button', {
      name: 'featureGates.exclude.addModal.confirm',
    });
    expect(confirmButton).toBeDisabled();

    // Keyboard toggles a row; a click toggles another; selected rows show a check.
    const graceOption = screen.getByRole('option', { name: /Grace Hopper/ });
    fireEvent.keyDown(graceOption, { key: 'Enter' });
    expect(graceOption).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('option', { name: /Heidi Lamarr/ }));
    expect(screen.getByRole('option', { name: /Heidi Lamarr/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Selected chips show both picked people.
    expect(screen.getByLabelText('featureGates.exclude.selectedCount')).toBeInTheDocument();
    expect(screen.getAllByText('Grace Hopper').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Heidi Lamarr').length).toBeGreaterThan(0);

    // Space on a selected row toggles it off again.
    fireEvent.keyDown(screen.getByRole('option', { name: /Heidi Lamarr/ }), { key: ' ' });
    expect(screen.getByRole('option', { name: /Heidi Lamarr/ })).toHaveAttribute(
      'aria-selected',
      'false',
    );

    // Pick Heidi again and confirm.
    fireEvent.click(screen.getByRole('option', { name: /Heidi Lamarr/ }));
    fireEvent.click(
      screen.getByRole('button', { name: 'featureGates.exclude.addModal.confirmCount' }),
    );

    await waitFor(() => expect(updateMock()).toHaveBeenCalledTimes(1));
    const payload = updateMock().mock.calls[0][0];
    expect(payload.expectedUpdatedAt).toBe(UPDATED_AT);
    expect(payload.gates.createAgent).toEqual({
      enabled: true,
      excludeUserIds: ['u_ada', 'u_grace', 'u_heidi'],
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

    // Success closes the modal; the drawer underneath stays open.
    await waitFor(() => expect(uiMocks.closeModal).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'featureGates.exclude.add' })).toBeInTheDocument();
  });

  it('keeps the picker modal open with its selection when the save fails', async () => {
    state.view = makeView({ createAgent: { enabled: true, excludeUserIds: ['u_ada'] } });
    updateMock().mockRejectedValue(new Error('SAVE_FAILED'));

    render(<FeatureGates />);
    openFirstExceptionDrawer();
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'featureGates.exclude.add' }));
    renderLastModal();

    fireEvent.click(screen.getByRole('option', { name: /Grace Hopper/ }));
    fireEvent.click(
      screen.getByRole('button', { name: 'featureGates.exclude.addModal.confirmCount' }),
    );

    await waitFor(() => expect(updateMock()).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(uiMocks.toast.error).toHaveBeenCalledWith('SAVE_FAILED'));

    // Failure (already reported as a toast/conflict dialog upstream) keeps the
    // modal open and the selection intact for a retry.
    expect(uiMocks.closeModal).not.toHaveBeenCalled();
    expect(screen.getByRole('option', { name: /Grace Hopper/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('renders the SSO row open by default with a static not-applicable cell and no exception button', () => {
    render(<FeatureGates />);

    expect(screen.getByText('featureGates.gate.ssoAutoProvision.name')).toBeInTheDocument();
    expect(screen.getByText('featureGates.gate.ssoAutoProvision.desc')).toBeInTheDocument();
    expect(screen.getByText('ssoAutoProvision')).toBeInTheDocument();

    // Four switches: createAgent, marketplace, subscriptionAccounts,
    // ssoAutoProvision — all open.
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(4);
    expect(switches[2]).toHaveAttribute('aria-checked', 'true');
    expect(switches[3]).toHaveAttribute('aria-checked', 'true');

    // Only the three entry gates have an exception button; the SSO row shows a
    // plain text cell and opens nothing.
    expect(screen.getAllByRole('button', { name: 'featureGates.exclude.openAria' })).toHaveLength(
      3,
    );
    expect(screen.getByText('featureGates.exclude.unavailable')).toBeInTheDocument();
    expect(screen.queryByText('featureGates.exclude.hint')).not.toBeInTheDocument();

    // Header summary counts all three gates as open.
    expect(screen.getByText(/featureGates\.summary\.open/)).toBeInTheDocument();
  });

  it('confirms turning the SSO gate off with its own copy and writes the full four-gate map', async () => {
    render(<FeatureGates />);

    fireEvent.click(screen.getAllByRole('switch')[3]);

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
        subscriptionAccounts: { enabled: true, excludeUserIds: [] },
        ssoAutoProvision: { enabled: false, excludeUserIds: [] },
      },
    });
    expect(uiMocks.toast.success).toHaveBeenCalledWith('featureGates.savedAt');
  });
});
