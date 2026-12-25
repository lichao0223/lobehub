// @vitest-environment node
import type { ToolActivationPlan } from '@lobechat/types';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChatCompletionTool, ChatStreamPayload, OpenAIChatMessage } from '../../types';
import { LobeTellhowAI, params } from './index';

vi.mock('@lobechat/business-model-bank/model-config', () => ({
  loadModels: vi.fn().mockResolvedValue([]),
}));

const fn = (name: string): ChatCompletionTool => ({
  function: {
    description: `${name} tool`,
    name,
    parameters: { properties: { q: { type: 'string' } }, type: 'object' },
  },
  type: 'function',
});

const activator = fn('lobe-activator____activateTools');
const search = fn('lobe-web-browsing____search');

const toolCallHistory: OpenAIChatMessage[] = [
  { content: 'Find the release notes.', role: 'user' },
  {
    content: '',
    role: 'assistant',
    tool_calls: [
      {
        function: { arguments: '{"q":"release notes"}', name: search.function.name },
        id: 'call_search',
        type: 'function',
      },
    ],
  },
  { content: 'Release notes: ...', role: 'tool', tool_call_id: 'call_search' },
];

const closedStream = () =>
  new ReadableStream({
    start(controller) {
      controller.close();
    },
  });

interface WireRequest {
  messages: any[];
  tool_choice?: unknown;
  tools?: any[];
}

const captureChat = async (
  payload: Partial<ChatStreamPayload>,
  options?: { toolActivationPlan?: ToolActivationPlan },
) => {
  const runtime = new LobeTellhowAI({
    apiKey: 'test',
    baseURL: 'https://tellhow.example.com/v1',
  });
  const create = vi
    .spyOn((runtime as any).client.chat.completions, 'create')
    .mockImplementation(async () => closedStream() as never);

  const response = await runtime.chat(
    {
      messages: [{ content: 'Hi', role: 'user' }],
      model: 'deepseek-flash-latest',
      stream: true,
      ...payload,
    } as ChatStreamPayload,
    options,
  );
  await response.text();

  return create.mock.calls.map(([request]) => request as WireRequest);
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('LobeTellhowAI family routing', () => {
  it('runs the DeepSeek payload builder when family is deepseek', async () => {
    const [request] = await captureChat({
      family: 'deepseek',
      messages: toolCallHistory,
      tool_choice: 'required',
      tools: [search],
    });

    // Reasoning passback is forced for the assistant tool-call turn.
    expect(request.messages.find((message) => message.role === 'assistant')).toMatchObject({
      reasoning_content: '',
    });
    // Thinking mode refuses a forced tool choice, so it is rewritten into the prompt.
    expect(request.tool_choice).toBe('auto');
    expect(request.messages[0]).toEqual({
      content:
        'You must respond by calling one of the provided tools. Do not reply with plain text.',
      role: 'system',
    });
    // Internal family metadata never reaches the wire.
    expect(request).not.toHaveProperty('family');
  });

  it('normalizes the family name case-insensitively and trims it', async () => {
    const [request] = await captureChat({
      family: ' DeepSeek ',
      messages: toolCallHistory,
      tools: [search],
    });

    expect(request.messages.find((message) => message.role === 'assistant')).toMatchObject({
      reasoning_content: '',
    });
    expect(request).not.toHaveProperty('family');
  });

  it('keeps the generic OpenAI-compatible payload without a deepseek family', async () => {
    const [request] = await captureChat({ messages: toolCallHistory, tools: [search] });

    expect(request.messages.find((message) => message.role === 'assistant')).not.toHaveProperty(
      'reasoning_content',
    );
    expect(request).not.toHaveProperty('family');
  });

  it('does not trigger for another family', async () => {
    const [request] = await captureChat({
      family: 'lobehub',
      messages: toolCallHistory,
      tools: [search],
    });

    expect(request.messages.find((message) => message.role === 'assistant')).not.toHaveProperty(
      'reasoning_content',
    );
    expect(request).not.toHaveProperty('family');
  });

  it('opens tool result anchoring for family=deepseek', async () => {
    const plan: ToolActivationPlan = {
      results: [
        {
          callId: 'call_activate_search',
          content: 'Activated search.',
          toolNames: [search.function.name],
        },
      ],
    };
    const messages: OpenAIChatMessage[] = [
      { content: 'You are a helpful assistant.', role: 'system' },
      { content: 'Find the release notes.', role: 'user' },
      {
        content: '',
        role: 'assistant',
        tool_calls: [
          {
            function: {
              arguments: JSON.stringify({ identifiers: ['lobe-web-browsing'] }),
              name: activator.function.name,
            },
            id: 'call_activate_search',
            type: 'function',
          },
        ],
      },
      {
        content: 'Activated search.',
        role: 'tool',
        tool_call_id: 'call_activate_search',
      },
    ];

    const [anchored] = await captureChat(
      { family: 'deepseek', messages, tools: [activator, search] },
      { toolActivationPlan: plan },
    );

    expect(anchored.tools?.map((tool) => tool.function?.name)).toEqual([activator.function.name]);
    expect(JSON.stringify(anchored.messages)).toContain(search.function.name);
    expect(JSON.stringify(anchored.messages)).toContain('<tools_added>');
  });

  it('keeps every tool in the top-level list without a deepseek family', async () => {
    const plan: ToolActivationPlan = {
      results: [
        {
          callId: 'call_activate_search',
          content: 'Activated search.',
          toolNames: [search.function.name],
        },
      ],
    };
    const messages: OpenAIChatMessage[] = [
      { content: 'You are a helpful assistant.', role: 'system' },
      { content: 'Find the release notes.', role: 'user' },
      {
        content: '',
        role: 'assistant',
        tool_calls: [
          {
            function: {
              arguments: JSON.stringify({ identifiers: ['lobe-web-browsing'] }),
              name: activator.function.name,
            },
            id: 'call_activate_search',
            type: 'function',
          },
        ],
      },
      { content: 'Activated search.', role: 'tool', tool_call_id: 'call_activate_search' },
    ];

    const [request] = await captureChat(
      { messages, tools: [activator, search] },
      { toolActivationPlan: plan },
    );

    expect(request.tools?.map((tool) => tool.function?.name)).toEqual([
      activator.function.name,
      search.function.name,
    ]);
  });

  it('lets DEEPSEEK_TOOL_ANCHORING turn family anchoring off', async () => {
    vi.stubEnv('DEEPSEEK_TOOL_ANCHORING', '0');

    expect(
      params.chatCompletion.anchorToolsInToolResults!({
        baseURL: 'https://tellhow.example.com/v1',
        family: 'deepseek',
        model: 'deepseek-flash-latest',
        options: {},
      }),
    ).toBe(false);
  });

  it('anchors via the callback only for a deepseek family on a relay endpoint', () => {
    const context = {
      baseURL: 'https://tellhow.example.com/v1',
      model: 'deepseek-flash-latest',
      options: {},
    };

    expect(
      params.chatCompletion.anchorToolsInToolResults!({ ...context, family: 'deepseek' }),
    ).toBe(true);
    expect(params.chatCompletion.anchorToolsInToolResults!(context)).toBe(false);
  });
});
