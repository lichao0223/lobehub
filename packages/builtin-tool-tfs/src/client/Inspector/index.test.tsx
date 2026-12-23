/**
 * @vitest-environment happy-dom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TfsInspectors } from './index';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key.split('.').at(-1) || key,
  }),
}));

vi.mock('@/styles', () => ({
  inspectorTextStyles: { root: 'inspector-root' },
  shinyTextStyles: { shinyText: 'shiny-text' },
}));

const renderInspector = (apiName: string, props: Record<string, unknown> = {}) => {
  const Inspector = TfsInspectors[apiName];
  return render(<Inspector apiName={apiName} args={{}} identifier="lobe-tfs" {...props} />);
};

afterEach(cleanup);

describe('TfsInspectors', () => {
  it('registers one inspector per TFS api', () => {
    expect(Object.keys(TfsInspectors).sort()).toEqual([
      'createPullRequest',
      'createWorkItem',
      'getWorkItem',
      'listIterations',
      'listMyOpenItems',
      'listProjects',
      'listWorkItemTypes',
      'queryWorkItems',
    ]);
  });

  it('renders the iteration names a listIterations call found', () => {
    const iterations = [
      {
        finishDate: '2027-01-01T00:00:00Z',
        hasChildren: false,
        name: '迭代25-2026',
        path: 'RSMP\\迭代25-2026',
        startDate: '2026-12-21T00:00:00Z',
      },
      {
        finishDate: '2027-01-15T00:00:00Z',
        hasChildren: false,
        name: '迭代26-2026',
        path: 'RSMP\\迭代26-2026',
        startDate: '2027-01-04T00:00:00Z',
      },
    ];
    const { container } = renderInspector('listIterations', {
      args: { project: 'RSMP' },
      pluginState: { iterations },
      result: { content: null, state: { iterations } },
    });

    expect(screen.getByText('listIterations')).toBeTruthy();
    expect(screen.getByText('RSMP')).toBeTruthy();
    expect(container.textContent).toContain('迭代25-2026');
    expect(container.textContent).toContain('迭代26-2026');
  });

  // A real project has 100+ iterations; the row names the newest few and counts the rest.
  it('names the newest iterations first and folds the rest into a +N chip', () => {
    const iterations = [
      '迭代24-2026',
      '迭代25-2026',
      '迭代26-2026',
      '迭代27-2026',
      '迭代28-2026',
    ].map((name, index) => ({
      finishDate: '2027-01-15T00:00:00Z',
      hasChildren: false,
      name,
      path: `RSMP\\${name}`,
      startDate: `2026-${String(index + 1).padStart(2, '0')}-01T00:00:00Z`,
    }));
    const { container } = renderInspector('listIterations', {
      args: { project: 'RSMP' },
      pluginState: { iterations },
    });

    expect(container.textContent).toContain('迭代28-2026');
    expect(container.textContent).toContain('迭代26-2026');
    expect(container.textContent).not.toContain('迭代24-2026');
    expect(container.textContent).toContain('+2');
  });

  // Equal start dates keep the order TFS returned them in, so the row stays stable.
  it('keeps the returned order when start dates are equal', () => {
    const iterations = ['迭代25-2026', '迭代26-2026', '迭代27-2026', '迭代28-2026'].map((name) => ({
      hasChildren: false,
      name,
      path: `RSMP\\${name}`,
      startDate: '2026-12-21T00:00:00Z',
    }));
    const { container } = renderInspector('listIterations', {
      args: { project: 'RSMP' },
      pluginState: { iterations },
    });

    expect(container.textContent).toContain('迭代25-2026');
    expect(container.textContent).toContain('迭代27-2026');
    expect(container.textContent).not.toContain('迭代28-2026');
    expect(container.textContent).toContain('+1');
  });

  it('shows the localized api name and the project being read', () => {
    renderInspector('listWorkItemTypes', { args: { project: 'Contoso' } });

    expect(screen.getByText('listWorkItemTypes')).toBeTruthy();
    expect(screen.getByText('Contoso')).toBeTruthy();
  });

  it('summarises the ids a detail read asked for', () => {
    renderInspector('getWorkItem', { args: { ids: [12, 34] } });

    expect(screen.getByText('12, 34')).toBeTruthy();
  });

  // The user must be able to see what is about to be written before it is written.
  it('shows "will create: type / title" and the parent of a creation', () => {
    const { container } = renderInspector('createWorkItem', {
      args: { parentId: 1475545, title: 'OS245 加锁问题', type: '任务' },
    });

    expect(container.textContent).toContain('creating: 任务 / OS245 加锁问题');
    expect(container.textContent).toContain('parent: #1475545');
  });

  it('shows the branch pair a pull request creation would link', () => {
    const { container } = renderInspector('createPullRequest', {
      args: { sourceBranch: 'fix/tfs-create-pr', targetBranch: 'master' },
    });

    expect(container.textContent).toContain('creating: fix/tfs-create-pr → master');
  });

  it('shows the stable error code of a failed read instead of a row count', () => {
    renderInspector('listMyOpenItems', {
      args: {},
      result: { content: null, error: { code: 'TFS_NOT_CONNECTED' }, state: undefined },
    });

    expect(screen.getByText('TFS_NOT_CONNECTED')).toBeTruthy();
  });

  it('shows the gap code when a creation was refused', () => {
    renderInspector('createWorkItem', {
      args: { title: 't', type: '任务' },
      result: {
        content: null,
        error: { code: 'REQUIRED_FIELDS_MISSING' },
        state: { missingFields: [{ field: 'System.AreaPath', hint: 'h', label: '区域路径' }] },
      },
    });

    expect(screen.getByText('REQUIRED_FIELDS_MISSING')).toBeTruthy();
  });

  it('marks the title as streaming while the arguments are incomplete', () => {
    const { container } = renderInspector('listProjects', { isArgumentsStreaming: true });

    expect(container.querySelector('.shiny-text')).toBeTruthy();
  });
});
