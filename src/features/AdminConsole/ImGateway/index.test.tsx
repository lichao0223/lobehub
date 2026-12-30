/**
 * @vitest-environment happy-dom
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { adminConsoleService } from '@/services/adminConsole';

import ImGateway from './index';

const uiMocks = vi.hoisted(() => ({
  confirmModal: vi.fn(),
  copyToClipboard: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<Record<string, any>>();
  const React = await import('react');

  const Button = ({
    block: _block,
    children,
    danger: _danger,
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

  return {
    ...actual,
    Button,
    confirmModal: uiMocks.confirmModal,
    copyToClipboard: uiMocks.copyToClipboard,
    toast: uiMocks.toast,
  };
});

vi.mock('@/services/adminConsole', () => ({
  adminConsoleService: {
    generateImGatewayToken: vi.fn(),
    getImGatewayStatus: vi.fn(),
  },
}));

const getStatusMock = () => vi.mocked(adminConsoleService.getImGatewayStatus);
const generateMock = () => vi.mocked(adminConsoleService.generateImGatewayToken);

beforeEach(() => {
  uiMocks.confirmModal.mockReset();
  uiMocks.copyToClipboard.mockReset().mockResolvedValue(undefined);
  uiMocks.toast.error.mockReset();
  uiMocks.toast.success.mockReset();
  getStatusMock().mockReset();
  generateMock().mockReset();
});

describe('Admin IM gateway page', () => {
  it('shows the unconfigured state, generates a token once, and copies it', async () => {
    getStatusMock().mockResolvedValue({ configured: false, maskedToken: null });
    generateMock().mockResolvedValue({
      maskedToken: '••••••••abcd',
      token: 'full-secret-token-abcd',
    });

    render(<ImGateway />);

    expect(await screen.findByText('imGateway.status.unconfigured')).toBeInTheDocument();
    expect(screen.getByText('imGateway.empty')).toBeInTheDocument();
    expect(screen.getByText('imGateway.usage')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'imGateway.action.generate' }));

    await waitFor(() => expect(generateMock()).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('full-secret-token-abcd')).toBeInTheDocument();
    expect(screen.getByText('imGateway.oneTime.title')).toBeInTheDocument();
    expect(screen.getByText('imGateway.status.configured')).toBeInTheDocument();
    expect(screen.getByText('••••••••abcd')).toBeInTheDocument();
    expect(uiMocks.toast.success).toHaveBeenCalledWith('imGateway.generated');

    fireEvent.click(screen.getByRole('button', { name: 'imGateway.action.copy' }));

    await waitFor(() =>
      expect(uiMocks.copyToClipboard).toHaveBeenCalledWith('full-secret-token-abcd'),
    );
    await waitFor(() =>
      expect(uiMocks.toast.success).toHaveBeenCalledWith('imGateway.action.copied'),
    );
  });

  it('shows only the masked token when configured and resets after confirmation', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    generateMock().mockResolvedValue({
      maskedToken: '••••••••1234',
      token: 'new-secret-token-1234',
    });

    render(<ImGateway />);

    expect(await screen.findByText('••••••••wxyz')).toBeInTheDocument();
    expect(screen.getByText('imGateway.status.configured')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'imGateway.action.generate' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'imGateway.action.reset' }));

    expect(uiMocks.confirmModal).toHaveBeenCalledTimes(1);
    const confirm = uiMocks.confirmModal.mock.calls[0][0];
    expect(confirm.title).toBe('imGateway.reset.title');
    expect(confirm.content).toBe('imGateway.reset.content');
    expect(confirm.okText).toBe('imGateway.reset.ok');
    expect(confirm.okButtonProps).toEqual({ danger: true });
    expect(generateMock()).not.toHaveBeenCalled();

    await act(async () => {
      await confirm.onOk();
    });

    expect(generateMock()).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('new-secret-token-1234')).toBeInTheDocument();
    expect(screen.getByText('••••••••1234')).toBeInTheDocument();
    expect(screen.queryByText('••••••••wxyz')).not.toBeInTheDocument();
  });

  it('reports a load failure and reloads on retry', async () => {
    getStatusMock().mockRejectedValueOnce(new Error('NETWORK'));
    getStatusMock().mockResolvedValueOnce({ configured: false, maskedToken: null });

    render(<ImGateway />);

    expect(await screen.findByText('imGateway.error.loadFailed')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'imGateway.action.retry' }));

    expect(await screen.findByText('imGateway.empty')).toBeInTheDocument();
    expect(getStatusMock()).toHaveBeenCalledTimes(2);
  });

  it('reports a generate failure without showing a token', async () => {
    getStatusMock().mockResolvedValue({ configured: false, maskedToken: null });
    generateMock().mockRejectedValue(new Error('FAILED'));

    render(<ImGateway />);
    fireEvent.click(await screen.findByRole('button', { name: 'imGateway.action.generate' }));

    await waitFor(() =>
      expect(uiMocks.toast.error).toHaveBeenCalledWith('imGateway.error.generateFailed'),
    );
    expect(screen.queryByText('imGateway.oneTime.title')).not.toBeInTheDocument();
  });
});
