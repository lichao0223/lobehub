import { isOfficialCloudServer } from '@lobechat/const';

/**
 * `lh login` defaults its `--server` to LobeHub Cloud, so a self-hosted deployment has to name
 * its own origin — otherwise the CLI signs the machine in to the official server and the
 * device never reaches this instance. A pairing code is issued by this server too, so it can
 * only be redeemed against it.
 */
export const buildLoginCommand = (origin?: string, pairCode?: string): string => {
  const command = pairCode ? `lh login --pair ${pairCode}` : 'lh login';
  if (!origin || isOfficialCloudServer(origin)) return command;

  return `${command} --server ${origin}`;
};
