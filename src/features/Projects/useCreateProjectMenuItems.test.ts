import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useCreateProjectMenuItems } from './useCreateProjectMenuItems';

const mocks = vi.hoisted(() => ({
  openCreateProjectFromGithubModal: vi.fn(),
  openCreateProjectModal: vi.fn(),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./CreateFromGithub', () => ({
  openCreateProjectFromGithubModal: mocks.openCreateProjectFromGithubModal,
}));
vi.mock('./CreateProjectModal', () => ({
  openCreateProjectModal: mocks.openCreateProjectModal,
}));

describe('useCreateProjectMenuItems', () => {
  beforeEach(() => {
    mocks.openCreateProjectFromGithubModal.mockClear();
    mocks.openCreateProjectModal.mockClear();
  });

  it('offers blank, GitHub and TFS project creation in that order', () => {
    const { result } = renderHook(() => useCreateProjectMenuItems());

    expect(result.current.map((item) => item.key)).toEqual(['blank', 'github', 'tfs']);
    expect(result.current.map((item) => item.label)).toEqual([
      'create.blank',
      'create.fromGithub',
      'create.fromTfs',
    ]);
  });

  it('opens the matching create dialog for each option', () => {
    const { result } = renderHook(() => useCreateProjectMenuItems());
    const click = (key: string) =>
      result.current.find((item) => item.key === key)!.onClick!(new MouseEvent('click'));

    click('blank');
    click('github');
    click('tfs');

    expect(mocks.openCreateProjectModal).toHaveBeenCalledTimes(1);
    expect(mocks.openCreateProjectFromGithubModal).toHaveBeenNthCalledWith(1);
    expect(mocks.openCreateProjectFromGithubModal).toHaveBeenNthCalledWith(2, 'tfs');
  });
});
