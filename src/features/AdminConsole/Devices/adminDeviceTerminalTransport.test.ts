import { describe, expect, it, vi } from 'vitest';

import { createAdminDeviceTerminalTransport } from './adminDeviceTerminalTransport';

const mocks = vi.hoisted(() => ({
  closeTerminal: vi.fn(async (_input: Record<string, unknown>) => ({})),
  createTerminalSession: vi.fn(async () => ({ cwd: '/', id: 'term-1', pid: 1, shell: '/bin/sh' })),
  prepareCloseTerminalOnUnload: vi.fn(
    async (target: { deviceId: string; ownerId: string; workspaceId: string | null }) =>
      (input: { id: string; client?: string }) =>
        mocks.closeTerminal({ ...input, ...target }),
  ),
  readTerminal: vi.fn(async () => ({ chunk: '', exited: false, nextCursor: 0 })),
  resizeTerminal: vi.fn(async () => ({})),
  writeTerminal: vi.fn(async () => ({})),
}));

vi.mock('@/services/adminConsole', () => ({ adminConsoleService: mocks }));

describe('admin device terminal transport', () => {
  it('keeps every operation, including unload, on the addressed owner row', async () => {
    const target = { deviceId: 'owner-device', ownerId: 'owner', workspaceId: null };
    const transport = createAdminDeviceTerminalTransport(target);
    const input = { client: 'desktop' as const, deviceId: 'other-device', id: 'term-1' };

    await transport.create({ cols: 80, deviceId: input.deviceId, rows: 24 });
    await transport.read({ ...input, cursor: 0 });
    await transport.write({ ...input, data: 'bHM=' });
    await transport.resize({ ...input, cols: 100, rows: 30 });
    await transport.close(input);
    await (
      await transport.prepareCloseOnUnload()
    )(input);

    for (const operation of [
      mocks.createTerminalSession,
      mocks.readTerminal,
      mocks.writeTerminal,
      mocks.resizeTerminal,
      mocks.closeTerminal,
    ]) {
      expect(operation).toHaveBeenCalledWith(expect.objectContaining(target));
    }
    expect(mocks.prepareCloseTerminalOnUnload).toHaveBeenCalledWith(target);
  });
});
