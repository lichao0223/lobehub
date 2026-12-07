import { describe, expect, it } from 'vitest';

import type { TaskGroupItem, TaskListItem } from '@/store/task/slices/list/initialState';

import { collapseBoardSubTasks } from './kanbanBoardModel';

const task = (id: string, parentTaskId?: string): TaskListItem =>
  ({
    automationMode: null,
    createdByUserId: 'creator-1',
    id,
    identifier: `T-${id}`,
    parentTaskId,
    priority: 0,
    status: 'backlog',
    visibility: 'public',
  }) as TaskListItem;

const group = (key: string, tasks: TaskListItem[], total = tasks.length): TaskGroupItem =>
  ({
    hasMore: false,
    key,
    limit: 50,
    offset: 0,
    tasks,
    total,
  }) as TaskGroupItem;

describe('collapseBoardSubTasks', () => {
  it('drops a sub-task listed in its own parent column and keeps the count in step', () => {
    const parent = task('T-239');
    const child = task('T-240', parent.id);
    const [next] = collapseBoardSubTasks([group('backlog', [parent, child])]);

    expect(next.tasks.map(({ id }) => id)).toEqual([parent.id]);
    expect(next.total).toBe(1);
  });

  it('drops a sub-task whose parent sits in another column', () => {
    // Regression: judged one column at a time, the parent looks absent from the
    // child's column and the child stays on the board.
    const parent = task('T-239');
    const child = task('T-240', parent.id);
    const [, running] = collapseBoardSubTasks([
      group('backlog', [parent]),
      group('running', [child]),
    ]);

    expect(running.tasks).toEqual([]);
    expect(running.total).toBe(0);
  });

  it('keeps a sub-task whose parent is not on the board', () => {
    const orphan = task('T-240', 'missing');
    const [next] = collapseBoardSubTasks([group('backlog', [orphan])]);

    expect(next.tasks).toEqual([orphan]);
    expect(next.total).toBe(1);
  });

  it('returns the same group objects when nothing is collapsed', () => {
    const groups = [group('backlog', [task('T-239')]), group('running', [])];

    const next = collapseBoardSubTasks(groups);

    expect(next[0]).toBe(groups[0]);
    expect(next[1]).toBe(groups[1]);
  });

  it('never lets a group total go negative', () => {
    const parent = task('T-239');
    const malformed = group('running', [task('T-240', parent.id), task('T-241', parent.id)], 1);

    const [, running] = collapseBoardSubTasks([group('backlog', [parent]), malformed]);

    expect(running.tasks).toEqual([]);
    expect(running.total).toBe(0);
  });
});
