import type { AdminDeviceTarget } from '@lobechat/types';

import type { DeviceTerminalTransport } from '@/features/ChatTerminal/deviceTerminal';
import { adminConsoleService } from '@/services/adminConsole';

/** Binds every PTY operation to the admin endpoint and the addressed device row. */
export const createAdminDeviceTerminalTransport = (
  target: AdminDeviceTarget,
): DeviceTerminalTransport => ({
  close: (input) => adminConsoleService.closeTerminal({ ...input, ...target }),
  create: (input) => adminConsoleService.createTerminalSession({ ...input, ...target }),
  prepareCloseOnUnload: () => adminConsoleService.prepareCloseTerminalOnUnload(target),
  read: (input) => adminConsoleService.readTerminal({ ...input, ...target }),
  resize: (input) => adminConsoleService.resizeTerminal({ ...input, ...target }),
  write: (input) => adminConsoleService.writeTerminal({ ...input, ...target }),
});
