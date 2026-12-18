/** @vitest-environment happy-dom */
import { toast } from '@lobehub/ui';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { skillHubService } from '@/services/skillHub';

import {
  getSkillHubErrorMessage,
  isSkillHubConflict,
  useSkillHubInstall,
} from './useSkillHubInstall';

const mocks = vi.hoisted(() => ({
  refreshAgentSkills: vi.fn(async () => {}),
  translate: (key: string) => key,
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.translate }) }));
vi.mock('@lobehub/ui', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/services/skillHub', () => ({ skillHubService: { installSkill: vi.fn() } }));
vi.mock('@/store/tool', () => ({
  useToolStore: (selector: (state: { refreshAgentSkills: unknown }) => unknown) =>
    selector({ refreshAgentSkills: mocks.refreshAgentSkills }),
}));

describe('useSkillHubInstall', () => {
  beforeEach(() => {
    vi.mocked(skillHubService.installSkill).mockReset();
    vi.mocked(toast.error).mockReset();
    vi.mocked(toast.success).mockReset();
    mocks.refreshAgentSkills.mockClear();
  });

  it('installs the requested version, refreshes the skill list and toasts success', async () => {
    vi.mocked(skillHubService.installSkill).mockResolvedValue({
      identifier: 'skillhub.tfs-rsmp-ops',
      name: 'TFS RSMP Operations',
      status: 'created',
    });

    const { result } = renderHook(() => useSkillHubInstall('tfs-rsmp-ops'));

    await act(async () => {
      await result.current.install({ version: '1.0.0' });
    });

    expect(skillHubService.installSkill).toHaveBeenCalledWith({
      overwrite: undefined,
      slug: 'tfs-rsmp-ops',
      version: '1.0.0',
    });
    expect(mocks.refreshAgentSkills).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('skillStore.skillHub.installSuccess');
    expect(result.current.installing).toBe(false);
  });

  it('reports an overwrite as an update', async () => {
    vi.mocked(skillHubService.installSkill).mockResolvedValue({
      identifier: 'skillhub.tfs-rsmp-ops',
      name: 'TFS RSMP Operations',
      status: 'updated',
    });

    const { result } = renderHook(() => useSkillHubInstall('tfs-rsmp-ops'));

    await act(async () => {
      await result.current.install({ overwrite: true, version: '1.0.1' });
    });

    expect(toast.success).toHaveBeenCalledWith('skillStore.skillHub.installUpdated');
  });

  it('shows the server reason when an install fails and keeps the list untouched', async () => {
    vi.mocked(skillHubService.installSkill).mockRejectedValue(
      new Error('SkillHub did not answer within 10s'),
    );

    const { result } = renderHook(() => useSkillHubInstall('tfs-rsmp-ops'));

    await act(async () => {
      await result.current.install();
    });

    expect(toast.error).toHaveBeenCalledWith('SkillHub did not answer within 10s');
    expect(toast.success).not.toHaveBeenCalled();
    expect(mocks.refreshAgentSkills).not.toHaveBeenCalled();
    expect(result.current.installing).toBe(false);
  });

  it('resyncs the skill list on a conflict so the panel flips to installed', async () => {
    vi.mocked(skillHubService.installSkill).mockRejectedValue({
      data: { code: 'CONFLICT' },
      message: 'Skill "TFS" is already installed from SkillHub',
    });

    const { result } = renderHook(() => useSkillHubInstall('tfs-rsmp-ops'));

    await act(async () => {
      await result.current.install();
    });

    expect(mocks.refreshAgentSkills).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('skillStore.skillHub.alreadyInstalled');
  });

  it('tracks the installing state while the request is in flight', async () => {
    let resolveInstall!: (value: { identifier: string; name: string; status: 'created' }) => void;
    vi.mocked(skillHubService.installSkill).mockImplementation(
      () => new Promise((resolve) => (resolveInstall = resolve)),
    );

    const { result } = renderHook(() => useSkillHubInstall('tfs-rsmp-ops'));

    act(() => {
      void result.current.install();
    });
    expect(result.current.installing).toBe(true);

    await act(async () => {
      resolveInstall({ identifier: 'skillhub.tfs-rsmp-ops', name: 'TFS', status: 'created' });
    });
    await waitFor(() => expect(result.current.installing).toBe(false));
  });

  it('recognizes conflict errors and readable messages', () => {
    expect(isSkillHubConflict({ data: { code: 'CONFLICT' } })).toBe(true);
    expect(isSkillHubConflict(new Error('boom'))).toBe(false);
    expect(getSkillHubErrorMessage(new Error(' outage '))).toBe(' outage ');
    expect(getSkillHubErrorMessage({ message: '   ' })).toBeUndefined();
    expect(getSkillHubErrorMessage(undefined)).toBeUndefined();
  });
});
