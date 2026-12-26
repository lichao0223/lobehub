import type { DeviceAppUpdateStateResult } from '@lobechat/types';

export interface AppUpdateInstall {
  targetVersion: string;
  timedOut: boolean;
}

export type AppUpdateView =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'unsupported'; reason: 'cli' | 'devBuild' | 'outdated' }
  | { kind: 'idle'; outcome?: 'latest' | { error: string } }
  | { kind: 'checking' }
  | { kind: 'downloading'; progress?: number; targetVersion?: string }
  | { kind: 'ready'; targetVersion: string }
  | { kind: 'restarting'; targetVersion: string }
  | { kind: 'updated'; version: string }
  | { kind: 'installFailed'; currentVersion: string }
  | { kind: 'timedOut'; targetVersion: string };

export const deriveAppUpdateView = (
  result: DeviceAppUpdateStateResult | undefined,
  install: AppUpdateInstall | null,
  hasCliChannel: boolean,
): AppUpdateView => {
  if (install) {
    if (result?.status === 'ok') {
      const { currentVersion, stage } = result.state;
      if (currentVersion === install.targetVersion)
        return { kind: 'updated', version: currentVersion };
      if (stage !== 'downloaded') return { currentVersion, kind: 'installFailed' };
    }
    return install.timedOut
      ? { kind: 'timedOut', targetVersion: install.targetVersion }
      : { kind: 'restarting', targetVersion: install.targetVersion };
  }
  if (!result) return { kind: 'loading' };
  if (result.status !== 'ok') {
    if (result.status === 'unavailable') return { kind: 'unavailable' };
    return { kind: 'unsupported', reason: hasCliChannel ? 'cli' : 'outdated' };
  }
  const { errorMessage, progress, stage, targetVersion } = result.state;
  switch (stage) {
    case 'unsupported': {
      return { kind: 'unsupported', reason: 'devBuild' };
    }
    case 'checking': {
      return { kind: 'checking' };
    }
    case 'downloading': {
      return { kind: 'downloading', progress, targetVersion };
    }
    case 'downloaded': {
      return targetVersion ? { kind: 'ready', targetVersion } : { kind: 'idle' };
    }
    case 'latest': {
      return { kind: 'idle', outcome: 'latest' };
    }
    case 'error': {
      return { kind: 'idle', outcome: { error: errorMessage ?? '' } };
    }
    default: {
      return { kind: 'idle' };
    }
  }
};

export const isAppUpdatePolling = (view: AppUpdateView) =>
  view.kind === 'checking' || view.kind === 'downloading' || view.kind === 'restarting';

export const getAppUpdateAction = (view: AppUpdateView) => {
  switch (view.kind) {
    case 'idle':
    case 'installFailed':
    case 'timedOut': {
      return 'check';
    }
    case 'unavailable': {
      return 'retry';
    }
    case 'checking': {
      return 'checking';
    }
    case 'downloading': {
      return 'downloading';
    }
    case 'ready': {
      return 'install';
    }
    case 'restarting': {
      return 'restarting';
    }
    default: {
      return undefined;
    }
  }
};
