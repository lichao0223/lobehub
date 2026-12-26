import type {
  NasConnectionTestResult,
  NasDirectoryEntry,
  NasProtocol,
  NasSourceInput,
  NasSourceItemView,
} from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { asc, eq, inArray } from 'drizzle-orm';

import { knowledgeBases, nasSources, nasSyncBindings } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import {
  listDirectory,
  type NasSmbSource,
  testConnection as testSmbConnection,
} from '@/server/services/nas/smb';

export interface SecretEncryptor {
  decrypt: (ciphertext: string) => Promise<{ plaintext: string; wasAuthentic: boolean }>;
  encrypt: (plaintext: string) => Promise<string>;
}

export interface NasSourcesServiceOptions {
  gatekeeper?: SecretEncryptor;
  listDirectory?: typeof listDirectory;
  now?: () => Date;
  testConnection?: typeof testSmbConnection;
}

export interface NasSourceDeleteImpact {
  bindings: Array<{
    fileCount: number;
    knowledgeBaseId: string;
    knowledgeBaseName: string;
    path: string;
  }>;
  host: string;
  share: string;
  sourceName: string;
}

export interface NasSourceWithSecret extends NasSmbSource {
  id: string;
  name: string;
}

const protocols: NasProtocol[] = ['auto', 'smb2', 'smb3'];
const isProtocol = (value: unknown): value is NasProtocol =>
  typeof value === 'string' && protocols.includes(value as NasProtocol);

const requiredText = (value: unknown, field: string): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new TRPCError({ code: 'BAD_REQUEST', message: `${field} is required.` });
  return text;
};

const validatePort = (value: number | undefined): number => {
  const port = value ?? 445;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Port must be between 1 and 65535.' });
  }
  return port;
};

const validateProtocol = (value: NasProtocol | undefined): NasProtocol => {
  const protocol = value ?? 'auto';
  if (!isProtocol(protocol)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unsupported SMB protocol.' });
  }
  return protocol;
};

/**
 * Resolve a share-relative directory listing request that must stay inside the
 * source base directory. An empty request resolves to the base directory itself.
 */
const resolveWithinBasePath = (basePath: string, requestedPath?: string): string => {
  const baseSegments = normalizePathSegments(basePath);
  const requestedSegments = normalizePathSegments(requestedPath);
  if (requestedSegments.includes('..')) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'NAS path cannot contain .. .' });
  }
  const base = baseSegments.join('/');
  const target = requestedSegments.join('/');
  if (base && target && target !== base && !target.startsWith(`${base}/`)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Path is outside the source base directory.',
    });
  }
  return target || base;
};

const normalizePathSegments = (value?: string): string[] =>
  (value ?? '')
    .trim()
    .split(/[\\/]+/u)
    .filter((segment) => segment && segment !== '.');

const toView = (row: typeof nasSources.$inferSelect): NasSourceItemView => ({
  basePath: row.basePath,
  createdAt: row.createdAt.toISOString(),
  credentialConfigured: Boolean(row.passwordCipher),
  host: row.host,
  id: row.id,
  lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
  lastError: row.lastError,
  name: row.name,
  port: row.port,
  protocol: row.protocol,
  share: row.share,
  status: row.status,
  updatedAt: row.updatedAt.toISOString(),
  username: row.username,
});

export class NasSourcesService {
  private gatekeeper?: SecretEncryptor;
  private readonly listDirectoryImpl: typeof listDirectory;
  private readonly now: () => Date;
  private readonly testConnectionImpl: typeof testSmbConnection;

  constructor(
    private readonly db: LobeChatDatabase,
    private readonly actingUserId: string,
    options: NasSourcesServiceOptions = {},
  ) {
    this.gatekeeper = options.gatekeeper;
    this.listDirectoryImpl = options.listDirectory ?? listDirectory;
    this.now = options.now ?? (() => new Date());
    this.testConnectionImpl = options.testConnection ?? testSmbConnection;
  }

  listSources = async (): Promise<NasSourceItemView[]> => {
    const rows = await this.db.select().from(nasSources).orderBy(asc(nasSources.name));
    if (rows.length === 0) return [];

    const bindings = await this.db
      .select({
        lastSyncAt: nasSyncBindings.lastSyncAt,
        sourceId: nasSyncBindings.sourceId,
        stats: nasSyncBindings.stats,
      })
      .from(nasSyncBindings)
      .where(
        inArray(
          nasSyncBindings.sourceId,
          rows.map((row) => row.id),
        ),
      );

    // The row shows the latest completed run across the source's bindings.
    const latest = new Map<string, (typeof bindings)[number]>();
    for (const binding of bindings) {
      if (!binding.lastSyncAt) continue;
      const current = latest.get(binding.sourceId);
      if (!current || binding.lastSyncAt.getTime() > current.lastSyncAt!.getTime()) {
        latest.set(binding.sourceId, binding);
      }
    }

    return rows.map((row) => {
      const view = toView(row);
      const summary = latest.get(row.id);
      if (!summary) return view;

      return {
        ...view,
        added: summary.stats?.added ?? 0,
        lastSyncAt: summary.lastSyncAt!.toISOString(),
        removed: summary.stats?.removed ?? 0,
        updated: summary.stats?.updated ?? 0,
      };
    });
  };

  createSource = async (input: NasSourceInput): Promise<NasSourceItemView> => {
    const source = this.validateInput(input, true);
    const password = requiredText(input.password, 'Password');
    const [row] = await this.db
      .insert(nasSources)
      .values({
        basePath: source.basePath,
        createdBy: this.actingUserId,
        host: source.host,
        name: source.name,
        passwordCipher: await this.getGatekeeper().then((gatekeeper) =>
          gatekeeper.encrypt(password),
        ),
        port: source.port,
        protocol: source.protocol,
        share: source.share,
        username: source.username,
      })
      .returning();

    return toView(row);
  };

  updateSource = async (id: string, input: NasSourceInput): Promise<NasSourceItemView> => {
    const current = await this.getStoredSource(id);
    const source = this.validateInput(input, false);
    const password = input.password?.trim();
    const connectionChanged =
      current.host !== source.host ||
      current.port !== source.port ||
      current.share !== source.share ||
      current.basePath !== source.basePath ||
      current.username !== source.username ||
      current.protocol !== source.protocol;

    const passwordCipher = password
      ? await this.getGatekeeper().then((gatekeeper) => gatekeeper.encrypt(password))
      : current.passwordCipher;
    const [row] = await this.db
      .update(nasSources)
      .set({
        basePath: source.basePath,
        host: source.host,
        lastError: connectionChanged ? null : current.lastError,
        name: source.name,
        passwordCipher,
        port: source.port,
        protocol: source.protocol,
        share: source.share,
        status: connectionChanged ? 'untested' : current.status,
        updatedAt: this.now(),
        username: source.username,
      })
      .where(eq(nasSources.id, id))
      .returning();

    return toView(row);
  };

  deleteSource = async (id: string): Promise<void> => {
    await this.db.delete(nasSources).where(eq(nasSources.id, id));
  };

  getDeleteImpact = async (id: string): Promise<NasSourceDeleteImpact> => {
    const source = await this.getStoredSource(id);
    const rows = await this.db
      .select({
        fileCount: nasSyncBindings.fileCount,
        knowledgeBaseId: knowledgeBases.id,
        knowledgeBaseName: knowledgeBases.name,
        path: nasSyncBindings.path,
      })
      .from(nasSyncBindings)
      .innerJoin(knowledgeBases, eq(nasSyncBindings.knowledgeBaseId, knowledgeBases.id))
      .where(eq(nasSyncBindings.sourceId, id));

    return {
      bindings: rows,
      host: source.host,
      share: source.share,
      sourceName: source.name,
    };
  };

  getSourceWithSecret = async (id: string): Promise<NasSourceWithSecret> => {
    const row = await this.getStoredSource(id);
    const { plaintext, wasAuthentic } = await (
      await this.getGatekeeper()
    ).decrypt(row.passwordCipher);
    if (!wasAuthentic)
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'NAS credential is invalid.' });

    return {
      basePath: row.basePath,
      host: row.host,
      id: row.id,
      name: row.name,
      password: plaintext,
      port: row.port,
      protocol: row.protocol,
      share: row.share,
      username: row.username,
    };
  };

  testConnection = async (input: {
    draft?: Partial<NasSourceInput>;
    id?: string;
  }): Promise<NasConnectionTestResult> => {
    const source = input.id
      ? await this.getSourceWithSecret(input.id)
      : this.toSmbSource(this.validateInput(input.draft ?? {}, true), input.draft?.password);

    if (!source.password) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Password is required.' });
    }

    const result = await this.testConnectionImpl(source);
    if (input.id) {
      const checkedAt = this.now();
      await this.db
        .update(nasSources)
        .set({
          lastCheckedAt: checkedAt,
          lastError: result.ok
            ? null
            : (result.rawError ?? result.message ?? 'SMB connection failed.'),
          status: result.ok ? 'ok' : 'error',
          updatedAt: checkedAt,
        })
        .where(eq(nasSources.id, input.id));
    }
    return result;
  };

  listDirectories = async (input: {
    draft?: Partial<NasSourceInput>;
    path?: string;
    sourceId?: string;
    withinBasePath?: boolean;
  }): Promise<{ entries: NasDirectoryEntry[] }> => {
    const source = input.sourceId
      ? await this.getSourceWithSecret(input.sourceId)
      : this.toSmbSource(this.validateInput(input.draft ?? {}, true), input.draft?.password);
    if (!source.password)
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Password is required.' });

    const targetPath = input.withinBasePath
      ? resolveWithinBasePath(source.basePath, input.path)
      : (input.path ?? source.basePath);
    return { entries: await this.listDirectoryImpl(source, targetPath) };
  };

  private getStoredSource = async (id: string) => {
    const [row] = await this.db.select().from(nasSources).where(eq(nasSources.id, id)).limit(1);
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'NAS source not found.' });
    return row;
  };

  private getGatekeeper = async (): Promise<SecretEncryptor> => {
    this.gatekeeper ??= await KeyVaultsGateKeeper.initWithEnvKey();
    return this.gatekeeper;
  };

  private toSmbSource = (
    source: ReturnType<NasSourcesService['validateInput']>,
    password = '',
  ): NasSmbSource => ({ ...source, password });

  private validateInput = (
    input: NasSourceInput | Partial<NasSourceInput>,
    requirePassword: boolean,
  ) => {
    const name = requiredText(input.name, 'Name');
    const host = requiredText(input.host, 'Host');
    if (!/^[A-Za-z0-9._-]+$/.test(host)) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Host must be a hostname or IPv4 address.',
      });
    }
    const share = requiredText(input.share, 'Share');
    const username = requiredText(input.username, 'Username');
    const basePath = input.basePath?.trim() ?? '';
    const port = validatePort(input.port);
    const protocol = validateProtocol(input.protocol);
    if (requirePassword && !input.password?.trim()) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Password is required.' });
    }
    return { basePath, host, name, port, protocol, share, username };
  };
}

export const createNasSourcesService = (
  db: LobeChatDatabase,
  actingUserId: string,
  options?: NasSourcesServiceOptions,
) => new NasSourcesService(db, actingUserId, options);
