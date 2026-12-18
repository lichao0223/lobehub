import { describe, expect, it } from 'vitest';

import type { PipelineContext } from '../../types';
import { StaleToolResultTrimProcessor } from '../StaleToolResultTrim';

const previousTurnMessage = (createdAt: string) => ({
  content: 'previous turn done',
  createdAt,
  id: 'prev',
  role: 'assistant',
});

const createContext = (messages: any[]): PipelineContext => ({
  initialState: { messages: [] },
  isAborted: false,
  messages,
  metadata: {},
});

const toolMessage = (
  identifier: string,
  apiName: string,
  content: string,
  overrides?: Record<string, unknown>,
) => ({
  content,
  id: `tool-${apiName}-${Math.random()}`,
  plugin: { apiName, identifier },
  role: 'tool',
  tool_call_id: `call-${apiName}`,
  ...overrides,
});

const readFileResult = (path: string, content: string, loc?: [number, number]) =>
  toolMessage('lobe-local-system', 'readFile', content, {
    plugin: {
      apiName: 'readFile',
      // Canonical wire shape: arguments arrive as the serialized JSON string
      // from the model's tool call, not a parsed object.
      arguments: JSON.stringify({ loc, path }),
      identifier: 'lobe-local-system',
    },
    pluginState: { loc, path },
  });

const writeFileResult = (path: string) =>
  toolMessage('lobe-local-system', 'writeFile', `Successfully wrote to ${path}`, {
    plugin: {
      apiName: 'writeFile',
      arguments: JSON.stringify({ path }),
      identifier: 'lobe-local-system',
    },
    pluginState: { path, success: true },
  });

// Tail padding that keeps the trim window away from the messages under test.
const recencyPadding = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    content: `recent ${i}`,
    id: `pad-${i}`,
    role: 'assistant',
    tool_call_id: undefined,
  }));

const createProcessor = () =>
  new StaleToolResultTrimProcessor({ keepRecentMessages: 3, minTotalToolChars: 0 });

describe('stale tool-call arguments', () => {
  const T0 = Date.parse('2026-09-20T08:00:00Z');
  const MIN = 60_000;
  const at = (ms: number) => new Date(ms).toISOString();

  const assistantToolCall = (
    identifier: string,
    apiName: string,
    args: Record<string, unknown>,
    id = `asst-${apiName}`,
  ) => ({
    content: '',
    id,
    role: 'assistant',
    tools: [
      {
        apiName,
        arguments: JSON.stringify(args),
        id: `call-${id}`,
        identifier,
      },
    ],
  });

  it('trims oversized writeFile, editFile, and executeCode arguments into valid JSON placeholders', async () => {
    const messages = [
      assistantToolCall(
        'lobe-local-system',
        'writeFile',
        { content: 'a'.repeat(5000), path: '/src/app.ts' },
        'a1',
      ),
      assistantToolCall(
        'lobe-local-system',
        'editFile',
        {
          file_path: '/src/app.ts',
          new_string: 'n'.repeat(3000),
          old_string: 'o'.repeat(2500),
        },
        'a2',
      ),
      assistantToolCall(
        'lobe-cloud-sandbox',
        'editFile',
        {
          path: '/workspace/main.py',
          replace: 'r'.repeat(4000),
          search: 'short',
        },
        'a3',
      ),
      assistantToolCall(
        'lobe-cloud-sandbox',
        'executeCode',
        {
          code: 'x = 1\n'.repeat(1000),
          description: 'analyze dataset',
          language: 'python',
        },
        'a4',
      ),
      ...recencyPadding(3),
    ];

    const result = await createProcessor().process(createContext(messages));

    const parsedWrite = JSON.parse(result.messages[0].tools[0].arguments);
    expect(parsedWrite).toEqual({
      content: '[omitted 5000 chars written to /src/app.ts]',
      path: '/src/app.ts',
    });

    const parsedLocalEdit = JSON.parse(result.messages[1].tools[0].arguments);
    expect(parsedLocalEdit).toEqual({
      file_path: '/src/app.ts',
      new_string: '[omitted 3000 chars for editFile on /src/app.ts]',
      old_string: '[omitted 2500 chars for editFile on /src/app.ts]',
    });

    const parsedSandboxEdit = JSON.parse(result.messages[2].tools[0].arguments);
    expect(parsedSandboxEdit).toEqual({
      path: '/workspace/main.py',
      replace: '[omitted 4000 chars for editFile on /workspace/main.py]',
      search: 'short',
    });

    const parsedExec = JSON.parse(result.messages[3].tools[0].arguments);
    expect(parsedExec).toEqual({
      code: '[omitted 6000 chars of python code]',
      description: 'analyze dataset',
      language: 'python',
    });

    expect(result.metadata.staleToolResultTrim).toMatchObject({
      byRule: { staleToolCallArgs: 4 },
      trimmedMessages: 4,
    });

    // Idempotent on second pass
    const second = await createProcessor().process(createContext(result.messages));
    expect(second.metadata.staleToolResultTrim?.trimmedMessages ?? 0).toBe(0);
  });

  it('also trims tool_calls format with function.name separator', async () => {
    const messages = [
      {
        content: '',
        id: 'asst-tc',
        role: 'assistant',
        tool_calls: [
          {
            function: {
              arguments: JSON.stringify({ content: 'z'.repeat(4000), path: '/out.txt' }),
              name: 'lobe-cloud-sandbox____writeFile',
            },
            id: 'tc-1',
            type: 'function',
          },
        ],
      },
      ...recencyPadding(3),
    ];

    const result = await createProcessor().process(createContext(messages));
    const parsed = JSON.parse(result.messages[0].tool_calls[0].function.arguments);
    expect(parsed).toEqual({
      content: '[omitted 4000 chars written to /out.txt]',
      path: '/out.txt',
    });
  });

  it('keeps small arguments and recency-window tool calls untouched', async () => {
    const smallCall = assistantToolCall(
      'lobe-local-system',
      'writeFile',
      { content: 'small body', path: '/small.ts' },
      'small',
    );
    const recentBigCall = assistantToolCall(
      'lobe-local-system',
      'writeFile',
      { content: 'b'.repeat(6000), path: '/recent.ts' },
      'recent',
    );
    const messages = [smallCall, ...recencyPadding(2), recentBigCall];

    const result = await createProcessor().process(createContext(messages));
    expect(result.messages[0].tools[0].arguments).toBe(smallCall.tools[0].arguments);
    expect(result.messages[3].tools[0].arguments).toBe(recentBigCall.tools[0].arguments);
    expect(result.metadata.staleToolResultTrim?.trimmedMessages ?? 0).toBe(0);
  });

  it('skips trimming tool-call arguments on a warm follow-up when savings do not pay back', async () => {
    const writeCall = assistantToolCall(
      'lobe-local-system',
      'writeFile',
      { content: 'w'.repeat(3000), path: '/a.ts' },
      'warm-write',
    );
    const messages = [
      writeCall,
      { content: 'p'.repeat(80_000), id: 'big-filler', role: 'assistant' },
      previousTurnMessage(at(T0)),
      { content: 'turn 1', createdAt: at(T0 + MIN), id: 'u1', role: 'user' },
      ...recencyPadding(3),
    ];

    const result = await createProcessor().process(createContext(messages));
    expect(result.messages[0].tools[0].arguments).toBe(writeCall.tools[0].arguments);
    expect(result.metadata.staleToolResultTrim).toMatchObject({
      cacheWarm: true,
      skippedReason: 'warm-cache',
    });
  });

  it('counts closed tool-call arguments toward minTotalToolChars', async () => {
    const messages = [
      assistantToolCall(
        'lobe-local-system',
        'writeFile',
        { content: 'w'.repeat(120_000), path: '/huge.ts' },
        'huge-write',
      ),
      writeFileResult('/huge.ts'),
      ...recencyPadding(3),
    ];

    // Default minTotalToolChars is 100_000; tool result is tiny, only the call args clear it.
    const processor = new StaleToolResultTrimProcessor({ keepRecentMessages: 3 });
    const result = await processor.process(createContext(messages));
    expect(result.metadata.staleToolResultTrim?.byRule).toEqual({ staleToolCallArgs: 1 });
  });

  it('protects whitelisted instructional tools from both result and call-arg trimming', async () => {
    const defaultProtectedMessages = [
      toolMessage('builtin-skills', 'runCommand', 's'.repeat(5000)),
      toolMessage('lobe-skills', 'runCommand', 'l'.repeat(5000)),
      toolMessage('lobe-activator', 'activateTools', 'a'.repeat(5000)),
      ...recencyPadding(3),
    ];
    const defaultResult = await createProcessor().process(createContext(defaultProtectedMessages));
    expect(defaultResult.messages[0].content).toBe('s'.repeat(5000));
    expect(defaultResult.messages[1].content).toBe('l'.repeat(5000));
    expect(defaultResult.messages[2].content).toBe('a'.repeat(5000));
    expect(defaultResult.metadata.staleToolResultTrim?.trimmedMessages ?? 0).toBe(0);

    const readResult = readFileResult('/a.ts', 'x'.repeat(5000), [0, 200]);
    const writeCall = assistantToolCall(
      'lobe-local-system',
      'writeFile',
      { content: 'w'.repeat(5000), path: '/a.ts' },
      'protected-write',
    );
    const messages = [readResult, writeCall, writeFileResult('/a.ts'), ...recencyPadding(3)];

    const processor = new StaleToolResultTrimProcessor({
      keepRecentMessages: 3,
      minTotalToolChars: 0,
      protectedToolIdentifiers: ['lobe-local-system'],
    });
    const result = await processor.process(createContext(messages));
    expect(result.messages[0].content).toBe('x'.repeat(5000));
    expect(result.messages[1].tools[0].arguments).toBe(writeCall.tools[0].arguments);
    expect(result.metadata.staleToolResultTrim?.trimmedMessages ?? 0).toBe(0);
  });
});
