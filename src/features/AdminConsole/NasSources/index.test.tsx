/**
 * @vitest-environment happy-dom
 */
import type { NasSourceItemView } from '@lobechat/types';
import { ModalContext } from '@lobehub/ui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeleteSourceForm } from './DeleteSourceModal';
import Page from './index';
import { SourceForm } from './SourceFormModal';

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  create: vi.fn(),
  getDeleteImpact: vi.fn(),
  list: vi.fn(),
  listDirectories: vi.fn(),
  mutate: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
  update: vi.fn(),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  return {
    ...actual,
    Alert: ({ description, title, type }: any) => (
      <div data-testid={`alert-${type}`} role={'alert'}>
        <div>{title}</div>
        <div>{description}</div>
      </div>
    ),
    Empty: ({ action, description, title }: any) => (
      <div data-testid={'empty'}>
        <div>{title}</div>
        <div>{description}</div>
        {action}
      </div>
    ),
    Input: ({ label, onChange, placeholder, value }: any) => (
      <label>
        {label}
        <input placeholder={placeholder} value={value} onChange={(event) => onChange?.(event)} />
      </label>
    ),
    Segmented: ({ label, onChange, options, value }: any) => (
      <div aria-label={typeof label === 'string' ? label : undefined}>
        {options.map((option: any) => (
          <button
            aria-pressed={option.value === value}
            key={option.value}
            type={'button'}
            onClick={() => onChange?.(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    ),
    Tag: ({ children, color }: any) => <span data-color={color}>{children}</span>,
    toast: mocks.toast,
  };
});

const state = vi.hoisted(() => ({
  data: [] as NasSourceItemView[],
  error: undefined as unknown,
  isLoading: false,
}));

vi.mock('../hooks/useAdminNasSources', () => ({
  ADMIN_CONSOLE_NAS_SOURCES_KEY: 'admin-console-nas-sources',
  useAdminNasSources: () => ({
    data: state.data,
    error: state.error,
    isLoading: state.isLoading,
    mutate: mocks.mutate,
  }),
}));

vi.mock('./service', () => ({
  nasSourcesService: {
    create: mocks.create,
    getDeleteImpact: mocks.getDeleteImpact,
    list: mocks.list,
    listDirectories: mocks.listDirectories,
    remove: mocks.remove,
    test: mocks.test,
    update: mocks.update,
  },
}));

const makeSource = (overrides: Partial<NasSourceItemView> = {}): NasSourceItemView => ({
  basePath: 'knowledge',
  credentialConfigured: true,
  createdAt: '2026-12-14T04:56:00.000Z',
  host: '192.168.1.10',
  id: 'src_1',
  name: '公司文件柜',
  port: 445,
  protocol: 'auto',
  share: 'office',
  status: 'ok',
  updatedAt: '2026-12-14T04:56:00.000Z',
  username: 'svc_lobehub',
  ...overrides,
});

const renderInModal = (node: ReactNode) =>
  render(
    <ModalContext value={{ close: mocks.close, setCanDismissByClickOutside: vi.fn() }}>
      {node}
    </ModalContext>,
  );

const fillCreateForm = () => {
  fireEvent.change(screen.getByPlaceholderText('nasSources.form.namePlaceholder'), {
    target: { value: '设计部素材' },
  });
  fireEvent.change(screen.getByPlaceholderText('192.168.1.10'), {
    target: { value: '192.168.1.20' },
  });
  fireEvent.change(screen.getByPlaceholderText('office'), { target: { value: 'design' } });
  fireEvent.change(screen.getByPlaceholderText('svc_lobehub'), { target: { value: 'svc' } });
  fireEvent.change(screen.getByPlaceholderText('nasSources.form.passwordPlaceholder'), {
    target: { value: 'secret' },
  });
};

describe('NasSources page', () => {
  beforeEach(() => {
    state.data = [];
    state.error = undefined;
    state.isLoading = false;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows the empty state with the add action when no source exists', () => {
    render(<Page />);

    expect(screen.getByText('nasSources.empty.title')).toBeInTheDocument();
    expect(screen.getByText('nasSources.empty.desc')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /nasSources\.list\.add/ }).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByText('nasSources.list.title')).not.toBeInTheDocument();
  });

  it('renders a row per source with its status tag, and an error alert for a failed source', () => {
    state.data = [
      makeSource({
        added: 12,
        lastSyncAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
        removed: 1,
        updated: 3,
      }),
      makeSource({
        host: '192.168.1.20',
        id: 'src_2',
        lastCheckedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        lastError: 'session setup failed: NT_STATUS_LOGON_FAILURE',
        name: '设计部素材',
        share: 'design',
        status: 'error',
      }),
      makeSource({ id: 'src_3', name: '影像归档', status: 'untested' }),
    ];

    render(<Page />);

    expect(screen.getByText('nasSources.list.title')).toBeInTheDocument();
    expect(screen.getByText('公司文件柜')).toBeInTheDocument();
    expect(screen.getByText('设计部素材')).toBeInTheDocument();
    expect(screen.getByText('192.168.1.20:445')).toBeInTheDocument();
    expect(screen.getAllByText('/knowledge').length).toBeGreaterThan(0);
    // The synced row reads its counters; the two never-synced rows say so.
    expect(screen.getByText('nasSources.row.syncStats')).toBeInTheDocument();
    expect(screen.getAllByText('nasSources.row.neverSynced')).toHaveLength(2);

    expect(screen.getByText('nasSources.status.ok')).toBeInTheDocument();
    expect(screen.getAllByText('nasSources.status.error').length).toBeGreaterThan(0);
    expect(screen.getByText('nasSources.status.untested')).toBeInTheDocument();
    expect(screen.getByText('nasSources.row.syncPaused')).toBeInTheDocument();

    const errorAlert = screen.getByTestId('alert-error');
    expect(errorAlert).toHaveTextContent('nasSources.error.sourceTitle');
    expect(errorAlert).toHaveTextContent('nasSources.error.sourceDesc');
    expect(screen.getByText('nasSources.hint.title')).toBeInTheDocument();
  });
});

describe('SourceForm', () => {
  beforeEach(() => {
    mocks.test.mockReset();
    mocks.create.mockReset();
    mocks.update.mockReset();
    mocks.toast.error.mockReset();
    mocks.toast.success.mockReset();
    mocks.close.mockReset();
  });

  it('blocks saving an incomplete draft and names the missing field', async () => {
    renderInModal(<SourceForm />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'nasSources.form.save' }));
    });

    expect(mocks.toast.error).toHaveBeenCalledWith('nasSources.error.name');
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('shows the success note with duration and base directory listing, then saves', async () => {
    mocks.test.mockResolvedValue({
      basePathExists: true,
      directories: [
        { isDir: true, name: '制度文件', path: 'knowledge/制度文件' },
        { isDir: true, name: '报销流程', path: 'knowledge/报销流程' },
        { isDir: true, name: '产品资料', path: 'knowledge/产品资料' },
      ],
      durationMs: 1120,
      message: 'SMB 连接成功。',
      ok: true,
    });
    mocks.create.mockResolvedValue(makeSource());
    const onSaved = vi.fn();

    renderInModal(<SourceForm onSaved={onSaved} />);
    fillCreateForm();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'nasSources.form.test' }));
    });

    expect(mocks.test).toHaveBeenCalledWith({
      draft: expect.objectContaining({
        basePath: '',
        host: '192.168.1.20',
        password: 'secret',
        port: 445,
        share: 'design',
        username: 'svc',
      }),
    });

    const success = await screen.findByTestId('alert-success');
    expect(success).toHaveTextContent('nasSources.test.successTitle');
    expect(success).toHaveTextContent('nasSources.test.readable');
    expect(success).toHaveTextContent('制度文件');
    expect(success).toHaveTextContent('产品资料');
    expect(screen.getByRole('button', { name: 'nasSources.form.retest' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'nasSources.form.save' }));
    });

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    // The successful probe is replayed on the saved source so the list shows `ok`.
    await waitFor(() => expect(mocks.test).toHaveBeenLastCalledWith({ id: 'src_1' }));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it('keeps the save button clickable when the test fails and shows the raw smbclient error', async () => {
    mocks.test.mockResolvedValue({
      basePathExists: false,
      durationMs: 2310,
      message: 'SMB 登录失败，请检查用户名和密码。',
      ok: false,
      rawError: 'session setup failed: NT_STATUS_LOGON_FAILURE',
    });
    mocks.create.mockResolvedValue(makeSource());

    renderInModal(<SourceForm />);
    fillCreateForm();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'nasSources.form.test' }));
    });

    const failure = await screen.findByTestId('alert-error');
    expect(failure).toHaveTextContent('nasSources.test.failedTitle');
    expect(failure).toHaveTextContent('NT_STATUS_LOGON_FAILURE');
    expect(failure).toHaveTextContent('SMB 登录失败，请检查用户名和密码。');

    const save = screen.getByRole('button', { name: 'nasSources.form.save' });
    expect(save).not.toBeDisabled();
    expect(screen.getByText('nasSources.form.failedHint')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(save);
    });
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(mocks.test).not.toHaveBeenCalledWith({ id: 'src_1' });
  });

  it('edits a stored source by id when the password is left blank, and never echoes it', async () => {
    mocks.test.mockResolvedValue({ basePathExists: false, durationMs: 12, ok: true });
    const source = makeSource();

    renderInModal(<SourceForm source={source} />);

    expect(screen.getByPlaceholderText('nasSources.form.passwordEditPlaceholder')).toHaveValue('');
    expect(screen.getByDisplayValue('192.168.1.10')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'nasSources.form.test' }));
    });

    expect(mocks.test).toHaveBeenCalledWith({ id: 'src_1' });
  });
});

describe('DeleteSourceForm', () => {
  beforeEach(() => {
    mocks.getDeleteImpact.mockReset();
    mocks.remove.mockReset();
    mocks.close.mockReset();
  });

  it('loads the delete impact first and lists the bound knowledge bases with the warning', async () => {
    mocks.getDeleteImpact.mockResolvedValue({
      bindings: [
        {
          fileCount: 128,
          knowledgeBaseId: 'kb_1',
          knowledgeBaseName: '御风平台',
          path: '报销流程',
        },
        {
          fileCount: 36,
          knowledgeBaseId: 'kb_2',
          knowledgeBaseName: '客服知识库',
          path: '常见问题',
        },
      ],
      host: '192.168.1.10',
      share: 'office',
      sourceName: '公司文件柜',
    });
    mocks.remove.mockResolvedValue(undefined);
    const onDeleted = vi.fn();

    renderInModal(<DeleteSourceForm source={makeSource()} onDeleted={onDeleted} />);

    expect(mocks.getDeleteImpact).toHaveBeenCalledWith('src_1');
    expect(screen.getByText('nasSources.delete.loading')).toBeInTheDocument();

    expect(await screen.findByText('nasSources.delete.intro')).toBeInTheDocument();
    expect(screen.getByText('御风平台')).toBeInTheDocument();
    expect(screen.getByText('/knowledge/报销流程')).toBeInTheDocument();
    expect(screen.getByText('客服知识库')).toBeInTheDocument();
    expect(screen.getByText('/knowledge/常见问题')).toBeInTheDocument();
    expect(screen.getByText('nasSources.delete.warningTitle')).toBeInTheDocument();
    expect(screen.getByText('nasSources.delete.warningDesc')).toBeInTheDocument();

    const removeButton = screen.getByRole('button', { name: 'delete' });
    expect(removeButton).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(removeButton);
    });

    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('src_1'));
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it('says so when no knowledge base is bound', async () => {
    mocks.getDeleteImpact.mockResolvedValue({
      bindings: [],
      host: '192.168.1.10',
      share: 'office',
      sourceName: '公司文件柜',
    });

    renderInModal(<DeleteSourceForm source={makeSource()} />);

    expect(await screen.findByText('nasSources.delete.introEmpty')).toBeInTheDocument();
    expect(screen.getByText('nasSources.delete.warningTitle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'delete' })).not.toBeDisabled();
  });

  it('disables delete and shows the failure when the impact cannot be loaded', async () => {
    mocks.getDeleteImpact.mockRejectedValue(new Error('boom'));

    renderInModal(<DeleteSourceForm source={makeSource()} />);

    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(screen.getByText('nasSources.delete.impactFailedTitle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'delete' })).toBeDisabled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
