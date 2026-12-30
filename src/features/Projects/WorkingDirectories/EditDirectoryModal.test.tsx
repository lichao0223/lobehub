/**
 * @vitest-environment happy-dom
 *
 * The modal's contract: an online machine opens the folder browser at the
 * current path, typing is the fallback, picking relocates and closes, and a
 * refused relocation keeps the dialog open with the reason.
 */
import type { DeviceListItem } from '@lobechat/types';
import type * as LobeUI from '@lobehub/ui';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDirectory } from '@/store/projectWorkingDirectory';

import { EditDirectoryContent } from './EditDirectoryModal';

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  devices: [] as DeviceListItem[],
  relocate: vi.fn(),
  statPath: vi.fn(),
}));

vi.mock('@lobehub/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof LobeUI>();
  return {
    ...actual,
    Select: ({
      'aria-label': ariaLabel,
      disabled,
      options = [],
      placeholder,
      value,
      onChange,
    }: {
      'aria-label'?: string;
      'disabled'?: boolean;
      'onChange'?: (value: string) => void;
      'options'?: { label?: unknown; value: string }[];
      'placeholder'?: string;
      'value'?: string;
    }) => (
      <select
        aria-label={ariaLabel ?? placeholder}
        disabled={disabled}
        value={value ?? ''}
        onChange={(event) => onChange?.(event.target.value)}
      >
        <option value={''}>{placeholder ?? ''}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {typeof option.label === 'string' ? option.label : option.value}
          </option>
        ))}
      </select>
    ),
    useModalContext: () => ({ close: mocks.close }),
  };
});

vi.mock('@/features/DeviceManager/useScopedDeviceList', () => ({
  useProjectDeviceList: () => ({ data: mocks.devices, error: undefined, mutate: vi.fn() }),
}));

vi.mock('@/features/DeviceManager/useDeviceSelectOptions', () => ({
  useDeviceSelectOptions: (devices: { deviceId: string }[]) =>
    devices.map((device) => ({ label: device.deviceId, value: device.deviceId })),
}));

vi.mock('@/store/projectWorkingDirectory', () => ({
  useProjectDirectoryStore: (
    selector: (state: { relocateDirectory: typeof mocks.relocate }) => unknown,
  ) => selector({ relocateDirectory: mocks.relocate }),
}));

vi.mock('@/services/device', () => ({
  deviceService: { statPath: mocks.statPath },
}));

vi.mock('@/features/WorkingDirectory/sources/useDeviceDirectorySource', () => ({
  useDeviceDirectorySource: () => ({
    createFolder: vi.fn(),
    editablePath: true,
    useListing: (path?: string) => ({
      directory: { parentPath: '/projects', path: path ?? '' },
      entries: [{ name: 'next', path: `${path ?? ''}/next` }],
      hasMore: false,
      isLoading: false,
      isLoadingMore: false,
      isRefreshing: false,
      loadMore: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
      retry: vi.fn(),
    }),
  }),
}));

const onlineDevice = { deviceId: 'dev-online', online: true } as DeviceListItem;
const offlineDevice = { deviceId: 'dev-offline', online: false } as DeviceListItem;
const directory = {
  deviceId: 'dev-online',
  id: 'dir-1',
  path: '/projects/demo',
} as ProjectDirectory;

const conflictError = () => {
  const error = new TRPCClientError(
    'Wait for the running topics to finish before changing this directory',
    { result: { error: { data: { code: 'CONFLICT' } } } } as never,
  );
  Object.assign(error, { data: { code: 'CONFLICT' } });
  return error;
};

const renderModal = (target: ProjectDirectory = directory) =>
  render(<EditDirectoryContent directory={target} projectId={'proj-1'} />);

const clickButton = (label: string) => fireEvent.click(screen.getByText(label).closest('button')!);

beforeEach(() => {
  mocks.close.mockReset();
  mocks.relocate.mockReset().mockResolvedValue(undefined);
  mocks.statPath.mockReset().mockResolvedValue({ exists: true, isDirectory: true });
  mocks.devices = [onlineDevice];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('EditDirectoryContent', () => {
  it('should open the folder browser at the current path for an online device', () => {
    renderModal();

    expect(screen.getByText('workingDirectory.useFolder')).toBeInTheDocument();
    expect(screen.getByLabelText('workingDirectory.current')).toHaveValue('/projects/demo');
    // No bare path input: the browser is the only way in for an online device.
    expect(screen.queryByLabelText('directories.path')).toBeNull();
  });

  it('should browse the new device after switching from an offline one to an online one', () => {
    mocks.devices = [offlineDevice, onlineDevice];
    renderModal({ ...directory, deviceId: 'dev-offline' } as ProjectDirectory);

    expect(screen.getByLabelText('directories.path')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('directories.device'), {
      target: { value: 'dev-online' },
    });

    expect(screen.getByText('workingDirectory.useFolder')).toBeInTheDocument();
    expect(screen.queryByLabelText('directories.path')).toBeNull();
  });

  it('should start the folder browser at home after switching to another device', () => {
    mocks.devices = [{ deviceId: 'dev-other', online: true } as DeviceListItem, onlineDevice];
    renderModal();

    expect(screen.getByLabelText('workingDirectory.current')).toHaveValue('/projects/demo');

    fireEvent.change(screen.getByLabelText('directories.device'), {
      target: { value: 'dev-other' },
    });

    // The current folder belongs to the original device; the new one opens at its home.
    expect(screen.getByLabelText('workingDirectory.current')).not.toHaveValue('/projects/demo');
  });

  it('should fall back to the manual path input directly when the device is offline', () => {
    mocks.devices = [offlineDevice];
    renderModal({ ...directory, deviceId: 'dev-offline' } as ProjectDirectory);

    expect(screen.getByLabelText('directories.path')).toHaveValue('/projects/demo');
    expect(screen.queryByText('workingDirectory.useFolder')).toBeNull();
  });

  it('should relocate to the picked folder and close the dialog', async () => {
    renderModal();

    fireEvent.click(screen.getByText('next'));
    expect(screen.getByLabelText('workingDirectory.current')).toHaveValue('/projects/demo/next');

    clickButton('workingDirectory.useFolder');

    await waitFor(() =>
      expect(mocks.relocate).toHaveBeenCalledWith({
        deviceId: 'dev-online',
        id: 'dir-1',
        path: '/projects/demo/next',
        projectId: 'proj-1',
      }),
    );
    await waitFor(() => expect(mocks.close).toHaveBeenCalled());
    expect(mocks.statPath).not.toHaveBeenCalled();
  });

  it('should keep the dialog open with the conflict reason when relocation is refused', async () => {
    mocks.relocate.mockRejectedValue(conflictError());
    renderModal();

    clickButton('workingDirectory.useFolder');

    await waitFor(() => expect(screen.getByText('settings.editDirectoryBusy')).toBeInTheDocument());
    expect(screen.getByText('settings.editDirectoryFailed')).toBeInTheDocument();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(screen.getByText('workingDirectory.useFolder')).toBeInTheDocument();
  });

  it('should pick a typed path in the browser without opening it first', async () => {
    renderModal();

    fireEvent.change(screen.getByLabelText('workingDirectory.current'), {
      target: { value: '/projects/typed' },
    });
    clickButton('workingDirectory.useFolder');

    await waitFor(() =>
      expect(mocks.relocate).toHaveBeenCalledWith({
        deviceId: 'dev-online',
        id: 'dir-1',
        path: '/projects/typed',
        projectId: 'proj-1',
      }),
    );
    expect(mocks.statPath).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.close).toHaveBeenCalled());
  });

  it('should validate a typed path before relocating an offline device', async () => {
    mocks.devices = [offlineDevice];
    renderModal({ ...directory, deviceId: 'dev-offline' } as ProjectDirectory);

    const input = screen.getByLabelText('directories.path');
    // Saving the folder it already points at would change nothing.
    expect(screen.getByRole('button', { name: 'save' })).toBeDisabled();

    fireEvent.change(input, { target: { value: '/projects/moved' } });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(mocks.relocate).toHaveBeenCalledWith({
        deviceId: 'dev-offline',
        id: 'dir-1',
        path: '/projects/moved',
        projectId: 'proj-1',
      }),
    );
    expect(mocks.statPath).toHaveBeenCalledWith('dev-offline', '/projects/moved');
    await waitFor(() => expect(mocks.close).toHaveBeenCalled());
  });
});
