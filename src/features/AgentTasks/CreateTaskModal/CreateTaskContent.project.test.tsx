/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import CreateTaskContent from './CreateTaskContent';

const state = vi.hoisted(() => ({
  appendTfsSectionToEditor: vi.fn(async (..._args: unknown[]) => [] as string[]),
  createTask: vi.fn(async () => ({ id: 't1', identifier: 'T-1' })),
  createTfsScenarioModal: vi.fn(),
  removeTfsBlocksFromEditor: vi.fn((..._args: unknown[]) => {}),
  tfsScenario: undefined as { project?: string } | undefined,
}));

vi.mock('@lobehub/editor/react', () => ({
  useEditor: () => ({ getDocument: () => '' }),
}));
vi.mock('@lobehub/ui', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useModalContext: () => ({ close: vi.fn() }),
}));
vi.mock('@/business/client/hooks/useActiveWorkspaceId', () => ({
  useActiveWorkspaceId: () => undefined,
}));
vi.mock('@/features/EditorCanvas', () => ({ EditorCanvas: () => null }));
vi.mock('@/features/EditorCanvas/editorAttachments', () => ({
  getAttachmentFileIdsFromEditor: () => [],
  pickAndInsertAttachments: vi.fn(),
}));
vi.mock('@/features/EditorCanvas/releaseEditorSelection', () => ({
  releaseEditorSelection: vi.fn(),
}));
vi.mock('@/features/TaskLabels/TaskLabelChips', () => ({ default: () => null }));
vi.mock('@/features/TaskLabels/TaskLabelPicker', () => ({ default: () => null }));
vi.mock('@/features/Tfs/TfsScenarioModal', async (importOriginal) => ({
  // Only the modal is replaced; the label helpers the draft reuses stay real.
  resourceGroupOf: (await importOriginal<{ resourceGroupOf: unknown }>()).resourceGroupOf,
  createTfsScenarioModal: (options: unknown) => state.createTfsScenarioModal(options),
}));
// The append/remove pair is covered against a real editor in tfsTaskDraft.test.ts;
// here only what the draft passes it is under test.
vi.mock('@/features/Tfs/tfsTaskDraft', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  appendTfsSectionToEditor: (...args: unknown[]) => state.appendTfsSectionToEditor(...args),
  removeTfsBlocksFromEditor: (...args: unknown[]) => void state.removeTfsBlocksFromEditor(...args),
}));
vi.mock('@/hooks/usePermission', () => ({ usePermission: () => ({ allowed: true }) }));
vi.mock('@/store/global', () => ({
  useGlobalStore: (selector: (s: unknown) => unknown) => selector({}),
}));
vi.mock('@/store/project', () => ({
  useLoadedProjectList: () => [{ id: 'p1', name: 'Apollo' }],
  useProjectStore: (selector: (s: unknown) => unknown) =>
    selector({ useFetchProjectList: () => ({ isValidating: false }) }),
}));
vi.mock('@/store/task', () => ({
  getTaskStoreState: () => ({ taskLabels: [], taskLabelsInit: true }),
  useTaskStore: (selector: (s: unknown) => unknown) =>
    selector({ createTask: state.createTask, taskLabels: [], taskLabelsInit: true }),
}));
vi.mock('@/store/task/selectors', () => ({
  taskLabelSelectors: { isLabelsInit: () => true, labels: () => [] },
}));
vi.mock('@/store/user', () => ({
  useUserStore: (selector: (s: unknown) => unknown) =>
    selector({ preference: { tfsScenario: state.tfsScenario } }),
}));
vi.mock('@/store/user/selectors', () => ({
  labPreferSelectors: { enableProjects: () => true },
  userGeneralSettingsSelectors: { interfaceDensity: () => 'loose' },
  userProfileSelectors: { userId: () => 'u1' },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../features/AssigneeAgentSelector', () => ({ default: () => null }));
vi.mock('../features/AssigneeAvatar', () => ({ default: () => null }));
vi.mock('../features/AssigneeMemberSelector', () => ({ default: () => null }));
vi.mock('../features/AssigneeUserAvatar', () => ({ default: () => null }));
vi.mock('../features/TaskExecutionControls', () => ({ default: () => null }));
vi.mock('../features/TaskPriorityTag', () => ({ default: () => null }));
vi.mock('../features/TaskVisibilityChipLabel', () => ({ default: () => null }));
vi.mock('../features/TaskVisibilityTag', () => ({ default: () => null }));
vi.mock('../features/UnassignedAssigneeIcon', () => ({ UnassignedAssigneeIcon: () => null }));
vi.mock('../features/TaskProjectPickerChip', () => ({
  default: ({
    onChange,
    value,
  }: {
    onChange: (id: string | null) => void;
    value: string | null;
  }) => (
    <div>
      <span data-testid="chip">{value ?? 'empty'}</span>
      <button onClick={() => onChange('p1')}>pick</button>
      <button onClick={() => onChange(null)}>clear</button>
    </div>
  ),
}));
vi.mock('../shared/memberAssigneeMode', () => ({
  resolveMemberAssignee: () => undefined,
}));
vi.mock('../shared/useAgentDisplayMeta', () => ({ useAgentDisplayMeta: () => undefined }));
vi.mock('../shared/useAgentVisibility', () => ({ useAgentVisibility: () => undefined }));
vi.mock('../shared/useDefaultMemberAssignee', () => ({
  useDefaultMemberAssignee: () => ({ isDefaultMemberPending: false }),
}));
vi.mock('../shared/useEscapeDiscardGuard', () => ({ useEscapeDiscardGuard: vi.fn() }));
vi.mock('../shared/useUserDisplayMeta', () => ({ useUserDisplayMeta: () => undefined }));

const submit = async () => {
  fireEvent.change(screen.getByPlaceholderText('createTask.titlePlaceholder'), {
    target: { value: 'Ship it' },
  });
  state.createTask.mockClear();
  fireEvent.click(screen.getByText('createTask.submit'));
  await waitFor(() => expect(state.createTask).toHaveBeenCalledTimes(1));
  return (state.createTask.mock.calls as unknown as [[{ projectId?: string }]])[0][0];
};

describe('CreateTaskContent project', () => {
  it('creates without a project when none is picked', async () => {
    render(<CreateTaskContent />);
    expect(screen.getByTestId('chip')).toHaveTextContent('empty');
    expect((await submit()).projectId).toBeUndefined();
  });

  it('creates in the picked project', async () => {
    render(<CreateTaskContent />);
    fireEvent.click(screen.getByText('pick'));
    expect(screen.getByTestId('chip')).toHaveTextContent('p1');
    expect((await submit()).projectId).toBe('p1');
  });

  it('prefills the page project', async () => {
    render(<CreateTaskContent projectId="p1" />);
    expect(screen.getByTestId('chip')).toHaveTextContent('p1');
    expect((await submit()).projectId).toBe('p1');
  });

  it('lets the prefill be cleared', async () => {
    render(<CreateTaskContent projectId="p1" />);
    fireEvent.click(screen.getByText('clear'));
    expect((await submit()).projectId).toBeUndefined();
  });
});

describe('CreateTaskContent TFS entry', () => {
  it('opens the shared TFS picker with the remembered project', () => {
    state.tfsScenario = { project: 'RSMP' };
    state.createTfsScenarioModal.mockClear();
    render(<CreateTaskContent />);

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));

    expect(state.createTfsScenarioModal).toHaveBeenCalledTimes(1);
    expect(state.createTfsScenarioModal.mock.calls[0][0]).toEqual(
      expect.objectContaining({ initial: { project: 'RSMP' } }),
    );
  });

  it('opens the picker from the keyboard too', () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    render(<CreateTaskContent />);

    fireEvent.keyDown(screen.getByRole('button', { name: 'tfsScenario.menu' }), { key: 'Enter' });

    expect(state.createTfsScenarioModal).toHaveBeenCalledTimes(1);
    expect(state.createTfsScenarioModal.mock.calls[0][0]).toEqual(
      expect.objectContaining({ initial: undefined }),
    );
  });

  it('fills the task title from the first pick and keeps the chip on the toolbar', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.appendTfsSectionToEditor.mockResolvedValue(['q-1', 'h-1']);
    render(<CreateTaskContent />);
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));

    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    const pick = {
      attachments: [{ content: '', fileId: 'file-1', name: '需求说明.pdf' }],
      openUrl: 'https://tfs.example.com/RSMP/_workitems/edit/1632756',
      project: 'RSMP',
      resource: { id: 1632756, title: '登录优化', workItemType: '用户情景' },
    };
    await act(async () => onPicked({ id: 'tfs-story-1', type: 'text' }, [], pick));

    // The work item id leads the title, so the task points back at the item.
    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue(
      '#1632756 登录优化',
    );
    expect(state.appendTfsSectionToEditor).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ project: 'RSMP' }),
      // The block's own heading comes from the same locale namespace as the picker.
      { acceptance: 'tfsScenario.draft.acceptance' },
    );

    const picked = screen.getByRole('status');
    expect(picked).toHaveTextContent('TFS #1632756');
    expect(picked).toHaveAttribute('aria-label', expect.stringContaining('RSMP #1632756 登录优化'));
    expect(picked).toHaveAttribute('aria-label', expect.stringContaining('需求说明.pdf'));
    expect(screen.getByRole('link', { name: 'TFS #1632756' })).toHaveAttribute(
      'href',
      'https://tfs.example.com/RSMP/_workitems/edit/1632756',
    );
  });

  it('appends a second pick without renaming the task', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.appendTfsSectionToEditor.mockResolvedValueOnce(['q-1']).mockResolvedValueOnce(['q-2']);
    render(<CreateTaskContent />);
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));

    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    const pick = (id: number, title: string) => ({
      attachments: [],
      openUrl: `https://tfs.example.com/RSMP/_workitems/edit/${id}`,
      project: 'RSMP',
      resource: { id, title, workItemType: 'Bug' },
    });

    await act(async () => onPicked({ id: 'a', type: 'text' }, [], pick(1, '首个 Bug')));
    await act(async () => onPicked({ id: 'b', type: 'text' }, [], pick(2, '第二个 Bug')));

    expect(state.appendTfsSectionToEditor).toHaveBeenCalledTimes(2);
    // A second work item is appended, never allowed to rename the task.
    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue('#1 首个 Bug');
    expect(screen.getByText('TFS × 2')).toBeInTheDocument();
    // Aggregated picks still link somewhere sensible: the first work item.
    expect(screen.getByRole('link', { name: 'TFS × 2' })).toHaveAttribute(
      'href',
      'https://tfs.example.com/RSMP/_workitems/edit/1',
    );
  });

  it('takes only the TFS blocks back out when the chip is removed', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.removeTfsBlocksFromEditor.mockClear();
    state.appendTfsSectionToEditor
      .mockResolvedValueOnce(['q-1', 'h-1'])
      .mockResolvedValueOnce(['q-2']);
    render(<CreateTaskContent />);
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));

    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    const pick = { attachments: [], project: 'RSMP', resource: { id: 7, workItemType: 'Bug' } };
    await act(async () => onPicked({ id: 'a', type: 'text' }, [], pick));
    await act(async () => onPicked({ id: 'b', type: 'text' }, [], pick));

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.draft.remove' }));

    // Both picks' nodes go, and the chip (with its count) disappears with them.
    expect(state.removeTfsBlocksFromEditor).toHaveBeenCalledWith(expect.anything(), [
      'q-1',
      'h-1',
      'q-2',
    ]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('hands the user their own title back when the picks are removed', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.appendTfsSectionToEditor.mockResolvedValue(['q-1']);
    render(<CreateTaskContent />);

    fireEvent.change(screen.getByPlaceholderText('createTask.titlePlaceholder'), {
      target: { value: '手写标题：日志查询改造' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));
    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    await act(async () =>
      onPicked({ id: 'a', type: 'text' }, [], {
        attachments: [],
        project: 'RSMP',
        resource: { id: 7, title: 'TFS 标题', workItemType: 'Bug' },
      }),
    );
    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue('#7 TFS 标题');

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.draft.remove' }));

    // The task is unlinked again, so the hand-typed title comes back.
    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue(
      '手写标题：日志查询改造',
    );
  });

  it('clears the title when the picks are removed and nothing was typed before them', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.appendTfsSectionToEditor.mockResolvedValue(['q-1']);
    render(<CreateTaskContent />);

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));
    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    await act(async () =>
      onPicked({ id: 'a', type: 'text' }, [], {
        attachments: [],
        project: 'RSMP',
        resource: { id: 7, title: '仅 TFS 的标题', workItemType: 'Bug' },
      }),
    );
    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue(
      '#7 仅 TFS 的标题',
    );

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.draft.remove' }));

    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue('');
  });

  it('lets the next pick name the task again after a removal', async () => {
    state.tfsScenario = undefined;
    state.createTfsScenarioModal.mockClear();
    state.appendTfsSectionToEditor.mockClear();
    state.appendTfsSectionToEditor.mockResolvedValue(['q-1']);
    render(<CreateTaskContent />);

    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.menu' }));
    const { onPicked } = state.createTfsScenarioModal.mock.calls[0][0] as {
      onPicked: (selection: unknown, files: unknown[], pick: unknown) => void;
    };
    const pick = (title: string) => ({
      attachments: [],
      project: 'RSMP',
      resource: { id: 7, title, workItemType: 'Bug' },
    });
    await act(async () => onPicked({ id: 'a', type: 'text' }, [], pick('第一次的标题')));
    fireEvent.click(screen.getByRole('button', { name: 'tfsScenario.draft.remove' }));

    await act(async () => onPicked({ id: 'b', type: 'text' }, [], pick('第二次的标题')));

    expect(screen.getByPlaceholderText('createTask.titlePlaceholder')).toHaveValue(
      '#7 第二次的标题',
    );
  });
});
