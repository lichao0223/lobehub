'use client';

import type {
  AdminDeviceTarget,
  DeviceAppUpdateInstallResult,
  DeviceAppUpdateStateResult,
  DeviceCliUpdateOperation,
  DeviceCliUpdateStateResult,
} from '@lobechat/types';
import { toast } from '@lobehub/ui';
import { useEffect, useRef, useState } from 'react';

import {
  ADMIN_CONSOLE_DEVICE_APP_UPDATE_KEY,
  ADMIN_CONSOLE_DEVICE_CLI_UPDATE_KEY,
  useAdminDeviceAppUpdateState,
  useAdminDeviceCliUpdateState,
} from '@/features/AdminConsole/hooks/useAdminDevices';
import { mutate } from '@/libs/swr';
import { adminConsoleService } from '@/services/adminConsole';

import { deriveAppUpdateView, getAppUpdateAction, isAppUpdatePolling } from './deriveAppUpdateView';
import { deriveCliUpdateView } from './deriveCliUpdateView';

const RESTART_TIMEOUT_MS = 5 * 60_000;
const scopedKey = (key: string, target: AdminDeviceTarget) => [
  key,
  target.deviceId,
  target.workspaceId ?? null,
  target.ownerId ?? null,
];

export const useAdminChannelUpdate = (
  target: AdminDeviceTarget,
  channel: 'desktop' | 'cli',
  enabled: boolean,
  hasCliChannel: boolean,
) => {
  const app = useAdminDeviceAppUpdateState(enabled && channel === 'desktop' ? target : null);
  const cli = useAdminDeviceCliUpdateState(enabled && channel === 'cli' ? target : null);
  const [appInstall, setAppInstall] = useState<{ targetVersion: string; timedOut: boolean } | null>(
    null,
  );
  const [cliOperation, setCliOperation] = useState<DeviceCliUpdateOperation>();
  const [cliTimedOut, setCliTimedOut] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [appTimedOut, setAppTimedOut] = useState(false);
  const requestLock = useRef(false);
  const operationRef = useRef<DeviceCliUpdateOperation | undefined>(undefined);
  const mounted = useRef(true);
  const appView = deriveAppUpdateView(
    app.data,
    appInstall ? { ...appInstall, timedOut: appTimedOut } : null,
    hasCliChannel,
  );
  const cliView = deriveCliUpdateView(cli.data, cliOperation, cliTimedOut);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (channel !== 'desktop' || !enabled || !isAppUpdatePolling(appView)) return;
    const timer = setTimeout(() => void app.mutate(), appInstall ? 3000 : 1000);
    return () => clearTimeout(timer);
  }, [appView, appInstall, app.mutate, channel, enabled]);

  useEffect(() => {
    if (!appInstall || appTimedOut) return;
    const timer = setTimeout(() => setAppTimedOut(true), RESTART_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [appInstall, appTimedOut]);

  useEffect(() => {
    if (
      channel !== 'cli' ||
      !enabled ||
      (cliView !== 'pending' && !(cli.data?.status === 'ok' && cli.data.state.activeTasks > 0))
    )
      return;
    const timer = setTimeout(() => void cli.mutate(), 3000);
    return () => clearTimeout(timer);
  }, [channel, enabled, cliView, cli.data, cli.mutate]);

  useEffect(() => {
    if (!cliOperation || cliTimedOut || cliView !== 'pending') return;
    const timer = setTimeout(() => setCliTimedOut(true), RESTART_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [cliOperation, cliTimedOut, cliView]);

  const run = async <T>(action: () => Promise<T>) => {
    if (requestLock.current) return undefined;
    requestLock.current = true;
    setRequesting(true);
    setRequestError(undefined);
    try {
      return await action();
    } catch (error) {
      const message = (error as Error).message;
      setRequestError(message);
      toast.error(message);
      return undefined;
    } finally {
      requestLock.current = false;
      if (mounted.current) setRequesting(false);
    }
  };

  const appCheck = () =>
    run(async () => {
      setAppInstall(null);
      setAppTimedOut(false);
      setRequestError(undefined);
      const result = await adminConsoleService.checkDeviceAppUpdate(target);
      await mutate(scopedKey(ADMIN_CONSOLE_DEVICE_APP_UPDATE_KEY, target), result, {
        revalidate: false,
      });
      return result;
    });

  const appInstallUpdate = () =>
    run(async () => {
      const result: DeviceAppUpdateInstallResult =
        await adminConsoleService.installDeviceAppUpdate(target);
      await mutate(
        scopedKey(ADMIN_CONSOLE_DEVICE_APP_UPDATE_KEY, target),
        result as DeviceAppUpdateStateResult,
        { revalidate: false },
      );
      if (result.status === 'ok') {
        setAppTimedOut(false);
        setAppInstall({ targetVersion: result.targetVersion, timedOut: false });
      } else setRequestError(result.message);
      return result;
    });

  const cliCheck = () =>
    run(async () => {
      setChecked(true);
      const result = await adminConsoleService.checkDeviceCliUpdate(target);
      await mutate(scopedKey(ADMIN_CONSOLE_DEVICE_CLI_UPDATE_KEY, target), result, {
        revalidate: false,
      });
      if (result.status === 'ok') setCliOperation(undefined);
      else if (result.status === 'rejected') setRequestError(result.message);
      return result;
    });

  const startCli = async (update: boolean, retry = false) => {
    const state = cli.data?.status === 'ok' ? cli.data.state : undefined;
    if (
      !enabled ||
      requestLock.current ||
      (!retry && (!state || cliView === 'pending' || cliView === 'timedOut'))
    )
      return;
    const operation = retry ? operationRef.current : undefined;
    const requestId = operation?.id ?? crypto.randomUUID();
    const next: DeviceCliUpdateOperation = operation ?? {
      fromInstanceId: state!.instanceId,
      id: requestId,
      kind: update ? 'update' : 'restart',
      stage: update ? 'updating' : 'restarting',
      targetVersion: update
        ? (state!.latestVersion ?? state!.currentVersion)
        : state!.currentVersion,
    };
    operationRef.current = next;
    setCliOperation(next);
    setCliTimedOut(false);
    return run(async () => {
      const result: DeviceCliUpdateStateResult = await adminConsoleService.restartDeviceCli({
        ...target,
        requestId,
        update: retry ? operation?.kind === 'update' : update,
      });
      await mutate(scopedKey(ADMIN_CONSOLE_DEVICE_CLI_UPDATE_KEY, target), result, {
        revalidate: false,
      });
      if (result.status === 'ok') setCliOperation(result.state.operation ?? next);
      if (result.status === 'rejected') setRequestError(result.message);
      return result;
    });
  };

  return {
    app: {
      action: getAppUpdateAction(appView),
      check: appCheck,
      currentVersion: app.data?.status === 'ok' ? app.data.state.currentVersion : undefined,
      install: appInstallUpdate,
      refreshing: app.isValidating,
      requesting,
      retry: () => app.mutate(),
      view: appView,
    },
    cli: {
      check: cliCheck,
      checked,
      error:
        requestError ??
        (cli.error as Error | undefined)?.message ??
        (cli.data?.status !== 'ok' ? cli.data?.message : undefined),
      operation: cliOperation ?? (cli.data?.status === 'ok' ? cli.data.state.operation : undefined),
      refresh: () => cli.mutate(),
      refreshing: cli.isValidating,
      requestError,
      requesting,
      restart: startCli,
      state: cli.data?.status === 'ok' ? cli.data.state : undefined,
      view: cliView,
    },
  };
};
