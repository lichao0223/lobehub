// @vitest-environment node
import type { TaskTemplate } from '@lobechat/const';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import {
  AdminConsoleTaskTemplateService,
  isSupportedTaskTemplateCronPattern,
  readTaskTemplateConfig,
  readTaskTemplates,
  validateTaskTemplates,
} from './taskTemplates';

const serverDB: LobeChatDatabase = await getTestDB();

const actor = 'task-template-admin';

const template = (
  overrides: Partial<TaskTemplate> & Pick<TaskTemplate, 'identifier'>,
): TaskTemplate => ({
  category: 'engineering',
  connectors: [],
  cronPattern: '0 9 * * *',
  description: 'Description',
  id: 1,
  instruction: 'Instruction',
  interests: ['coding'],
  title: 'Title',
  ...overrides,
});

const service = () => new AdminConsoleTaskTemplateService(serverDB, actor);

const cleanup = async () => {
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
};

beforeEach(cleanup);
afterEach(cleanup);

const readStoredConfig = async () => {
  const [row] = await serverDB
    .select()
    .from(adminConsoleSettings)
    .where(eq(adminConsoleSettings.id, 'singleton'));
  return row?.config;
};

describe('readTaskTemplates', () => {
  it('answers "nothing configured" before the row is ever written', async () => {
    await expect(readTaskTemplates(serverDB)).resolves.toEqual({ enabled: false, items: [] });
  });

  it('returns the saved set in the administrator order', async () => {
    const items = [
      template({ id: 1, identifier: 'first' }),
      template({ id: 2, identifier: 'second' }),
    ];
    await service().updateConfig({ enabled: true, items });

    await expect(readTaskTemplates(serverDB)).resolves.toEqual({ enabled: true, items });
  });

  it('treats a disabled set as configured but off', async () => {
    await service().updateConfig({ enabled: false, items: [template({ identifier: 'one' })] });

    const result = await readTaskTemplates(serverDB);
    expect(result.enabled).toBe(false);
    expect(result.items).toHaveLength(1);
  });
});

describe('id assignment', () => {
  it('assigns the next free id to rows saved without one', async () => {
    const result = await service().updateConfig({
      enabled: true,
      items: [
        template({ id: 0, identifier: 'new-zero' }),
        template({ id: 7, identifier: 'existing' }),
        template({ id: 8, identifier: 'new-omitted' } as never),
      ],
    });

    // New rows start after the highest id in the payload, so an assigned id can
    // never collide with one the page kept.
    expect(result.items.map((item) => item.id)).toEqual([9, 7, 8]);
  });

  it('keeps supplied ids so dismissed cards stay dismissed', async () => {
    const result = await service().updateConfig({
      enabled: true,
      items: [template({ id: 42, identifier: 'kept' })],
    });

    expect(result.items[0].id).toBe(42);
  });

  it('rejects duplicate ids', () => {
    expect(() =>
      validateTaskTemplates([
        template({ id: 3, identifier: 'a' }),
        template({ id: 3, identifier: 'b' }),
      ]),
    ).toThrowError('DUPLICATE_TASK_TEMPLATE_ID');
  });

  it('rejects duplicate identifiers', () => {
    expect(() =>
      validateTaskTemplates([
        template({ id: 1, identifier: 'same' }),
        template({ id: 2, identifier: 'same' }),
      ]),
    ).toThrowError('DUPLICATE_TASK_TEMPLATE_IDENTIFIER');
  });

  it('rejects more than 200 rows', () => {
    const items = Array.from({ length: 201 }, (_, index) =>
      template({ id: index + 1, identifier: `item-${index}` }),
    );

    expect(() => validateTaskTemplates(items)).toThrowError('INVALID_TASK_TEMPLATE');
  });
});

describe('validation', () => {
  it('rejects a cron pattern the scheduler cannot fire', async () => {
    await expect(
      service().updateConfig({
        enabled: true,
        items: [template({ cronPattern: '0 9 1 * *', identifier: 'day-of-month' })],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', message: 'INVALID_TASK_TEMPLATE_CRON' });
  });

  it('accepts the cron shapes the scheduler supports', () => {
    for (const cronPattern of [
      '0 * * * *',
      '30 */6 * * *',
      '*/30 * * * *',
      '0 9 * * 1,3',
      '0 9 * * 0,1,2,3,4,5,6',
    ]) {
      expect(isSupportedTaskTemplateCronPattern(cronPattern)).toBe(true);
    }
  });

  it('rejects an unknown connector identifier', async () => {
    await expect(
      service().updateConfig({
        enabled: true,
        items: [
          template({
            connectors: [{ identifier: 'not-a-connector', required: true, source: 'lobehub' }],
            identifier: 'bad-connector',
          }),
        ],
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: 'INVALID_TASK_TEMPLATE_CONNECTOR',
    });
  });

  it('accepts the github lobehub connector', async () => {
    const connectors = [{ identifier: 'github', required: true, source: 'lobehub' as const }];
    const result = await service().updateConfig({
      enabled: true,
      items: [template({ connectors, identifier: 'with-connector' })],
    });

    expect(result.items[0].connectors).toEqual(connectors);
  });

  it('rejects an unknown category and an unknown interest', () => {
    expect(() =>
      validateTaskTemplates([template({ category: 'nope' as never, identifier: 'a' })]),
    ).toThrowError('INVALID_TASK_TEMPLATE');
    expect(() =>
      validateTaskTemplates([template({ identifier: 'b', interests: ['nope' as never] })]),
    ).toThrowError('INVALID_TASK_TEMPLATE');
  });

  it('rejects an oversized title', () => {
    expect(() =>
      validateTaskTemplates([template({ identifier: 'long', title: 'x'.repeat(201) })]),
    ).toThrowError('INVALID_TASK_TEMPLATE');
  });

  it('rejects an empty description', () => {
    expect(() =>
      validateTaskTemplates([template({ description: '  ', identifier: 'empty' })]),
    ).toThrowError('INVALID_TASK_TEMPLATE');
  });

  it('rejects an unknown icon', () => {
    expect(() =>
      validateTaskTemplates([template({ icon: 'slack' as never, identifier: 'icon' })]),
    ).toThrowError('INVALID_TASK_TEMPLATE');
  });
});

describe('optimistic locking', () => {
  it('rejects a save made against a stale row version', async () => {
    const first = await service().updateConfig({
      enabled: true,
      items: [template({ identifier: 'first' })],
    });

    const stale = new Date(Date.parse(first.updatedAt!) - 1000).toISOString();

    await expect(
      service().updateConfig({
        enabled: true,
        expectedUpdatedAt: stale,
        items: [template({ identifier: 'second' })],
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'CONFIG_CONFLICT' });
  });

  it('accepts a save made against the current row version', async () => {
    const first = await service().updateConfig({
      enabled: true,
      items: [template({ identifier: 'first' })],
    });

    const second = await service().updateConfig({
      enabled: true,
      expectedUpdatedAt: first.updatedAt!,
      items: [template({ identifier: 'second' })],
    });

    expect(second.items.map((item) => item.identifier)).toEqual(['second']);
  });
});

describe('singleton slices', () => {
  it('leaves config.ai untouched', async () => {
    const ai = {
      apiKey: null,
      baseURL: 'https://ai.example.com/v1',
      enabled: true,
      models: [],
    };
    await serverDB
      .insert(adminConsoleSettings)
      .values({ config: { ai }, id: 'singleton', updatedBy: 'someone' });

    await service().updateConfig({ enabled: true, items: [template({ identifier: 'one' })] });

    expect((await readStoredConfig())?.ai).toEqual(ai);
  });

  it('keeps config.labs when the templates change', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: { labs: { flags: {}, mode: 'admin' } },
      id: 'singleton',
      updatedBy: 'someone',
    });

    await service().updateConfig({ enabled: true, items: [template({ identifier: 'one' })] });

    const stored = await readStoredConfig();
    expect(stored?.labs).toEqual({ flags: {}, mode: 'admin' });
    expect(stored?.taskTemplates?.items).toHaveLength(1);
  });
});

describe('a stored set another build wrote', () => {
  it('throws instead of handing the page an unusable set', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      // Written as a deliberately malformed set (a build that no longer parses).
      config: { taskTemplates: { enabled: true, items: [{ identifier: 'broken' }] } } as never,
      id: 'singleton',
      updatedBy: 'someone',
    });

    await expect(readTaskTemplates(serverDB)).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'INVALID_STORED_TASK_TEMPLATES',
    });
  });
});

describe('updatedBy resolution', () => {
  it('names the person who saved instead of showing a raw user id', async () => {
    await serverDB.insert(users).values({ fullName: '肖志华', id: actor });
    await service().updateConfig({ enabled: true, items: [template({ identifier: 'one' })] });

    // Before the fix the same call answered `updatedBy: actor`.
    await expect(readTaskTemplateConfig(serverDB)).resolves.toMatchObject({
      updatedBy: '肖志华',
    });
  });

  it('keeps the id when the account no longer exists', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: { taskTemplates: { enabled: false, items: [] } },
      id: 'singleton',
      updatedBy: 'ghost',
    });

    await expect(readTaskTemplateConfig(serverDB)).resolves.toMatchObject({ updatedBy: 'ghost' });
  });
});
