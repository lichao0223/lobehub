/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import zhProject from '../../../../locales/zh-CN/project.json';
import RepositoryList from './RepositoryList';

const scm = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock('./useScmRepositories', () => ({
  useScmRepositories: () => scm.value,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const template = (zhProject as Record<string, string>)[key] ?? key;
      if (!options) return template;
      return template.replaceAll(/\{\{(\w+)\}\}/g, (_, name) => String(options[name] ?? ''));
    },
  }),
}));

const repository = {
  defaultBranch: 'main',
  description: 'A private repository',
  fullName: 'octocat/hello-world',
  htmlUrl: 'https://github.com/octocat/hello-world',
  ownerAvatarUrl: null as string | null,
  private: true,
  pushedAt: '2026-12-01T00:00:00Z',
};

const base = {
  error: undefined,
  isValidating: false,
  login: null as string | null,
  repositories: [] as (typeof repository)[],
  retry: vi.fn(),
  source: 'pat' as 'app' | 'pat' | undefined,
  state: 'ready' as string,
  truncated: false,
};

const renderList = (value: Partial<typeof base>) => {
  scm.value = { ...base, ...value };
  const onConnect = vi.fn();
  render(<RepositoryList onConnect={onConnect} onSelect={vi.fn()} />);
  return { onConnect };
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('RepositoryList', () => {
  it('names the token account and credential beside a PAT-sourced list', () => {
    renderList({ login: 'octocat', repositories: [repository] });

    expect(screen.getByText('octocat')).toBeInTheDocument();
    expect(screen.getByText('个人访问令牌')).toBeInTheDocument();
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('搜索仓库…')).toBeInTheDocument();
  });

  it('names the App credential beside an App-sourced list', () => {
    renderList({
      repositories: [
        {
          ...repository,
          fullName: 'acme/web',
          ownerAvatarUrl: 'https://avatars.githubusercontent.com/u/1',
        },
      ],
      source: 'app',
    });

    expect(screen.getByText('acme')).toBeInTheDocument();
    expect(screen.getByText('GitHub App')).toBeInTheDocument();
    expect(screen.getByText('acme/web')).toBeInTheDocument();
    expect(screen.queryByText('个人访问令牌')).not.toBeInTheDocument();
  });

  it('offers the connection instead of blaming the server when nothing is configured', () => {
    const { onConnect } = renderList({
      source: undefined,
      state: 'unconfigured',
    });

    expect(screen.getByText('还没有连接 GitHub')).toBeInTheDocument();
    expect(
      screen.getByText('连接一次后，这里直接列出你能访问的仓库，私有仓库也能选。'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/服务器未配置/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('连接 GitHub'));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('offers a token change when the connected token sees no repositories', () => {
    const { onConnect } = renderList({
      login: 'octocat',
      state: 'empty',
    });

    expect(screen.getByText('这个令牌还看不到任何仓库')).toBeInTheDocument();
    expect(screen.getByText('更换令牌')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('更换令牌'));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });
});
