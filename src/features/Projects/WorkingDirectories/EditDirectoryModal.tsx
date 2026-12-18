import {
  Alert,
  Button,
  createModal,
  Flexbox,
  Input,
  Select,
  Text,
  useModalContext,
} from '@lobehub/ui';
import { t } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import AsyncError from '@/components/AsyncError';
import { useDeviceSelectOptions } from '@/features/DeviceManager/useDeviceSelectOptions';
import { useProjectDeviceList } from '@/features/DeviceManager/useScopedDeviceList';
import { RemoteDirectoryBrowser } from '@/features/WorkingDirectory/RemoteDirectoryBrowser';
import { deviceService } from '@/services/device';
import type { ProjectDirectory } from '@/store/projectWorkingDirectory';
import { useProjectDirectoryStore } from '@/store/projectWorkingDirectory';

import { describeDirectoryError } from './directoryErrors';

export function EditDirectoryContent({
  directory,
  projectId,
}: {
  directory: ProjectDirectory;
  projectId: string;
}) {
  const { t } = useTranslation('project');
  const deviceRequest = useProjectDeviceList();
  const devices = deviceRequest.data ?? [];
  const [deviceId, setDevice] = useState(directory.deviceId);
  const [path, setPath] = useState(directory.path);
  // An online machine is browsed for the folder; typing the path is the fallback.
  const [manual, setManual] = useState(false);
  const device = devices.find((item) => item.deviceId === deviceId);
  const browsable = !!device?.online && !manual;
  const deviceOptions = useDeviceSelectOptions(devices, deviceId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const relocate = useProjectDirectoryStore((s) => s.relocateDirectory);
  const { close } = useModalContext();
  const unchanged = deviceId === directory.deviceId && path.trim() === directory.path;
  const relocateTo = async (nextPath: string, verify = false) => {
    setPending(true);
    setError(undefined);
    try {
      if (verify) {
        const stat = await deviceService.statPath(deviceId, nextPath);
        if (!stat?.exists || !stat.isDirectory) {
          throw new Error(t('settings.directoryUnavailable'));
        }
      }
      await relocate({ deviceId, id: directory.id, path: nextPath, projectId });
      close();
    } catch (error) {
      console.error('Failed to update project directory', error);
      setError(error);
    } finally {
      setPending(false);
    }
  };
  const errorAlert = error ? (
    <Alert
      showIcon
      description={describeDirectoryError(error)}
      title={t('settings.editDirectoryFailed')}
      type="error"
    />
  ) : null;
  return (
    <Flexbox gap={16}>
      {!browsable && <Text type="secondary">{t('settings.editDirectoryDescription')}</Text>}
      <Text>{t('directories.device')}</Text>
      <Select
        aria-label={t('directories.device')}
        disabled={pending}
        options={deviceOptions}
        placeholder={t('directories.device')}
        value={deviceId}
        onChange={(id) => {
          setDevice(id ?? '');
          setManual(false);
          setError(undefined);
        }}
      />
      {browsable ? (
        <>
          <RemoteDirectoryBrowser
            // The original device opens at the current folder; another device starts at home.
            defaultPath={deviceId === directory.deviceId ? directory.path : undefined}
            deviceId={deviceId}
            key={deviceId}
            loading={pending}
            onCancel={close}
            onSelect={(picked) => void relocateTo(picked)}
            onManual={(typed) => {
              setPath(typed);
              setError(undefined);
              setManual(true);
            }}
          />
          {errorAlert}
        </>
      ) : (
        // ponytail: the manual form stays inline beside AddDirectoryModal's — add and relocate read clearer apart.
        <>
          <Text>{t('directories.path')}</Text>
          <Input
            aria-label={t('directories.path')}
            disabled={pending}
            placeholder={t('directories.path')}
            value={path}
            onChange={(e) => {
              setPath(e.target.value);
              setError(undefined);
            }}
          />
          {errorAlert}
          <Flexbox horizontal align="center" gap={8} justify="space-between">
            <div>
              {device?.online && (
                <Button disabled={pending} onClick={() => setManual(false)}>
                  {t('workingDirectory.browseFolders', { ns: 'device' })}
                </Button>
              )}
            </div>
            <Flexbox horizontal gap={8}>
              <Button disabled={pending} onClick={close}>
                {t('cancel', { ns: 'common' })}
              </Button>
              <Button
                disabled={!deviceId || !path.trim() || unchanged}
                loading={pending}
                variant="primary"
                onClick={() => void relocateTo(path.trim(), true)}
              >
                {t('save', { ns: 'common' })}
              </Button>
            </Flexbox>
          </Flexbox>
        </>
      )}
      {deviceRequest.error ? (
        <AsyncError error={deviceRequest.error} onRetry={() => void deviceRequest.mutate()} />
      ) : null}
    </Flexbox>
  );
}

export const openEditDirectoryModal = (projectId: string, directory: ProjectDirectory) =>
  createModal({
    title: t('settings.editDirectory', { ns: 'project' }),
    content: <EditDirectoryContent directory={directory} projectId={projectId} />,
    footer: null,
    width: 520,
  });
