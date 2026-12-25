// @vitest-environment node
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';

import { createOpenAICompatibleRuntime } from './index';

vi.mock('@lobechat/business-model-bank/model-config', () => ({
  loadModels: vi.fn().mockResolvedValue([]),
}));

const assistantToolCallTurn = {
  content: '',
  role: 'assistant' as const,
  tool_calls: [
    {
      function: { arguments: '{"q":"release notes"}', name: 'search' },
      id: 'call_1',
      type: 'function' as const,
    },
  ],
};

const messages = [
  { content: 'Find the release notes.', role: 'user' as const },
  assistantToolCallTurn,
  { content: 'Release notes: ...', role: 'tool' as const, tool_call_id: 'call_1' },
];

const captureRequest = async (
  factory: Pick<Parameters<typeof createOpenAICompatibleRuntime>[0], 'chatCompletion'>,
  payload: Record<string, unknown>,
) => {
  const create = vi.fn().mockResolvedValue(
    new ReadableStream({
      start(controller) {
        controller.close();
      },
    }),
  );
  const Runtime = createOpenAICompatibleRuntime({
    ...factory,
    customClient: {
      createClient: () => ({ chat: { completions: { create } } }) as unknown as OpenAI,
    },
    provider: 'test',
  });

  const response = await new Runtime({ apiKey: 'test' }).chat({
    messages,
    model: 'tellhow-flash-1',
    stream: true,
    ...payload,
  } as any);
  await response.text();

  return create.mock.calls[0][0] as {
    family?: unknown;
    messages: Record<string, unknown>[];
  };
};

describe('chatViaChatCompletions family handoff', () => {
  it('reads family from the original payload even when handlePayload drops it', async () => {
    const request = await captureRequest(
      {
        chatCompletion: {
          handlePayload: (payload) => {
            const { family: _family, ...rest } = payload;
            return { ...rest, stream: true } as any;
          },
        },
      },
      { family: 'deepseek' },
    );

    expect(request.messages[1]).toMatchObject({ reasoning_content: '' });
    expect(request).not.toHaveProperty('family');
  });

  it('does not fabricate reasoning_content when no family is supplied', async () => {
    const request = await captureRequest(
      {
        chatCompletion: {
          handlePayload: (payload) => ({ ...payload, stream: true }) as any,
        },
      },
      {},
    );

    expect(request.messages[1]).not.toHaveProperty('reasoning_content');
    expect(request).not.toHaveProperty('family');
  });
});
