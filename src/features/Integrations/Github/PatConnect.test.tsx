/**
 * @vitest-environment happy-dom
 *
 * The token form's contract: an empty field cannot be submitted, a rejection
 * keeps the dialog open with the value still in it, and a success closes it.
 */
import type * as LobeUI from '@lobehub/ui';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import GithubPatConnect from './PatConnect';

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  connect: vi.fn(),
  refreshGithub: vi.fn(),
  refreshGithubPat: vi.fn(),
  setCanDismissByClickOutside: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof LobeUI>();
  return {
    ...actual,
    useModalContext: () => ({
      close: mocks.close,
      setCanDismissByClickOutside: mocks.setCanDismissByClickOutside,
    }),
  };
});

vi.mock('@/services/githubPat', () => ({
  githubPatService: { connect: mocks.connect, disconnect: vi.fn(), status: vi.fn() },
}));

vi.mock('@/store/integration', () => ({
  integrationActions: {
    refreshGithub: mocks.refreshGithub,
    refreshGithubPat: mocks.refreshGithubPat,
  },
}));

const tokenField = () => screen.getByLabelText('github.pat.modal.tokenLabel');
const connectButton = () => screen.getByRole('button', { name: 'github.pat.connect' });

beforeEach(() => {
  mocks.connect.mockReset();
  mocks.close.mockReset();
  mocks.refreshGithub.mockReset();
  mocks.refreshGithubPat.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('GithubPatConnect', () => {
  it('renders the field, the required scopes and a way to generate a token', () => {
    render(<GithubPatConnect />);

    expect(tokenField()).toBeTruthy();
    expect(screen.getByText('github.pat.modal.scopesTitle')).toBeTruthy();
    expect(screen.getByText('github.pat.modal.scopes')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'github.pat.modal.generate' })).toHaveAttribute(
      'href',
      'https://github.com/settings/tokens',
    );
  });

  it('keeps Connect disabled until something is typed', () => {
    render(<GithubPatConnect />);
    expect(connectButton()).toBeDisabled();

    fireEvent.change(tokenField(), { target: { value: 'fake-pat-1' } });
    expect(connectButton()).not.toBeDisabled();

    // Whitespace is not a token.
    fireEvent.change(tokenField(), { target: { value: '   ' } });
    expect(connectButton()).toBeDisabled();
  });

  it('closes and refreshes after GitHub accepts the token', async () => {
    mocks.connect.mockResolvedValue({ connected: true, login: 'octocat', updatedAt: null });
    render(<GithubPatConnect />);

    fireEvent.change(tokenField(), { target: { value: 'fake-pat-goodtoken0123456789abcdefghij' } });
    fireEvent.click(connectButton());

    await waitFor(() => expect(mocks.close).toHaveBeenCalled());
    expect(mocks.connect).toHaveBeenCalledWith('fake-pat-goodtoken0123456789abcdefghij');
    expect(mocks.refreshGithubPat).toHaveBeenCalled();
    expect(mocks.refreshGithub).toHaveBeenCalled();
  });

  it('stays open with the value intact and a readable reason when GitHub rejects it', async () => {
    mocks.connect.mockRejectedValue(new Error('GITHUB_PAT_INVALID'));
    render(<GithubPatConnect />);

    fireEvent.change(tokenField(), { target: { value: 'fake-pat-expiredtoken0123456789abcd' } });
    fireEvent.click(connectButton());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('github.pat.error.invalid'),
    );
    // The dialog is still there and the value is still in it: the usual cause is
    // a truncated paste, and retyping it is the one thing this form must not ask.
    expect(mocks.close).not.toHaveBeenCalled();
    expect(tokenField()).toHaveValue('fake-pat-expiredtoken0123456789abcd');
    // And the button is usable again.
    await waitFor(() => expect(connectButton()).not.toBeDisabled());
  });

  it('falls back to a generic reason for a failure it does not recognize', async () => {
    mocks.connect.mockRejectedValue(new Error('boom'));
    render(<GithubPatConnect />);

    fireEvent.change(tokenField(), { target: { value: 'fake-pat-weirdtoken0123456789abcdef' } });
    fireEvent.click(connectButton());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('github.pat.error.generic'),
    );
  });

  it('says whose token is being replaced when updating', () => {
    render(<GithubPatConnect login={'octocat'} />);
    expect(screen.getByText('github.pat.modal.updateHint')).toBeTruthy();
  });
});
