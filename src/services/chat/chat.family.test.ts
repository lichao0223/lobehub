import type { UIChatMessage } from '@lobechat/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_AGENT_CONFIG } from '@/const/settings';
import { isCanUseFC } from '@/helpers/isCanUseFC';
import { useAgentStore } from '@/store/agent';
import { agentSelectors, chatConfigByIdSelectors } from '@/store/agent/selectors';
import { aiModelSelectors, useAiInfraStore } from '@/store/aiInfra';
import { useChatStore } from '@/store/chat';

import { chatService } from './index';
import { type ResolvedAgentConfig } from './mecha';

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

const mockCreateHeaderWithAuth = vi.hoisted(() =>
  vi.fn(
    async (...args: any[]) =>
      (args[0] as { headers?: Record<string, string> } | undefined)?.headers ?? {},
  ),
);

const createMockResolvedConfig = (): ResolvedAgentConfig =>
  ({
    agentConfig: {
      chatConfig: {},
      model: DEFAULT_AGENT_CONFIG.model,
      params: {},
      provider: 'openai',
      systemRole: '',
      tts: {},
    },
    chatConfig: { searchMode: 'off' },
    enabledManifests: [],
    enabledToolIds: [],
    isBuiltinAgent: false,
    plugins: [],
  }) as unknown as ResolvedAgentConfig;

vi.mock('i18next', () => ({
  t: vi.fn((key) => `translated_${key}`),
}));

vi.mock(import('@/const/version'), async (importOriginal) => ({
  ...(await importOriginal()),
  isDesktop: false,
  isDeprecatedEdition: true,
  isServerMode: false,
}));

vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.resolve(new Response(JSON.stringify({ some: 'data' })))),
);

vi.mock('@lobechat/fetch-sse', async (importOriginal) => {
  const module = await importOriginal();

  return { ...(module as any), getMessageError: vi.fn(), fetchSSE: vi.fn() };
});
vi.mock('@lobechat/utils/url', () => ({ isDesktopLocalStaticServerUrl: vi.fn() }));
vi.mock('@lobechat/utils/imageToBase64', () => ({ imageUrlToBase64: vi.fn() }));
vi.mock('@lobechat/utils/uriParser', () => ({ parseDataUri: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.mocked(isCanUseFC).mockReturnValue(true);

  vi.spyOn(agentSelectors, 'getAgentConfigById').mockReturnValue(
    () => ({ plugins: [], systemRole: '' }) as any,
  );
  vi.spyOn(agentSelectors, 'getAgentDocumentsById').mockImplementation(
    (agentId: string) => (state) => state.agentDocumentsMap[agentId],
  );
  vi.spyOn(agentSelectors, 'getAgentSlugById').mockReturnValue(() => undefined);
  vi.spyOn(chatConfigByIdSelectors, 'getChatConfigById').mockReturnValue(
    () => ({ searchMode: 'off' }) as any,
  );
  useAgentStore.setState({ activeAgentId: undefined, agentDocumentsMap: {} } as any);
  useAiInfraStore.setState({ enabledAiModels: [] });
  useChatStore.setState({ activeAgentId: undefined } as any);
});

vi.mock('../_auth', () => ({ createHeaderWithAuth: mockCreateHeaderWithAuth }));

vi.mock('@/helpers/isCanUseFC', () => ({ isCanUseFC: vi.fn(() => true) }));

describe('ChatService.createAssistantMessage model family', () => {
  it('forwards the enabled model card family into the chat payload', async () => {
    const getChatCompletionSpy = vi.spyOn(chatService, 'getChatCompletion');
    const messages = [{ content: 'Hi', role: 'user' }] as UIChatMessage[];

    vi.spyOn(aiModelSelectors, 'isModelHasExtendParams').mockReturnValue(() => true);
    vi.spyOn(aiModelSelectors, 'modelExtendParams').mockReturnValue(() => []);
    vi.spyOn(aiModelSelectors, 'modelReasoningConfig').mockReturnValue(() => ({}));
    useAiInfraStore.setState({
      enabledAiModels: [
        {
          abilities: {},
          family: 'deepseek',
          id: 'deepseek-flash-latest',
          providerId: 'tellhow',
          settings: {},
          type: 'chat',
        },
      ],
    } as any);

    await chatService.createAssistantMessage({
      messages,
      model: 'deepseek-flash-latest',
      provider: 'tellhow',
      resolvedAgentConfig: createMockResolvedConfig(),
    });

    expect(getChatCompletionSpy).toHaveBeenCalledWith(
      expect.objectContaining({ family: 'deepseek' }),
      expect.anything(),
    );
  });

  it('omits the family key when the enabled model card has none', async () => {
    const getChatCompletionSpy = vi.spyOn(chatService, 'getChatCompletion');
    const messages = [{ content: 'Hi', role: 'user' }] as UIChatMessage[];

    vi.spyOn(aiModelSelectors, 'isModelHasExtendParams').mockReturnValue(() => true);
    vi.spyOn(aiModelSelectors, 'modelExtendParams').mockReturnValue(() => []);
    vi.spyOn(aiModelSelectors, 'modelReasoningConfig').mockReturnValue(() => ({}));
    useAiInfraStore.setState({
      enabledAiModels: [
        {
          abilities: {},
          id: 'tellhow-chat-1',
          providerId: 'tellhow',
          settings: {},
          type: 'chat',
        },
      ],
    } as any);

    await chatService.createAssistantMessage({
      messages,
      model: 'tellhow-chat-1',
      provider: 'tellhow',
      resolvedAgentConfig: createMockResolvedConfig(),
    });

    expect(getChatCompletionSpy.mock.calls[0][0]).not.toHaveProperty('family');
  });
});
