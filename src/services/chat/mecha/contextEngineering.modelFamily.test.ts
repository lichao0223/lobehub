import * as mecha from '@lobechat/mecha';
import type { UIChatMessage } from '@lobechat/types';
import type { EnabledAiModel } from 'model-bank';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { agentService } from '@/services/agent';
import { useAgentStore } from '@/store/agent';
import { useAiInfraStore } from '@/store/aiInfra';
import { useChatStore } from '@/store/chat';
import { useUserStore } from '@/store/user';

import { contextEngineeringDetailed } from './contextEngineering';

vi.mock('@lobechat/mecha', async (importOriginal) => {
  const actual = await importOriginal<typeof mecha>();
  return {
    ...actual,
    runContextEngineering: vi.fn(actual.runContextEngineering),
  };
});

vi.hoisted(() => {
  const storage = new Map<string, string>();

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      clear: () => storage.clear(),
      getItem: (key: string) => storage.get(key) ?? null,
      key: (index: number) => Array.from(storage.keys())[index] ?? null,
      get length() {
        return storage.size;
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    },
  });
});

// Mock VARIABLE_GENERATORS
vi.mock('@/helpers/parserPlaceholder', () => ({
  HOST_VARIABLE_GENERATORS: {
    username: () => 'TestUser',
    random: () => '12345',
  },
}));

vi.mock('@/services/agentDocument', () => ({
  agentDocumentService: {
    getDocuments: vi.fn(),
    listRevokedDocumentReads: vi.fn(async () => ({ agentDocumentReadIds: [], documentIds: [] })),
  },
}));

vi.mock('@/services/agent', () => ({
  AVAILABLE_AGENTS_CONTEXT_LIMIT: 10,
  AVAILABLE_AGENTS_CONTEXT_QUERY_LIMIT: 12,
  agentService: {
    queryAgents: vi.fn(),
  },
}));

// 默认设置运行环境为 browser/client
const runtimeFlags = vi.hoisted(() => ({
  isServerMode: false,
}));

vi.mock('@lobechat/const', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...(actual as any),
    get isServerMode() {
      return runtimeFlags.isServerMode;
    },
    isDesktop: false,
    isDeprecatedEdition: false,
  };
});

beforeEach(() => {
  vi.mocked(agentService.queryAgents).mockResolvedValue([]);
  // Temporal placeholders render in the user's timezone; pin it so the
  // expectations below do not depend on the machine running the suite.
  useUserStore.setState({ settings: { general: { timezone: 'UTC' } } } as any);
  useAgentStore.setState({
    activeAgentId: undefined,
    agentDocumentsMap: {},
    agentMap: {},
    availableAgents: undefined,
  } as any);
  useChatStore.setState({ activeAgentId: undefined, activeGroupId: undefined } as any);
  useAiInfraStore.setState({ enabledAiModels: [] });
});

afterEach(() => {
  runtimeFlags.isServerMode = false;
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('contextEngineering — model family', () => {
  it('should carry the enabled model card family into the mecha snapshot and engine params', async () => {
    useAiInfraStore.setState({
      enabledAiModels: [
        {
          family: 'deepseek',
          id: 'deepseek-flash-latest',
          providerId: 'tellhow',
          type: 'chat',
        } as EnabledAiModel,
      ],
    });

    await contextEngineeringDetailed({
      messages: [{ content: 'Hello', role: 'user' }] as UIChatMessage[],
      model: 'deepseek-flash-latest',
      provider: 'tellhow',
      systemRole: 'You are a helpful assistant',
    });

    const snapshot = vi
      .mocked(mecha.runContextEngineering)
      .mock.calls.at(-1)?.[0] as mecha.ContextSnapshot;

    expect(snapshot.model.family).toBe('deepseek');
    expect(mecha.buildMessagesEngineParams(snapshot).modelFamily).toBe('deepseek');
  });

  it('should omit the family when the model card declares none', async () => {
    useAiInfraStore.setState({
      enabledAiModels: [
        {
          id: 'deepseek-flash-latest',
          providerId: 'tellhow',
          type: 'chat',
        } as EnabledAiModel,
      ],
    });

    await contextEngineeringDetailed({
      messages: [{ content: 'Hello', role: 'user' }] as UIChatMessage[],
      model: 'deepseek-flash-latest',
      provider: 'tellhow',
    });

    const snapshot = vi
      .mocked(mecha.runContextEngineering)
      .mock.calls.at(-1)?.[0] as mecha.ContextSnapshot;

    expect(snapshot.model.family).toBeUndefined();
    expect(mecha.buildMessagesEngineParams(snapshot).modelFamily).toBeUndefined();
  });
});
