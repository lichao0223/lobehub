/**
 * @vitest-environment happy-dom
 */
import type { AdminConsoleImGatewayCallbackStatus } from '@lobechat/types';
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
    getImGatewayCallbackStatus: vi.fn(),
    getImGatewayStatus: vi.fn(),
    saveImGatewayCallback: vi.fn(),
  },
}));

const getStatusMock = () => vi.mocked(adminConsoleService.getImGatewayStatus);
const generateMock = () => vi.mocked(adminConsoleService.generateImGatewayToken);
const getCallbackMock = () => vi.mocked(adminConsoleService.getImGatewayCallbackStatus);
const saveCallbackMock = () => vi.mocked(adminConsoleService.saveImGatewayCallback);

const callbackUnconfigured: AdminConsoleImGatewayCallbackStatus = {
  configured: false,
  keyId: null,
  lastDelivery: null,
  maskedSecret: null,
  url: null,
};

const delivered: AdminConsoleImGatewayCallbackStatus['lastDelivery'] = {
  attempts: 1,
  duplicate: false,
  durationMs: 312,
  errorCode: null,
  httpStatus: 200,
  lastAttemptAt: new Date(2026, 11, 31, 16, 20, 8).toISOString(),
  nextAttemptAt: null,
  state: 'delivered',
};

const callbackConfigured: AdminConsoleImGatewayCallbackStatus = {
  configured: true,
  keyId: 'demo-k1',
  lastDelivery: delivered,
  maskedSecret: '••••••••••••••••n7Qk',
  url: 'http://192.168.63.55:7777/api/im/v2/hub/callback',
};

const saveButton = () => screen.getByRole('button', { name: 'imGateway.callback.action.save' });
const callbackUrlInput = () => screen.getByPlaceholderText('imGateway.callback.url.placeholder');
const keyIdInput = () => screen.getByPlaceholderText('imGateway.callback.keyId.placeholder');

beforeEach(() => {
  uiMocks.confirmModal.mockReset();
  uiMocks.copyToClipboard.mockReset().mockResolvedValue(undefined);
  uiMocks.toast.error.mockReset();
  uiMocks.toast.success.mockReset();
  getStatusMock().mockReset();
  generateMock().mockReset();
  getCallbackMock().mockReset().mockResolvedValue(callbackUnconfigured);
  saveCallbackMock().mockReset();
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

describe('Admin IM gateway callback card', () => {
  it('appends the callback card below the service token card with the fixed headers', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue(callbackConfigured);

    const { container } = render(<ImGateway />);

    expect(await screen.findByText('imGateway.callback.title')).toBeInTheDocument();
    expect(
      screen
        .getAllByText(/^imGateway\.(card\.title|callback\.title)$/)
        .map((node) => node.textContent),
    ).toEqual(['imGateway.card.title', 'imGateway.callback.title']);

    expect(screen.getByText('imGateway.callback.status.enabled')).toBeInTheDocument();
    expect(callbackUrlInput()).toHaveValue(callbackConfigured.url);
    expect(keyIdInput()).toHaveValue('demo-k1');
    expect(screen.getByText(callbackConfigured.maskedSecret!)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'imGateway.callback.secret.change' }),
    ).toBeInTheDocument();

    const [headers] = [...container.querySelectorAll('dl')] as [HTMLDListElement];
    expect([...headers.querySelectorAll('dt')].map((node) => node.textContent)).toEqual([
      'Content-Type',
      'VERSION',
      'X-Hub-Key-Id',
      'X-Hub-Timestamp',
      'X-Hub-Signature',
    ]);
    expect([...headers.querySelectorAll('dd')].map((node) => node.textContent)).toEqual([
      'application/json; charset=utf-8',
      '1.0.0',
      'demo-k1',
      'imGateway.callback.headers.timestamp',
      'imGateway.callback.headers.signature',
    ]);
    expect(headers.querySelectorAll('input, textarea, select')).toHaveLength(0);

    expect(screen.getByText(/imGateway\.callback\.delivery\.ok/)).toHaveTextContent(
      'HTTP 200 · duplicate=false · 312ms · 12-31 16:20:08',
    );
    expect(saveButton()).toBeDisabled();

    // The disclosure is collapsed until it is opened.
    expect(screen.queryByText('imGateway.callback.format.eventId')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('imGateway.callback.format.title'));
    expect(screen.getByText('imGateway.callback.format.eventId')).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.format.assistantMessageId')).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.format.note')).toBeInTheDocument();
  });

  it('shows the empty callback form with placeholders and no delivery record', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });

    render(<ImGateway />);

    expect(await screen.findByText('imGateway.callback.status.unconfigured')).toBeInTheDocument();
    expect(callbackUrlInput()).toHaveValue('');
    expect(keyIdInput()).toHaveValue('');
    expect(
      screen.getByPlaceholderText('imGateway.callback.secret.placeholder'),
    ).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.headers.keyIdEmpty')).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.delivery.none')).toBeInTheDocument();
    expect(screen.queryByText('imGateway.callback.secret.change')).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('validates the three fields on the client and never posts an invalid save', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue(callbackConfigured);

    render(<ImGateway />);

    fireEvent.change(await waitFor(() => callbackUrlInput()), {
      target: { value: '192.168.63.55:7777/api/im/v2/hub/callback' },
    });
    fireEvent.change(keyIdInput(), { target: { value: 'demo key 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'imGateway.callback.secret.change' }));
    fireEvent.change(screen.getByPlaceholderText('imGateway.callback.secret.placeholder'), {
      target: { value: 'demo-secret-2026' },
    });

    expect(screen.getByText('imGateway.callback.error.url')).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.error.keyId')).toBeInTheDocument();
    expect(screen.getByText('imGateway.callback.error.secretBytes')).toBeInTheDocument();
    expect(callbackUrlInput()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('imGateway.callback.headers.keyIdEmpty')).toBeInTheDocument();

    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());

    expect(saveCallbackMock()).not.toHaveBeenCalled();
  });

  it('renders a retrying delivery with its retry number and next attempt', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue({
      ...callbackConfigured,
      lastDelivery: {
        attempts: 2,
        duplicate: null,
        durationMs: 400,
        errorCode: 'task_pending',
        httpStatus: 503,
        lastAttemptAt: new Date(2026, 11, 31, 16, 20, 8).toISOString(),
        nextAttemptAt: new Date(2026, 11, 31, 16, 25, 12).toISOString(),
        state: 'pending',
      },
    });

    render(<ImGateway />);

    const retry = await screen.findByText(/imGateway\.callback\.delivery\.retryNext/);
    expect(retry.parentElement).toHaveTextContent(
      'imGateway.callback.delivery.failed · HTTP 503 task_pending',
    );
    expect(screen.queryByText('imGateway.callback.delivery.stoppedNotice')).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('renders a stopped delivery with the notice', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue({
      ...callbackConfigured,
      lastDelivery: {
        attempts: 9,
        duplicate: null,
        durationMs: 400,
        errorCode: 'invalid_signature',
        httpStatus: 401,
        lastAttemptAt: new Date(2026, 11, 31, 16, 18, 2).toISOString(),
        nextAttemptAt: null,
        state: 'exhausted',
      },
    });

    render(<ImGateway />);

    expect(
      await screen.findByText('imGateway.callback.delivery.stoppedNotice'),
    ).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(/imGateway\.callback\.delivery\.autoStopped/)).toHaveTextContent(
      'imGateway.callback.delivery.failed · HTTP 401 invalid_signature · imGateway.callback.delivery.autoStopped · 12-31 16:18:02',
    );
  });

  it('saves a changed URL with the trimmed value and resets the form from the response', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue(callbackConfigured);
    const next = { ...callbackConfigured, url: 'https://im.example.com/hub/callback' };
    saveCallbackMock().mockResolvedValue(next);

    render(<ImGateway />);

    fireEvent.change(await waitFor(() => callbackUrlInput()), {
      target: { value: '  https://im.example.com/hub/callback  ' },
    });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(saveCallbackMock()).toHaveBeenCalledWith({
        keyId: 'demo-k1',
        secret: undefined,
        url: 'https://im.example.com/hub/callback',
      }),
    );
    expect(uiMocks.toast.success).toHaveBeenCalledWith('imGateway.callback.saved');
    await waitFor(() => expect(callbackUrlInput()).toHaveValue(next.url));
    expect(saveButton()).toBeDisabled();
  });

  it('sends the new secret once the admin chooses to change it', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue(callbackConfigured);
    saveCallbackMock().mockResolvedValue(callbackConfigured);
    const secret = Buffer.alloc(32, 7).toString('base64url');

    render(<ImGateway />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'imGateway.callback.secret.change' }),
    );
    fireEvent.change(screen.getByPlaceholderText('imGateway.callback.secret.placeholder'), {
      target: { value: secret },
    });
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(saveCallbackMock()).toHaveBeenCalledWith({
        keyId: 'demo-k1',
        secret,
        url: callbackConfigured.url,
      }),
    );
  });

  it('reports a save failure without resetting the draft', async () => {
    getStatusMock().mockResolvedValue({ configured: true, maskedToken: '••••••••wxyz' });
    getCallbackMock().mockResolvedValue(callbackConfigured);
    saveCallbackMock().mockRejectedValue(new Error('FAILED'));

    render(<ImGateway />);

    fireEvent.change(await waitFor(() => callbackUrlInput()), {
      target: { value: 'https://im.example.com/hub/callback' },
    });
    fireEvent.click(saveButton());

    await waitFor(() =>
      expect(uiMocks.toast.error).toHaveBeenCalledWith('imGateway.callback.error.saveFailed'),
    );
    expect(callbackUrlInput()).toHaveValue('https://im.example.com/hub/callback');
  });
});
