import { lobeHubCliGuideBlock } from '@lobechat/heterogeneous-agents/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { spawnHeteroSandbox } from '../sandboxRunner';

/** The prompt rides into the sandbox base64-encoded — decode it back out. */
const decodeStdinPayload = (command: string): string => {
  const encoded = command.match(/^echo '([^']+)' \| base64 -d/)?.[1];
  if (!encoded) throw new Error(`No base64 stdin payload in command: ${command}`);
  return Buffer.from(encoded, 'base64').toString('utf8');
};

const { mockCallTool } = vi.hoisted(() => ({
  mockCallTool: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/envs/app', () => ({
  appEnv: { APP_URL: 'https://app.example.com' },
}));

const { mockCreateSandboxService } = vi.hoisted(() => ({
  mockCreateSandboxService: vi.fn(() => ({ callTool: mockCallTool })),
}));

vi.mock('@/server/services/sandbox', () => ({
  createSandboxService: mockCreateSandboxService,
}));

describe('spawnHeteroSandbox', () => {
  beforeEach(() => {
    mockCallTool.mockClear();
    mockCreateSandboxService.mockClear();
    mockCallTool.mockResolvedValue({ success: true });
  });

  it('pins an ephemeral run to /workspace and asks for no persistence', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    expect(mockCallTool.mock.calls[0][1].command).toContain("'--cwd' '/workspace'");
    expect(mockCreateSandboxService).toHaveBeenCalledWith({
      marketService: {},
      sandboxCwd: undefined,
      sandboxInstanceId: undefined,
      sandboxMode: undefined,
      topicId: 'topic-1',
      userId: 'user-1',
    });
    expect(mockCallTool.mock.calls[0][1].command).toContain("CLAUDE_CODE_ENTRYPOINT='lobehub'");
    expect(mockCallTool.mock.calls[0][1].command).toContain(
      "CLAUDE_CODE_DISABLE_TERMINAL_TITLE='1'",
    );
  });

  it('forwards a Claude Code launch source opt-out into the sandbox', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      claudeCodeEntrypoint: '',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const { command } = mockCallTool.mock.calls[0][1];
    expect(command).toContain("CLAUDE_CODE_ENTRYPOINT=''");
    expect(command).not.toContain('CLAUDE_CODE_DISABLE_TERMINAL_TITLE');
  });

  it('runs a persistent topic in its instance and leaves the cwd to the execution plane', async () => {
    // Regression: a topic bound to an environment instance used to run in the
    // throwaway box at /workspace, because the runner never forwarded the
    // topic's persistence and hard-coded the directory.
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      sandbox: { cwd: 'lobehub-main', environment: 'inst-1', mode: 'persistent' },
      topicId: 'topic-1',
      userId: 'user-1',
    });

    expect(mockCallTool.mock.calls[0][1].command).not.toContain('--cwd');
    expect(mockCreateSandboxService).toHaveBeenCalledWith(
      expect.objectContaining({
        sandboxCwd: 'lobehub-main',
        sandboxInstanceId: 'inst-1',
        sandboxMode: 'persistent',
      }),
    );
  });

  it('forwards resolved selector args to lh hetero exec', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      args: ['--model', 'opus', '--effort', 'high'],
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    expect(mockCallTool).toHaveBeenCalledWith(
      'runCommand',
      expect.objectContaining({
        command: expect.stringContaining("'--model' 'opus' '--effort' 'high'"),
      }),
    );
  });

  it('shell-escapes selector args before interpolating the sandbox command', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      args: ['--model', '$(touch /tmp/pwned)', '--effort', "hi'there"],
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const command = mockCallTool.mock.calls[0][1].command;
    expect(command).toContain("'$(touch /tmp/pwned)'");
    expect(command).toContain("'hi'\\''there'");
    expect(command).not.toContain('"$(touch /tmp/pwned)"');
  });

  it('introduces the LobeHub CLI to a run that starts a new session', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const payload = JSON.parse(decodeStdinPayload(mockCallTool.mock.calls[0][1].command));
    expect(payload).toEqual([lobeHubCliGuideBlock, { text: 'hi', type: 'text' }]);
  });

  it('gives a runtimePrompt none run no lh guide and tells lh to load none', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      runtimePrompt: 'none',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const payload = JSON.parse(decodeStdinPayload(mockCallTool.mock.calls[0][1].command));
    expect(payload).toEqual({ content: [{ text: 'hi', type: 'text' }], runtimePrompt: 'none' });
  });

  it('does not repeat the CLI introduction on a resumed session', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      resumeSessionId: 'session-1',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    expect(JSON.parse(decodeStdinPayload(mockCallTool.mock.calls[0][1].command))).toBe('hi');
  });

  it('injects LOBEHUB_WORKSPACE_ID when the topic belongs to a workspace', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
      workspaceId: 'ws-lobehub',
    });

    const command = mockCallTool.mock.calls[0][1].command;
    expect(command).toContain("LOBEHUB_WORKSPACE_ID='ws-lobehub'");
  });

  it('does not inject Claude Code entrypoint env for codex runs', async () => {
    await spawnHeteroSandbox({
      agentType: 'codex',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const command = mockCallTool.mock.calls[0][1].command;
    expect(command).not.toContain('CLAUDE_CODE_ENTRYPOINT');
    expect(command).not.toContain('CLAUDE_CODE_DISABLE_TERMINAL_TITLE');
  });

  it('hands Codex its login through the app server, and leaves no copy in SANDBOX_CMD', async () => {
    await spawnHeteroSandbox({
      agentType: 'codex',
      assistantMessageId: 'msg-1',
      codexLogin: {
        accountId: 'chatgpt-1',
        expiresAt: '2027-01-01T00:00:00.000Z',
        planType: 'plus',
        token: 'access-1',
        type: 'chatgpt-auth-tokens',
      },
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const command: string = mockCallTool.mock.calls[0][1].command;
    expect(command).toContain("'--codex-app-server'");
    expect(command).toContain('| env -u SANDBOX_CMD LOBEHUB_JWT=');
    const login = /LOBEHUB_CODEX_HOSTED_LOGIN='([^']+)'/.exec(command)![1];
    expect(JSON.parse(login)).toEqual({
      accessToken: 'access-1',
      chatgptAccountId: 'chatgpt-1',
      chatgptPlanType: 'plus',
    });
  });

  // CUST-026: this clone path is its own implementation — it goes through
  // neither the environment initializer nor the device checkout — so it needs
  // its own proxy export, in front of the clone rather than on the CLI's env
  // prefix (which every process the agent starts would inherit).
  it('clones the run repositories through the deployment proxy', async () => {
    await spawnHeteroSandbox({
      agentType: 'claude-code',
      assistantMessageId: 'msg-1',
      jwt: 'jwt',
      marketService: {} as any,
      operationId: 'op-1',
      prompt: 'hi',
      repos: ['acme/widgets'],
      sandbox: {
        initialization: {
          environmentId: 'env_1',
          name: 'Tools',
          proxy: {
            noProxy: 'localhost,127.0.0.1',
            proxyUrl: 'socks5h://socksuser:tellhow@23.149.36.133:1080',
          },
          sources: [{ url: 'https://github.com/acme/widgets.git' }],
        },
      } as any,
      topicId: 'topic-1',
      userId: 'user-1',
    });

    const { command } = mockCallTool.mock.calls[0][1];
    const cloneAt = command.indexOf('git clone');
    expect(cloneAt).toBeGreaterThan(-1);
    expect(command.indexOf(`'http.https://github.com.proxy'`)).toBeLessThan(cloneAt);
    expect(command).toContain(`'socks5h://socksuser:tellhow@23.149.36.133:1080'`);
    expect(command).not.toContain(`GIT_CONFIG_KEY_0='http.proxy'`);
  });

  it('leaves the clone script byte-identical when no proxy is configured', async () => {
    const launch = async () =>
      spawnHeteroSandbox({
        agentType: 'claude-code',
        assistantMessageId: 'msg-1',
        jwt: 'jwt',
        marketService: {} as any,
        operationId: 'op-1',
        prompt: 'hi',
        repos: ['acme/widgets'],
        sandbox: {
          initialization: {
            environmentId: 'env_1',
            name: 'Tools',
            sources: [{ url: 'https://github.com/acme/widgets.git' }],
          },
        } as any,
        topicId: 'topic-1',
        userId: 'user-1',
      });

    await launch();
    await launch();

    const withNoProxy = mockCallTool.mock.calls[0][1].command;
    expect(mockCallTool.mock.calls[1][1].command).toBe(withNoProxy);
    expect(withNoProxy).not.toContain('GIT_CONFIG_KEY');
    expect(withNoProxy).not.toContain('no_proxy');
  });
});
