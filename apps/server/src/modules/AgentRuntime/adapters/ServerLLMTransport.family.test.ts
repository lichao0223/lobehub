// @vitest-environment node
import type { LLMAttemptInput } from '@lobechat/agent-runtime';
import { ModelRuntime } from '@lobechat/model-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { initModelRuntimeFromDB } from '@/server/modules/ModelRuntime';

import type { RuntimeExecutorContext } from '../context';
import { ServerLLMTransport } from './ServerLLMTransport';

vi.mock('@/server/modules/ModelRuntime', () => ({
  initModelRuntimeFromDB: vi.fn(),
  resolveProviderResponseApiMode: vi.fn(async () => undefined),
  resolveServerModel: vi.fn(),
}));

const createAttemptCtx = () =>
  ({
    operationId: 'op-1',
    serverDB: {},
    stepIndex: 0,
    streamManager: {
      publishStreamEvent: vi.fn().mockResolvedValue('event-id'),
      publishStreamChunk: vi.fn().mockResolvedValue('chunk-id'),
    },
    toolExecutionService: {},
    userId: 'user-1',
  }) as unknown as RuntimeExecutorContext;

const createAttemptInput = ({
  model = 'deepseek-flash-latest',
  state = {},
}: { model?: string; state?: Record<string, unknown> } = {}) =>
  ({
    assistantMessageId: 'msg-1',
    attempt: 1,
    context: {
      messages: [{ content: 'Question', role: 'user' }],
      modelParameters: {},
      replayAssistantReasoning: false,
      resolvedTools: {
        enabledToolIds: [],
        executorMap: {},
        manifestMap: {},
        promptManifestMap: {},
        sourceMap: {},
        tools: [],
      },
    } as unknown as LLMAttemptInput['context'],
    events: [],
    maxAttempts: 6,
    model,
    provider: 'tellhow',
    state,
  }) as unknown as LLMAttemptInput;

const cardsOf = (cards: Array<Record<string, unknown>>) => ({
  modelRuntimeConfig: {
    model: 'deepseek-flash-latest',
    modelFacts: { cards, model: 'deepseek-flash-latest', provider: 'tellhow' },
    provider: 'tellhow',
  },
});

describe('ServerLLMTransport · model family', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carries the frozen card family into the run attempt payload', async () => {
    const chat = vi.fn().mockImplementation(async () => new Response(''));
    vi.mocked(initModelRuntimeFromDB).mockImplementation(async () => new ModelRuntime({ chat }));

    await new ServerLLMTransport(createAttemptCtx()).runAttempt(
      createAttemptInput({
        state: cardsOf([
          { family: 'deepseek', id: 'deepseek-flash-latest', providerId: 'tellhow' },
        ]),
      }),
    );

    expect(chat.mock.calls[0][0]).toMatchObject({ family: 'deepseek' });
  });

  it('omits the key when the card has no family', async () => {
    const chat = vi.fn().mockImplementation(async () => new Response(''));
    vi.mocked(initModelRuntimeFromDB).mockImplementation(async () => new ModelRuntime({ chat }));

    await new ServerLLMTransport(createAttemptCtx()).runAttempt(
      createAttemptInput({
        state: cardsOf([{ id: 'deepseek-flash-latest', providerId: 'tellhow' }]),
      }),
    );

    expect(chat.mock.calls[0][0]).not.toHaveProperty('family');
  });

  it('carries the frozen card family into compression requests', async () => {
    const chat = vi.fn().mockImplementation(async () => new Response(''));
    vi.mocked(initModelRuntimeFromDB).mockImplementation(async () => new ModelRuntime({ chat }));

    const ctx = {
      ...createAttemptCtx(),
      loadAgentState: vi.fn(async () =>
        cardsOf([{ family: 'deepseek', id: 'deepseek-flash-latest', providerId: 'tellhow' }]),
      ),
    } as unknown as RuntimeExecutorContext;

    await new ServerLLMTransport(ctx).stream({
      messages: [],
      model: 'deepseek-flash-latest',
      provider: 'tellhow',
    });

    expect(chat.mock.calls[0][0]).toMatchObject({ family: 'deepseek' });
  });

  it('omits the key from compression requests when the card has no family', async () => {
    const chat = vi.fn().mockImplementation(async () => new Response(''));
    vi.mocked(initModelRuntimeFromDB).mockImplementation(async () => new ModelRuntime({ chat }));

    const ctx = {
      ...createAttemptCtx(),
      loadAgentState: vi.fn(async () =>
        cardsOf([{ id: 'deepseek-flash-latest', providerId: 'tellhow' }]),
      ),
    } as unknown as RuntimeExecutorContext;

    await new ServerLLMTransport(ctx).stream({
      messages: [],
      model: 'deepseek-flash-latest',
      provider: 'tellhow',
    });

    expect(chat.mock.calls[0][0]).not.toHaveProperty('family');
  });
});
