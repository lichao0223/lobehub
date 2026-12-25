// @vitest-environment node
/**
 * S6 cross-layer regression: a `deepseek-flash-latest` model served through
 * `tellhow` with `family: 'deepseek'` must reach every DeepSeek optimization
 * the deepseek provider gets:
 *
 *   company catalog → model card → mecha rules → cache economics → step output
 *   cap → transport chat payload → tellhow runtime payload builder → upstream
 *   request → OpenAI protocol message conversion.
 *
 * Every leg uses the real implementation; only the network client and the two
 * server-side lookups the transport normally reads from the DB are stubbed.
 */
import type { LLMAttemptInput } from '@lobechat/agent-runtime';
import { cacheEconomicsForProvider } from '@lobechat/context-engine';
import { readFrozenModelFacts, resolveModelParams } from '@lobechat/mecha';
import { LobeTellhowAI, ModelRuntime } from '@lobechat/model-runtime';
import type { CompanyModel, ToolActivationPlan } from '@lobechat/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  invalidateCompanyProviderCache,
  loadServerModelsWithCompanyCatalog,
  toCompanyModelCard,
} from '@/business/server/companyProvider';
import { ServerLLMTransport } from '@/server/modules/AgentRuntime/adapters/ServerLLMTransport';
import {
  HIGH_EFFORT_STEP_MAX_OUTPUT_TOKENS,
  resolveStepMaxTokens,
  STEP_MAX_OUTPUT_TOKENS,
} from '@/server/modules/AgentRuntime/adapters/stepOutputCap';
import type { RuntimeExecutorContext } from '@/server/modules/AgentRuntime/context';
import { createServerModelParamsProviders } from '@/server/modules/Mecha/ModelParams/providers';

import { convertOpenAIMessages } from '../../../../../packages/model-runtime/src/core/protocols/openaiChatCompletions/messages';

const mocks = vi.hoisted(() => ({
  initModelRuntimeFromDB: vi.fn(),
  loadModels: vi.fn(),
}));

vi.mock('@lobechat/business-model-bank/model-config', () => ({
  loadModels: mocks.loadModels,
}));

vi.mock('@/server/modules/ModelRuntime', () => ({
  initModelRuntimeFromDB: mocks.initModelRuntimeFromDB,
  resolveProviderResponseApiMode: vi.fn(async () => undefined),
  resolveServerModel: vi.fn(),
}));

vi.mock('@/server/modules/AgentRuntime/llmRelay/resolveLlmExecutionSite', () => ({
  resolveLlmExecutionSite: vi.fn(async () => ({ site: 'server' })),
}));

const MODEL = 'deepseek-flash-latest';
const PROVIDER = 'tellhow';
const BASE_URL = 'https://tellhow.example.com/v1';
const FORCED_TOOL_CHOICE_INSTRUCTION =
  'You must respond by calling one of the provided tools. Do not reply with plain text.';

const companyModel: CompanyModel = {
  capabilities: ['functionCall', 'reasoning'],
  contextWindowTokens: 1_000_000,
  family: 'deepseek',
  id: MODEL,
  maxOutput: 393_216,
  name: 'DeepSeek Flash Latest',
  open: true,
  source: 'manual',
  type: 'chat',
};

const companyAiConfig = {
  apiKey: { ciphertext: 'cipher', last4: '0000' },
  baseURL: BASE_URL,
  enabled: true,
  models: [companyModel],
};

const catalogSource = {
  db: {} as never,
  gatekeeper: { decrypt: async () => ({ plaintext: 'sk-tellhow-test' }) },
  reader: async () => companyAiConfig as never,
};

const modelRequest = {
  agent: { chatConfig: {}, id: 'agt_deepseek_family' },
  model: MODEL,
  provider: PROVIDER,
  topicId: 'tpc_deepseek_family',
};

const searchTool = {
  function: {
    description: 'Search the web',
    name: 'lobe-web-browsing____search',
    parameters: {
      properties: { query: { type: 'string' } },
      required: ['query'],
      type: 'object',
    },
  },
  type: 'function' as const,
};

const assistantToolCall = {
  content: '',
  role: 'assistant' as const,
  tool_calls: [
    {
      function: { arguments: '{"query":"release notes"}', name: searchTool.function.name },
      id: 'call_search',
      type: 'function' as const,
    },
  ],
};

const conversation = [
  { content: 'Find the release notes.', role: 'user' as const },
  assistantToolCall,
  { content: 'Release notes: ...', role: 'tool' as const, tool_call_id: 'call_search' },
];

const loadFrozenFacts = async () => {
  invalidateCompanyProviderCache();
  const builtinModels = await loadServerModelsWithCompanyCatalog(catalogSource as never);
  const providers = createServerModelParamsProviders({ builtinModels });
  const frozen = await readFrozenModelFacts(modelRequest, providers);
  const resolved = await resolveModelParams(modelRequest, providers);

  return { builtinModels, frozen, providers, resolved };
};

const createAttemptCtx = () =>
  ({
    operationId: 'op-deepseek-family',
    serverDB: {},
    stepIndex: 0,
    streamManager: {
      publishStreamChunk: vi.fn().mockResolvedValue('chunk-id'),
      publishStreamEvent: vi.fn().mockResolvedValue('event-id'),
    },
    toolExecutionService: {},
    userId: 'user-deepseek-family',
  }) as unknown as RuntimeExecutorContext;

const createAttemptInput = ({
  frozen,
  resolved,
}: {
  frozen: Awaited<ReturnType<typeof loadFrozenFacts>>['frozen'];
  resolved: Awaited<ReturnType<typeof loadFrozenFacts>>['resolved'];
}) =>
  ({
    assistantMessageId: 'msg-deepseek-family',
    attempt: 1,
    context: {
      messages: conversation,
      modelParameters: { reasoning_effort: 'high' },
      preserveThinking: resolved.preserveThinkingForPayload,
      replayAssistantReasoning: resolved.shouldReplayAssistantReasoning,
      resolvedTools: {
        enabledToolIds: [searchTool.function.name],
        executorMap: {},
        manifestMap: {},
        promptManifestMap: {},
        sourceMap: {},
        tools: [searchTool],
      },
    },
    events: [],
    maxAttempts: 6,
    model: MODEL,
    provider: PROVIDER,
    state: {
      modelRuntimeConfig: {
        model: MODEL,
        modelFacts: frozen,
        provider: PROVIDER,
      },
      toolChoice: 'required',
    },
  }) as unknown as LLMAttemptInput;

const chunkedReply = () =>
  new ReadableStream({
    start(controller) {
      controller.enqueue({
        choices: [{ delta: { content: 'ok' }, index: 0 }],
        id: 'chatcmpl-deepseek-family',
      });
      controller.enqueue({
        choices: [{ delta: {}, finish_reason: 'stop', index: 0 }],
        id: 'chatcmpl-deepseek-family',
      });
      controller.close();
    },
  });

const spyTellhowCreate = (tellhowRuntime: unknown) =>
  vi
    .spyOn((tellhowRuntime as any).client.chat.completions, 'create')
    .mockImplementation(async () => chunkedReply() as never);

const assistantOf = (request: Record<string, any>) =>
  request.messages.find((message: any) => message.role === 'assistant');

beforeEach(() => {
  vi.clearAllMocks();
  invalidateCompanyProviderCache();
  mocks.loadModels.mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('deepseek-flash-latest + family=deepseek · cross-layer regression (S6)', () => {
  it('1. company catalog → model card and card facts carry family and maxOutput', async () => {
    const card = toCompanyModelCard(companyModel);
    expect(card).toMatchObject({
      family: 'deepseek',
      id: MODEL,
      maxOutput: 393_216,
      providerId: PROVIDER,
    });

    const { builtinModels, frozen, providers } = await loadFrozenFacts();
    const listedCard = builtinModels.find(
      (item) => item.providerId === PROVIDER && item.id === MODEL,
    );
    expect(listedCard).toMatchObject({ family: 'deepseek', maxOutput: 393_216 });

    const facts = providers
      .listModelCards()
      .find((item) => item.providerId === PROVIDER && item.id === MODEL);
    expect(facts).toMatchObject({
      contextWindowTokens: 1_000_000,
      family: 'deepseek',
      maxOutput: 393_216,
    });
    expect(frozen.cards[0]).toMatchObject({
      family: 'deepseek',
      maxOutput: 393_216,
      providerId: PROVIDER,
    });
  });

  it('2. mecha turns the card family into reasoning replay and preserveThinking', async () => {
    const resolved = await resolveModelParams(
      modelRequest,
      createServerModelParamsProviders({ builtinModels: [toCompanyModelCard(companyModel)] }),
    );
    expect(resolved.shouldReplayAssistantReasoning).toBe(true);
    expect(resolved.preserveThinkingForPayload).toBe(true);
    expect(resolved.modelCard?.family).toBe('deepseek');

    // Control: the same id through tellhow without the family tag stays generic.
    const { family: _family, ...untaggedModel } = companyModel;
    const untagged = await resolveModelParams(
      modelRequest,
      createServerModelParamsProviders({
        builtinModels: [toCompanyModelCard(untaggedModel)],
      }),
    );
    expect(untagged.shouldReplayAssistantReasoning).toBe(false);
    expect(untagged.preserveThinkingForPayload).toBeUndefined();
  });

  it('3. cache economics and the step output cap read the family and maxOutput', async () => {
    const { frozen } = await loadFrozenFacts();
    const cardFacts = frozen.cards[0];

    expect(cacheEconomicsForProvider(PROVIDER, cardFacts.family)).toEqual({
      readPrice: 0.25,
      ttlMs: 3_600_000,
      writePrice: 1,
    });
    expect(cacheEconomicsForProvider(PROVIDER, cardFacts.family)).toEqual(
      cacheEconomicsForProvider('deepseek'),
    );
    // Control: without the family tellhow falls back to Anthropic economics.
    expect(cacheEconomicsForProvider(PROVIDER)).toEqual(cacheEconomicsForProvider('anthropic'));

    const stepMaxTokens = (reasoningEffort?: string) =>
      resolveStepMaxTokens({
        cards: frozen.cards,
        model: MODEL,
        provider: PROVIDER,
        reasoningEffort,
      });
    expect(STEP_MAX_OUTPUT_TOKENS).toBe(64_000);
    expect(HIGH_EFFORT_STEP_MAX_OUTPUT_TOKENS).toBe(96_000);
    expect(stepMaxTokens()).toBe(64_000);
    expect(stepMaxTokens('high')).toBe(96_000);
  });

  it('4. ServerLLMTransport.buildContextChatPayload carries the frozen family, replay flag and step cap', async () => {
    const { frozen, resolved } = await loadFrozenFacts();
    const chat = vi.fn().mockImplementation(async () => new Response(''));
    mocks.initModelRuntimeFromDB.mockResolvedValue(new ModelRuntime({ chat }));

    await new ServerLLMTransport(createAttemptCtx()).runAttempt(
      createAttemptInput({ frozen, resolved }),
    );

    const chatPayload = chat.mock.calls[0][0] as Record<string, unknown>;
    expect(chatPayload).toMatchObject({
      family: 'deepseek',
      max_tokens: 96_000,
      model: MODEL,
      preserveThinking: true,
      reasoning_effort: 'high',
      tool_choice: 'required',
    });
  });

  it('5. the tellhow runtime turns that payload into a DeepSeek upstream request', async () => {
    const { frozen, resolved } = await loadFrozenFacts();
    const tellhowRuntime = ModelRuntime.createProviderRuntime(PROVIDER, {
      apiKey: 'sk-tellhow-test',
      baseURL: BASE_URL,
    });
    expect(tellhowRuntime).toBeInstanceOf(LobeTellhowAI);
    const create = spyTellhowCreate(tellhowRuntime);
    mocks.initModelRuntimeFromDB.mockResolvedValue(new ModelRuntime(tellhowRuntime));

    const execution = await new ServerLLMTransport(createAttemptCtx()).runAttempt(
      createAttemptInput({ frozen, resolved }),
    );
    expect(execution.ok).toBe(true);

    expect(create).toHaveBeenCalledTimes(1);
    const request = create.mock.calls[0][0] as Record<string, any>;
    // Thinking stays default-enabled: the assistant tool-call turn forces an
    // empty reasoning_content placeholder and forwards reasoning_effort.
    expect(assistantOf(request)).toMatchObject({ reasoning_content: '' });
    expect(request).toMatchObject({
      max_tokens: 96_000,
      model: MODEL,
      reasoning_effort: 'high',
      tool_choice: 'auto',
    });
    // A forced tool_choice is refused by thinking mode, so it is rewritten into
    // the prompt instead.
    expect(request.messages[0]).toEqual({
      content: FORCED_TOOL_CHOICE_INSTRUCTION,
      role: 'system',
    });
    // Internal metadata never reaches the wire.
    expect(request).not.toHaveProperty('family');
    expect(request).not.toHaveProperty('preserveThinking');
  });

  it('6. the tellhow runtime echoes reasoning, fills a placeholder, and leaves generic models alone', async () => {
    const tellhowRuntime = ModelRuntime.createProviderRuntime(PROVIDER, {
      apiKey: 'sk-tellhow-test',
      baseURL: BASE_URL,
    });
    const create = spyTellhowCreate(tellhowRuntime);

    const withReasoning = [
      { content: 'Find the release notes.', role: 'user' },
      { ...assistantToolCall, reasoning: { content: 'step-by-step thinking' } },
      { content: 'Release notes: ...', role: 'tool', tool_call_id: 'call_search' },
    ];
    const withoutReasoning = [
      { content: 'Find the release notes.', role: 'user' },
      assistantToolCall,
      { content: 'Release notes: ...', role: 'tool', tool_call_id: 'call_search' },
    ];

    const send = async (messages: unknown[], family?: string) => {
      const response = await (tellhowRuntime as any).chat({
        ...(family && { family }),
        messages,
        model: MODEL,
        reasoning_effort: 'high',
        stream: true,
        tool_choice: 'required',
        tools: [searchTool],
      });
      await response.text();

      return create.mock.calls.at(-1)?.[0] as Record<string, any>;
    };

    const echoed = await send(withReasoning, 'deepseek');
    const placeholder = await send(withoutReasoning, 'deepseek');
    const generic = await send(withoutReasoning);

    expect(assistantOf(echoed)).toMatchObject({ reasoning_content: 'step-by-step thinking' });
    expect(assistantOf(placeholder)).toMatchObject({ reasoning_content: '' });
    // Thinking is on by default: reasoning_effort is forwarded for the family route.
    expect(echoed.reasoning_effort).toBe('high');
    expect(placeholder.reasoning_effort).toBe('high');
    expect(echoed).not.toHaveProperty('family');
    expect(placeholder).not.toHaveProperty('family');
    expect(placeholder.tool_choice).toBe('auto');
    expect(placeholder.messages[0]).toEqual({
      content: FORCED_TOOL_CHOICE_INSTRUCTION,
      role: 'system',
    });

    // Control: without the family the generic OpenAI-compatible path keeps the
    // messages, the forced tool_choice and the absence of the internal key.
    expect(assistantOf(generic)).not.toHaveProperty('reasoning_content');
    expect(generic.tool_choice).toBe('required');
    expect(generic.messages[0]).toMatchObject({ role: 'user' });
    expect(generic).not.toHaveProperty('family');
  });

  it('7. keeps tool-result anchoring on for family=deepseek and leaves it off without it', async () => {
    const tellhowRuntime = ModelRuntime.createProviderRuntime(PROVIDER, {
      apiKey: 'sk-tellhow-test',
      baseURL: BASE_URL,
    });
    const create = spyTellhowCreate(tellhowRuntime);

    const activator = {
      function: {
        description: 'Activate tools',
        name: 'lobe-activator____activateTools',
        parameters: { properties: { identifiers: { type: 'array' } }, type: 'object' },
      },
      type: 'function' as const,
    };
    const plan: ToolActivationPlan = {
      results: [
        {
          callId: 'call_activate_search',
          content: 'Activated search.',
          toolNames: [searchTool.function.name],
        },
      ],
    };
    const messages = [
      { content: 'You are a helpful assistant.', role: 'system' },
      { content: 'Find the release notes.', role: 'user' },
      {
        content: '',
        role: 'assistant',
        tool_calls: [
          {
            function: {
              arguments: '{"identifiers":["lobe-web-browsing"]}',
              name: activator.function.name,
            },
            id: 'call_activate_search',
            type: 'function' as const,
          },
        ],
      },
      { content: 'Activated search.', role: 'tool', tool_call_id: 'call_activate_search' },
    ];

    const send = async (family?: string) => {
      const response = await (tellhowRuntime as any).chat(
        {
          ...(family && { family }),
          messages,
          model: MODEL,
          stream: true,
          tools: [activator, searchTool],
        },
        { toolActivationPlan: plan },
      );
      await response.text();

      return create.mock.calls.at(-1)?.[0] as Record<string, any>;
    };

    const anchored = await send('deepseek');
    expect(anchored.tools?.map((tool: any) => tool.function?.name)).toEqual([
      activator.function.name,
    ]);
    expect(JSON.stringify(anchored.messages)).toContain('<tools_added>');

    const unanchored = await send();
    expect(unanchored.tools?.map((tool: any) => tool.function?.name)).toEqual([
      activator.function.name,
      searchTool.function.name,
    ]);
  });

  it('8. the OpenAI protocol layer writes the empty reasoning_content placeholder', async () => {
    const placeholder = await convertOpenAIMessages([assistantToolCall as never], {
      family: 'deepseek',
      model: MODEL,
    });
    expect(placeholder[0]).toMatchObject({ reasoning_content: '' });

    const echoed = await convertOpenAIMessages(
      [{ ...assistantToolCall, reasoning: { content: 'thought' } } as never],
      { family: 'deepseek', model: MODEL },
    );
    expect(echoed[0]).toMatchObject({ reasoning_content: 'thought' });

    const plain = await convertOpenAIMessages([assistantToolCall as never], { model: MODEL });
    expect(plain[0]).not.toHaveProperty('reasoning_content');
  });
});
