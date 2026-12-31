import type {
  AiModelReasoningEffortSettings,
  AiModelType,
  ExtendParamsType,
  ModelParamsSchema,
  MusicModelParamsSchema,
  VideoModelParamsSchema,
} from 'model-bank';

import type { WorkingDirEntry } from './device';
import type { ImCallbackEventStatus, ImCallbackState } from './imCallback';
import type { ManagedDevicePhase } from './managedDevice';

/**
 * Admin console (CUST-008) shared types.
 *
 * P1 ships user management; the settings table carries a single jsonb `config`
 * so P2 (Tellhow model service) extends it without a new migration. Timestamps
 * in the stored config are ISO strings, which keeps the jsonb payload readable
 * and lets the API hand `updatedAt` back for optimistic locking.
 */

/** The settings table is a singleton: exactly one row with this id. */
export const ADMIN_CONSOLE_SETTINGS_ID = 'singleton' as const;

/** Account roles the console writes. Better Auth stores them in `users.role`. */
export const ADMIN_ROLES = ['admin', 'user'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/** Recorded the first time an env-configured account is promoted. */
export interface AdminConsoleBootstrapRecord {
  at: string;
  userId: string;
}

// ── P2 model service ─────────────────────────────────────────────────────

/** Extra model abilities the console exposes; the model type stays `AiModelType`. */
export const COMPANY_MODEL_CAPABILITIES = ['vision', 'functionCall', 'reasoning'] as const;
export type CompanyModelCapability = (typeof COMPANY_MODEL_CAPABILITIES)[number];

/**
 * One model in the company catalog.
 *
 * `type` is the 9-value `AiModelType` enum; vision understanding is a
 * capability of a chat model, not a type of its own. `source` records whether
 * the row came from a catalog sync or was added by hand, and `removedAt` keeps
 * upstream removals visible instead of deleting the row.
 */
export interface CompanyModel {
  capabilities?: CompanyModelCapability[];
  contextWindowTokens?: number;
  /**
   * Model family the administrator tags when the upstream id does not carry it
   * (e.g. a DeepSeek-family model served by a non-DeepSeek provider): `deepseek`
   * makes the runtime and the model-parameter rules apply DeepSeek-specific
   * optimizations. Mirrors `family` on the model-bank card.
   */
  family?: string;
  /** Request body model id. */
  id: string;
  /**
   * Largest output tokens the model declares. The server runtime reads it to
   * cap a step's default `max_tokens`; mirrors `maxOutput` on the model card.
   */
  maxOutput?: number;
  /** Display name shown to users. */
  name: string;
  /** Whether the model is offered to every user. */
  open: boolean;
  /**
   * Generation parameter schema for `image` / `video` / `text2music` models.
   *
   * A chat model's controls come from `capabilities` and `contextWindowTokens`;
   * a generation model's controls come from this schema, which is what the
   * image / video / music pages read. The console guarantees a value for those
   * three types — models without one fall back to a prompt-only control set.
   * Stored as the schema itself, not a template id: the template only fills
   * this in.
   */
  parameters?: ModelParamsSchema | VideoModelParamsSchema | MusicModelParamsSchema;
  /** Metadata still needs an admin decision (catalog sync default). */
  pending?: boolean;
  /** Set when the upstream catalog no longer lists the model. */
  removedAt?: string;
  /**
   * Card settings the console declares for this model. Only reasoning effort
   * and extend params are editable here: they are the card-level controls a
   * built-in catalog would otherwise supply, and a company model has no
   * built-in card to inherit from. Extend params are the catalog default —
   * a user's own model row, when it declares its own list, still wins.
   */
  settings?: {
    extendParams?: ExtendParamsType[];
    reasoningEffort?: AiModelReasoningEffortSettings;
  };
  source: 'sync' | 'manual';
  type: AiModelType;
}

/**
 * Optional system-task defaults. They apply to every user who has not picked a
 * model themselves (existing, newly registered and SSO-created alike) and to
 * background tasks; a user's own choice always wins (CUST-011).
 */
export interface AdminConsoleAiDefaults {
  /** Model id backing the main tier, plus a new user's first conversation. */
  chat?: string;
  /** Model id backing memory embeddings. */
  embedding?: string;
  /** Model id backing title generation and the other flash-tier tasks. */
  title?: string;
  /** Model id backing acceptance; only a vision-capable model can serve it. */
  verify?: string;
}

/** Result of the last connection test. */
export interface AdminConsoleAiLastTest {
  at: string;
  errorCode?: string;
  latencyMs?: number;
  modelCount?: number;
  ok: boolean;
}

/**
 * Stored API key. `ciphertext` comes from the existing KeyVaults gatekeeper and
 * must never leave the server; read paths return `AdminConsoleAiKeySummary`.
 */
export interface AdminConsoleAiKey {
  ciphertext: string;
  last4: string;
  updatedAt: string;
  updatedBy: string;
}

/** What an admin read may see about the stored key. */
export interface AdminConsoleAiKeySummary {
  last4: string;
  updatedAt: string;
  updatedBy: string;
}

/** Stored `config.ai` shape. */
export interface AdminConsoleAiConfig {
  apiKey: AdminConsoleAiKey | null;
  baseURL: string;
  defaults?: AdminConsoleAiDefaults;
  enabled: boolean;
  lastTest?: AdminConsoleAiLastTest;
  models: CompanyModel[];
}

/**
 * Outcome of one `GET {baseURL}/models` probe (§5.2 / §5.6).
 *
 * `latencyMs` is measured to the response headers (or to the failure), and the
 * error code is a stable `ADMIN_CONSOLE_ERROR` value so the page can localize
 * it instead of rendering an upstream body.
 */
export interface AdminConsoleConnectionTestResult {
  errorCode?: string;
  latencyMs?: number;
  modelCount?: number;
  ok: boolean;
}

/**
 * Diff between the stored catalog and the upstream `/models` list (§5.4).
 *
 * Additions are closed by default (`open: false`, `pending: true`); removals
 * are stamped with `removedAt` and never deleted; `needsReview` lists the ids
 * whose type fell back to the default and need an administrator decision.
 */
export interface AdminConsoleCatalogDiff {
  added: CompanyModel[];
  needsReview: string[];
  /** Rows upstream no longer lists: kept, stamped with `removedAt`. */
  removed: CompanyModel[];
  /** Previously removed rows that upstream lists again. */
  restored: CompanyModel[];
  /** Ids identical on both sides. */
  unchanged: string[];
  /** Rows whose missing metadata was filled from the built-in catalog. */
  updated: CompanyModel[];
}

/** `refreshModelCatalog` result: the diff, plus whether it was written. */
export interface AdminConsoleCatalogSyncResult {
  applied: boolean;
  diff: AdminConsoleCatalogDiff;
  /** Row version after a write; `null` when the settings row is missing. */
  updatedAt: string | null;
  upstreamModelCount: number;
}

// ── CUST-009 unified Labs switch ─────────────────────────────────────────

/**
 * Who owns the lab flags of this deployment.
 *
 * `user` (default) keeps the upstream per-user Labs settings page; `admin`
 * replaces every user's `preference.lab` with this console's flags at read
 * time, so the upstream flag chain (`labPreferSelectors` and the server gates)
 * keeps working without a second feature-flag list.
 */
export type AdminConsoleLabsMode = 'user' | 'admin';

/**
 * Stored `config.labs`. `flags` is sparse: it only carries values that differ
 * from `DEFAULT_PREFERENCE.lab`, so an unset flag means "off" in `admin` mode
 * and never falls back to the user's own preference.
 */
export interface AdminConsoleLabsConfig {
  flags: Record<string, boolean>;
  mode: AdminConsoleLabsMode;
}

/** `config.labs` as returned by the admin endpoints, with the row version. */
export interface AdminConsoleLabsConfigView extends AdminConsoleLabsConfig {
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Write shape; omitted `flags` keeps the stored map. */
export interface AdminConsoleLabsConfigUpdate {
  expectedUpdatedAt?: string;
  flags?: Record<string, boolean>;
  mode: AdminConsoleLabsMode;
}

// ── CUST-030 feature gates ───────────────────────────────────────────────

/**
 * Entry points the console can switch off deployment-wide.
 *
 * Most gates are a VISIBILITY switch, not a permission: when one is closed the
 * nav item / button is not rendered at all, so a normal user never sees a
 * control that would refuse them. Administrators always keep the entry point,
 * and {@link AdminConsoleFeatureGate.excludeUserIds} lists the accounts that
 * keep it too.
 *
 * `ssoAutoProvision` is the one auth gate: it does not hide anything, it blocks
 * the automatic account creation on a first SSO sign-in. It never consults the
 * exception list or the administrator bypass — an account that does not exist
 * yet cannot be on a list, and an administrator already has an account.
 *
 * The list is the single source of truth for validation: the write path
 * rejects a gate id that is not here, and the read path drops one this build
 * no longer knows instead of failing.
 */
export const ADMIN_FEATURE_GATE_IDS = [
  'createAgent',
  'marketplace',
  'subscriptionAccounts',
  'ssoAutoProvision',
] as const;

export type AdminConsoleFeatureGateId = (typeof ADMIN_FEATURE_GATE_IDS)[number];

/**
 * One gate's stored state.
 *
 * `excludeUserIds` holds user ids only — never a name snapshot — so a renamed
 * or deleted account cannot leave stale copy behind. The list is kept while the
 * gate is open; it simply has no effect then.
 */
export interface AdminConsoleFeatureGate {
  enabled: boolean;
  excludeUserIds: string[];
}

/** Stored `config.featureGates`. Sparse: an unmentioned gate is open. */
export interface AdminConsoleFeatureGatesConfig {
  gates: Partial<Record<AdminConsoleFeatureGateId, AdminConsoleFeatureGate>>;
}

/** `config.featureGates` as returned by the admin endpoints, with the row version. */
export interface AdminConsoleFeatureGatesConfigView extends AdminConsoleFeatureGatesConfig {
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * Write shape: the whole gate map is replaced, the same way Labs replaces its
 * flag map. A gate the caller omits is written back as open, so the page must
 * send every row it renders.
 */
export interface AdminConsoleFeatureGatesConfigUpdate {
  expectedUpdatedAt?: string;
  gates: Partial<Record<AdminConsoleFeatureGateId, AdminConsoleFeatureGate>>;
}

/**
 * One gate as a single user sees it (CUST-030).
 *
 * `excepted` says whether THIS user is on the gate's exception list. It is the
 * only thing a user payload may say about that list: the ids themselves are an
 * administrator-only fact and never leave the server.
 */
export interface AdminConsoleFeatureGateVisibility {
  enabled: boolean;
  excepted: boolean;
}

/**
 * Every gate, resolved for one user — the snapshot `getUserState` hands the
 * client so it can hide an entry point without a second round trip.
 *
 * Dense on the wire: every known gate is present, so the client never has to
 * guess what an absent key means. `enabled` stays the RAW switch value — the
 * administrator bypass is applied by the reader
 * (`visible = enabled || isAdmin || excepted`), never folded in here, so the
 * admin console can still show the real state of the switch.
 */
export type AdminConsoleFeatureGatesSnapshot = Record<
  AdminConsoleFeatureGateId,
  AdminConsoleFeatureGateVisibility
>;

/**
 * Every gate open.
 *
 * A deployment that never saved `config.featureGates` behaves exactly as it did
 * before the console existed: nothing is hidden. Reading a missing or malformed
 * row answers this, so an upgrade never removes an entry point on its own.
 */
export const DEFAULT_ADMIN_FEATURE_GATES: AdminConsoleFeatureGatesConfig = {
  gates: {
    createAgent: { enabled: true, excludeUserIds: [] },
    marketplace: { enabled: true, excludeUserIds: [] },
    subscriptionAccounts: { enabled: true, excludeUserIds: [] },
    ssoAutoProvision: { enabled: true, excludeUserIds: [] },
  },
};

/** `config.ai` as returned by the admin endpoints: the key is reduced to last4. */
export interface AdminConsoleAiConfigView {
  apiKey: AdminConsoleAiKeySummary | null;
  baseURL: string;
  defaults?: AdminConsoleAiDefaults;
  enabled: boolean;
  lastTest?: AdminConsoleAiLastTest;
  models: CompanyModel[];
}

/** Read result, including the row version used for optimistic locking. */
export interface AdminConsoleModelServiceConfig {
  config: AdminConsoleAiConfigView;
  /** ISO timestamp of the settings row; `null` when it was never written. */
  updatedAt: string | null;
  updatedBy: string | null;
}

/**
 * Write shape. Omitted fields keep their stored value, so the page can rotate
 * only the key or only the catalog. A supplied `apiKey` is plaintext on the
 * wire, encrypted before it is stored, and never echoed back.
 */
export interface AdminConsoleAiConfigUpdate {
  /** Plaintext key to rotate; omit to keep the stored key. */
  apiKey?: string;
  baseURL?: string;
  defaults?: AdminConsoleAiDefaults;
  enabled: boolean;
  expectedUpdatedAt?: string;
  models?: CompanyModel[];
}

/**
 * The deployment's own home-page recommendation set (`config.taskTemplates`).
 *
 * Field names match `TaskTemplate` from `@lobechat/const` so a stored row flows
 * into the recommendation pipeline unchanged. The enums stay loose here on
 * purpose: `@lobechat/const` depends on this package, so importing it back
 * would close a cycle, and a runtime value from it is unreachable inside the
 * isolated desktop workspace. Strict validation lives in
 * `business-server/src/adminConsole/taskTemplates.ts`, which parses the stored
 * row against those const enums before anyone renders it.
 */
export interface AdminTaskTemplate {
  category: string;
  connectors: AdminTaskTemplateConnector[];
  cronPattern: string;
  description: string;
  icon?: string;
  id: number;
  identifier: string;
  instruction: string;
  interests: string[];
  title: string;
}

export interface AdminTaskTemplateConnector {
  identifier: string;
  required: boolean;
  source: string;
}

export interface AdminTaskTemplateConfig {
  enabled: boolean;
  /** Admin-authored templates, in the order users should see them. */
  items: AdminTaskTemplate[];
}

/** `config.taskTemplates` as the admin page reads it, with the row version. */
export interface AdminConsoleTaskTemplateConfigView extends AdminTaskTemplateConfig {
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Write shape; replaces the whole set, `enabled` decides whether it is used. */
export interface AdminConsoleTaskTemplateConfigUpdate {
  enabled: boolean;
  expectedUpdatedAt?: string;
  /** `id` is omitted (or `0`) on a new row; the server assigns the next one. */
  items: (Omit<AdminTaskTemplate, 'id'> & { id?: number })[];
}

/** Proxy protocols git understands through libcurl. `socks5h` resolves DNS at the proxy. */
export const ADMIN_NETWORK_PROXY_PROTOCOLS = ['socks5h', 'socks5', 'http', 'https'] as const;

export type AdminConsoleNetworkProxyProtocol = (typeof ADMIN_NETWORK_PROXY_PROTOCOLS)[number];

/** Default bypass list: the addresses that must never leave the machine. */
export const ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY = 'localhost,127.0.0.1';

/**
 * Stored credential for the proxy.
 *
 * `ciphertext` is the KeyVaults gatekeeper's AES-256-GCM output over the
 * `{ username, password }` pair and never leaves the server; there is no
 * `last4` beside it, because the username is the half an operator needs to
 * identify the account and neither half is ever shown back.
 */
export interface AdminConsoleNetworkProxyCredential {
  ciphertext: string;
  updatedAt: string;
  updatedBy: string;
}

/** Stored `config.networkProxy` shape. */
export interface AdminConsoleNetworkProxyConfig {
  credential: AdminConsoleNetworkProxyCredential | null;
  enabled: boolean;
  host: string;
  /** Default {@link ADMIN_NETWORK_PROXY_DEFAULT_NO_PROXY}. */
  noProxy: string;
  port: number;
  protocol: AdminConsoleNetworkProxyProtocol;
}

/**
 * What an admin read returns.
 *
 * No `credential` and no password field at all: an admin can tell whether one
 * is configured and when it changed, and cannot read it back. The type is the
 * contract — `toNetworkProxyView` is the only producer and it never copies the
 * ciphertext across.
 */
export interface AdminConsoleNetworkProxyConfigView {
  /** `true` exactly when a credential is stored. */
  credentialConfigured: boolean;
  credentialUpdatedAt: string | null;
  enabled: boolean;
  host: string;
  noProxy: string;
  port: number;
  protocol: AdminConsoleNetworkProxyProtocol;
  /** `null` until the row is first written. */
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Read result with the row version, for the optimistic lock on write. */
export interface AdminConsoleNetworkProxyReadResult {
  config: AdminConsoleNetworkProxyConfigView;
}

/**
 * Write shape.
 *
 * `password` is plaintext on the wire only; the server encrypts it with the
 * KeyVaults gatekeeper and echoes nothing back. Omitting it keeps the stored
 * pair, `clearCredential` drops it, and `username` travels only together with
 * a new password because the two halves are stored as one secret.
 */
export interface AdminConsoleNetworkProxyConfigUpdate {
  clearCredential?: boolean;
  enabled: boolean;
  expectedUpdatedAt?: string;
  host: string;
  noProxy?: string;
  password?: string;
  port: number;
  protocol: AdminConsoleNetworkProxyProtocol;
  username?: string;
}

/** Everything a probe needs; every field falls back to the stored config. */
export interface AdminConsoleNetworkProxyTestInput {
  host?: string;
  password?: string;
  port?: number;
  protocol?: AdminConsoleNetworkProxyProtocol;
  username?: string;
}

/**
 * Outcome of one real probe through the proxy.
 *
 * `error` is a short, human-readable reason with no credential in it. A failed
 * probe never blocks a save: the proxy is often only reachable from inside a
 * VPN, while git itself may reach it from the execution plane.
 */
export interface AdminConsoleNetworkProxyTestResult {
  error?: string;
  latencyMs: number;
  ok: boolean;
}

// ── IM gateway service token ─────────────────────────────────────────────

/**
 * Stored `config.imGateway` shape.
 *
 * `token` is the shared secret the Yufeng IM server sends as
 * `Authorization: Bearer <token>` on its OpenAPI calls. `callback` is where the
 * Hub POSTs run-end events back to the IM server (see `imCallback.ts`). Both
 * live in the settings jsonb (zero migration); neither plaintext is ever read
 * back by the admin API.
 */
export interface AdminConsoleImGatewayConfig {
  callback?: AdminConsoleImGatewayCallbackConfig;
  token?: string;
}

/** Stored callback slice: the IM-provided receiver URL and its signing key. */
export interface AdminConsoleImGatewayCallbackConfig {
  keyId?: string;
  secret?: string;
  url?: string;
}

/** What the admin read returns: never the token, only its last-4 mask. */
export interface AdminConsoleImGatewayStatus {
  configured: boolean;
  maskedToken: string | null;
}

/** What the callback card reads: the config (secret masked) and the last delivery. */
export interface AdminConsoleImGatewayCallbackStatus {
  configured: boolean;
  keyId: string | null;
  lastDelivery: AdminConsoleImGatewayCallbackDelivery | null;
  maskedSecret: string | null;
  url: string | null;
}

/**
 * The newest outbox row, as the "最近投递" line of the callback card needs it.
 * `attempts` counts deliveries already tried (0 while the event has not been
 * posted once).
 */
export interface AdminConsoleImGatewayCallbackDelivery {
  attempts: number;
  /** `true`/`false` when the last HTTP 200 ack carried `duplicate`; null otherwise. */
  duplicate: boolean | null;
  durationMs: number | null;
  /** The receiver's error code (`invalid_signature`, `task_pending`, …) or `network_error`. */
  errorCode: string | null;
  httpStatus: number | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  state: ImCallbackState;
}

/** What saving the callback card writes; an omitted `secret` keeps the stored one. */
export interface AdminConsoleImGatewayCallbackInput {
  keyId: string;
  secret?: string;
  url: string;
}

/**
 * One-time result of `generate`. `token` is the only plaintext the server ever
 * returns; `maskedToken` lets the page paint the configured state immediately
 * without a second round trip.
 */
export interface AdminConsoleImGatewayGenerated {
  maskedToken: string;
  token: string;
}

export interface AdminConsoleSettingsConfig {
  ai?: AdminConsoleAiConfig;
  /** Set once `ADMIN_CONSOLE_BOOTSTRAP_*` promoted an account. */
  bootstrap?: AdminConsoleBootstrapRecord;
  /** CUST-030: deployment-wide entry-point switches. */
  featureGates?: AdminConsoleFeatureGatesConfig;
  /** IM gateway shared secret the Yufeng IM server calls OpenAPI with. */
  imGateway?: AdminConsoleImGatewayConfig;
  /** CUST-009: deployment-wide Labs switch. */
  labs?: AdminConsoleLabsConfig;
  /** CUST-026: the one git exit every GitHub operation goes through. */
  networkProxy?: AdminConsoleNetworkProxyConfig;
  /** Home-page recommendation set; unset means "use Market". */
  taskTemplates?: AdminTaskTemplateConfig;
}

export type AdminConsoleUserStatus = 'active' | 'banned';

export interface AdminUserSummary {
  avatar: string | null;
  banned: boolean;
  createdAt: Date;
  email: string | null;
  fullName: string | null;
  id: string;
  lastActiveAt: Date;
  role: AdminRole;
  username: string | null;
}

export interface AdminUserDetail extends AdminUserSummary {
  banExpires: Date | null;
  banReason: string | null;
  emailVerified: boolean;
}

export interface AdminWorkspaceListItem {
  createdAt: Date;
  deviceCount: number;
  id: string;
  memberCount: number;
  name: string;
  ownerEmail: string | null;
  ownerId: string;
  ownerUsername: string | null;
  slug: string;
}

export interface AdminWorkspaceListResult {
  items: AdminWorkspaceListItem[];
  page: number;
  pageSize: number;
  total: number;
}

export interface AdminWorkspaceMember {
  avatar: string | null;
  email: string | null;
  fullName: string | null;
  joinedAt: Date | null;
  role: 'admin' | 'member' | 'owner';
  userId: string;
  username: string | null;
}

/**
 * A platform account the admin console can add to a workspace. The member
 * picker searches across these; it carries the avatar so a row reads as a
 * person, not as an identity string.
 */
export interface AdminWorkspaceMemberCandidate {
  avatar: string | null;
  email: string | null;
  fullName: string | null;
  userId: string;
  username: string | null;
}

export interface AdminUserListParams {
  page?: number;
  pageSize?: number;
  /** Search across email, username, and display name. */
  q?: string;
  /** `all` (default) or a concrete role. */
  role?: 'admin' | 'user';
  status?: 'active' | 'banned';
}

export interface AdminUserListResult {
  items: AdminUserSummary[];
  page: number;
  pageSize: number;
  total: number;
}

/** Outcome of a physical account deletion (CUST-008 P1). */
export interface AdminUserDeleteResult {
  /** `files` rows the account owned when it was deleted. */
  deletedFiles: number;
  /** Stored objects reclaimed from the file storage backend. */
  removedObjects: number;
}

/**
 * Why one row of a bulk action was left untouched. The page renders copy from
 * the code, never from a server error string. `UNKNOWN` is the honest answer
 * for a failure that has no stable code yet; it is logged server-side.
 */
export type AdminUserBulkSkipCode =
  | 'ADMIN_PROTECTED'
  | 'AGENT_TRANSFER_PENDING'
  | 'LAST_ADMIN'
  | 'NOT_FOUND'
  | 'SELF_LOCKOUT'
  | 'UNKNOWN';

/**
 * Bulk ban / delete run row by row, never as one transaction, so a partial
 * success is the expected outcome: `succeeded` holds the ids that went through
 * and `skipped` holds the rest with their reason.
 */
export interface AdminUserBulkResult {
  skipped: { code: AdminUserBulkSkipCode; userId: string }[];
  succeeded: string[];
}

export interface AdminWhoamiResult {
  /** Whether the env allow-list could promote this account at all. */
  bootstrapConfigured: boolean;
  /** Whether this account is (now) eligible for lazy promotion. */
  canBootstrap: boolean;
  isAdmin: boolean;
  role: AdminRole;
}

/** Error messages the frontend matches on instead of parsing localized text. */
export const ADMIN_CONSOLE_ERROR = {
  adminRequired: 'ADMIN_REQUIRED',
  /** A deletion target still carries the admin role (demote it first). */
  adminProtected: 'ADMIN_PROTECTED',
  /** A pending agent transfer must drain before the account can be deleted. */
  agentTransferPending: 'AGENT_TRANSFER_PENDING',
  configConflict: 'CONFIG_CONFLICT',
  duplicateModelId: 'DUPLICATE_MODEL_ID',
  invalidApiKey: 'INVALID_API_KEY',
  invalidBaseUrl: 'INVALID_BASE_URL',
  invalidDefaultModel: 'INVALID_DEFAULT_MODEL',
  /** CUST-030: a gate map with an unknown gate id or a malformed user id list. */
  invalidFeatureGatesConfig: 'INVALID_FEATURE_GATES_CONFIG',
  /** CUST-037: callback URL / key id / secret failed the protocol's validation. */
  invalidImCallbackConfig: 'INVALID_IM_CALLBACK_CONFIG',
  invalidLabsConfig: 'INVALID_LABS_CONFIG',
  invalidModel: 'INVALID_MODEL',
  /** A stored template set that no longer validates; the page must be re-saved. */
  invalidStoredTaskTemplates: 'INVALID_STORED_TASK_TEMPLATES',
  /** A template row failed validation (shape, enum, length, connector). */
  invalidTaskTemplate: 'INVALID_TASK_TEMPLATE',
  /** `cronPattern` outside what the task scheduler can fire. */
  invalidTaskTemplateCron: 'INVALID_TASK_TEMPLATE_CRON',
  /** A connector whose `identifier` is not a known lobehub / composio id. */
  invalidTaskTemplateConnector: 'INVALID_TASK_TEMPLATE_CONNECTOR',
  /** Two rows share one id. */
  duplicateTaskTemplateId: 'DUPLICATE_TASK_TEMPLATE_ID',
  /** Two rows share one `identifier`. */
  duplicateTaskTemplateIdentifier: 'DUPLICATE_TASK_TEMPLATE_IDENTIFIER',
  /** `parameters` is missing, malformed, or on a type that has no parameter schema. */
  invalidModelParameters: 'INVALID_MODEL_PARAMETERS',
  invalidModelType: 'INVALID_MODEL_TYPE',
  /** CUST-026: proxy host / port / protocol failed validation. */
  invalidNetworkProxyAddress: 'INVALID_NETWORK_PROXY_ADDRESS',
  /** CUST-026: a username or a password arrived without its other half. */
  invalidNetworkProxyCredential: 'INVALID_NETWORK_PROXY_CREDENTIAL',
  lastAdmin: 'LAST_ADMIN',
  /** The target account does not exist (member picker resolution). */
  userNotFound: 'USER_NOT_FOUND',
  /** The target is already an active member of the workspace. */
  alreadyMember: 'ALREADY_A_MEMBER',
  /** The target is not an active member of the workspace. */
  memberNotFound: 'MEMBER_NOT_FOUND',
  /** The workspace itself does not exist. */
  workspaceNotFound: 'WORKSPACE_NOT_FOUND',
  /**
   * Deleting a workspace whose execution environments still reference it. The
   * FK is `restrict`, so the row cannot go before its builds do.
   */
  workspaceHasEnvironments: 'WORKSPACE_HAS_ENVIRONMENTS',
  /** Deleting a workspace that still owes a pending agent transfer. */
  agentTransferPendingOwnerDelete: 'AGENT_TRANSFER_PENDING_OWNER_DELETE',
  /** The workspace owner is billing-bound and read-only in the console. */
  ownerImmutable: 'OWNER_ROLE_IMMUTABLE',
  ownerCannotBeRemoved: 'OWNER_CANNOT_BE_REMOVED',
  providerAuthFailed: 'PROVIDER_AUTH_FAILED',
  providerHttpError: 'PROVIDER_HTTP_ERROR',
  providerInvalidResponse: 'PROVIDER_INVALID_RESPONSE',
  providerNotConfigured: 'PROVIDER_NOT_CONFIGURED',
  providerTimeout: 'PROVIDER_TIMEOUT',
  providerUnreachable: 'PROVIDER_UNREACHABLE',
  selfLockout: 'SELF_LOCKOUT',
} as const;

// ── CUST-010 cross-user device overview (read-only) ──────────────────────
//
// The console lists every device row in the deployment — personal devices of
// every user plus every workspace enrollment, including other members'
// `private` rows — because an administrator's job is machine inventory, not
// per-user self-service. The device layer itself is upstream-owned and stays
// untouched: these types are a read-only projection of `devices` decorated
// with owner / workspace display info, and they are the single place that
// encodes what an admin read is allowed to see (see `AdminDeviceDetail`).

/** Which principal owns a device row (`devices.workspace_id` is null or not). */
export type AdminDeviceScope = 'personal' | 'workspace';

/**
 * `scope` filter of the admin list.
 *
 * `personal` / `workspace` keep their member-level meaning (the group has at
 * least one such member). `multi` is the group-level addition: both kinds in one
 * group — "this machine is registered personally AND enrolled into at least one
 * workspace". It never appears on a row, only in the filter.
 */
export type AdminDeviceScopeFilter = AdminDeviceScope | 'multi';

/**
 * Row address of one device, used by every admin detail read.
 *
 * `ownerId` / `workspaceId` only disambiguate WHICH row is addressed — the read
 * principal is derived from that row on the server, never from this input.
 */
export interface AdminDeviceTarget {
  deviceId: string;
  ownerId?: string | null;
  workspaceId?: string | null;
}

/**
 * Three-state presence. `unknown` is a first-class answer, not a synonym for
 * `offline`: it means the gateway was not configured or the probe failed, and
 * the page must render it as "unknown" rather than inventing an offline state.
 */
export type AdminDeviceOnlineState = 'online' | 'offline' | 'unknown';

/**
 * Visibility of a WORKSPACE-scoped device (upstream `DeviceVisibility`).
 * Personal devices have no visibility dimension: they are implicitly private
 * to their owner, so a personal row carries `null`.
 */
export type AdminDeviceVisibility = 'private' | 'public';

/** Owner display info, resolved server-side so the list needs one round-trip. */
export interface AdminDeviceOwner {
  avatar: string | null;
  email?: string | null;
  fullName: string | null;
  userId: string;
  username: string | null;
}

/**
 * Workspace a device is enrolled into, or `null` for a personal device.
 *
 * `name`/`slug` are display-only joins; the identity of the row is
 * (`workspaceId`, `deviceId`), never the name.
 */
export type AdminDeviceWorkspace = {
  name: string;
  slug?: string;
  workspaceId: string;
} | null;

/** One live gateway connection, reduced to the two fields the console shows. */
export interface AdminDeviceChannel {
  /** Gateway channel label; `null` on legacy gateways that omit it. */
  channel: string | null;
  connectedAt: Date;
}

/**
 * One row of the admin device list — the whole deployment, any owner.
 *
 * Presence is `AdminDeviceOnlineState`, never a boolean: the page must be able
 * to say "unknown" when the device gateway is unreachable.
 *
 * This is the DETAIL shape only. The list returns {@link AdminDeviceGroup}:
 * one machine (as seen by its owner) may hold several rows, and the console
 * groups them (CUST-010, ADMIN_CONSOLE_DESIGN.md §17.11).
 */
export interface AdminDeviceSummary {
  /** CPU architecture as reported by the client; `null` on rows that predate it. */
  architecture: string | null;
  /** Live gateway channels at read time; `0` for offline and unknown rows. */
  channelCount: number;
  deviceId: string;
  firstSeenAt: Date;
  friendlyName: string | null;
  hostname: string | null;
  /** `'machine-id'`, `'fallback'` or the managed-cloud value. */
  identitySource: string;
  lastSeenAt: Date;
  online: AdminDeviceOnlineState;
  owner: AdminDeviceOwner;
  platform: string | null;
  scope: AdminDeviceScope;
  /**
   * Workspace rows only: the personal deviceId this enrollment was shared
   * from (`devices.shared_from_device_id`). `null` for personal rows and for
   * machines enrolled directly with `lh connect --workspace`.
   */
  sharedFromDeviceId: string | null;
  /** `null` for personal rows — they are private to their owner by definition. */
  visibility: AdminDeviceVisibility | null;
  /** `null` for personal devices. */
  workspace: AdminDeviceWorkspace;
}

/**
 * One underlying registration row inside a {@link AdminDeviceGroup}.
 *
 * Same machine, different principals: the personal row of the owner and every
 * workspace enrollment of that machine. `workspaceId === null` marks the
 * personal member. `ownerId` is the row's own `user_id`, which for a workspace
 * row is the member who first enrolled it — it addresses the detail read, it is
 * never a grouping key.
 *
 * `members` is the ONLY place a raw `deviceId` appears in the grouped list, and
 * it is exactly what `getDevice` needs: `(deviceId, ownerId?, workspaceId?)`.
 */
export interface AdminDeviceGroupMember {
  /** CPU architecture of this row; `null` on rows that predate it. */
  architecture: string | null;
  /** Live gateway channels of this row; `0` for offline and unknown rows. */
  channelCount: number;
  deviceId: string;
  firstSeenAt: Date;
  friendlyName: string | null;
  hostname: string | null;
  /** `'machine-id'`, `'fallback'` or the managed-cloud value. */
  identitySource: string;
  lastSeenAt: Date;
  online: AdminDeviceOnlineState;
  /**
   * Display info of this row's `user_id`, resolved server-side so a grouped row
   * can name its owner without a second round-trip. Display only: the row is
   * still addressed by `(ownerId | workspaceId, deviceId)`, never by a name.
   */
  ownerAvatar?: string | null;
  ownerEmail?: string | null;
  ownerFullName?: string | null;
  /** `user_id` of this row — the detail read needs it for a personal member. */
  ownerId: string;
  ownerUsername?: string | null;
  /** Reported OS of this row; `null` on rows that predate it. */
  platform: string | null;
  scope: AdminDeviceScope;
  /**
   * Deliberately absent: `shared_from_device_id` is grouping input, not output.
   * Exposing it would leak the personal `deviceId` of another row (including a
   * dangling share origin whose source row no longer exists), and the console
   * never needs it — {@link AdminDeviceGroup.groupKind} already says whether a
   * group was formed through a share link.
   */
  /** `null` for personal members — they have no visibility dimension. */
  visibility: AdminDeviceVisibility | null;
  /** `null` for the personal member. */
  workspaceId: string | null;
  workspaceName: string | null;
}

/**
 * One machine as its owner sees it — the unit the admin list lists.
 *
 * Grouping key (server-side, never returned in this form):
 * `'u:' || user_id || ':' || COALESCE(owner_personal_device_id, device_id)`.
 * It merges the owner's personal row with every workspace enrollment of the
 * same machine, and it never merges across owners: the personal `deviceId`
 * mixes in `userId`, so two accounts registering the same physical machine
 * yield two different keys and therefore two groups.
 *
 * Presence and platform are aggregated over the members (CUST-010 §17.11):
 * any member `online` → `online`; else any `unknown` → `unknown`; else
 * `offline`. `unknown` is never folded into `offline`.
 */
export interface AdminDeviceGroup {
  /** Dominant value: the `lastSeenAt`-newest member's. */
  architecture: string | null;
  /** `true` when members report ≥2 distinct non-null architectures. */
  architectureMixed: boolean;
  /** Sum over members: two pools hold two gateway connections. */
  channelCount: number;
  firstSeenAt: Date;
  /** Newest non-empty `friendlyName`, else newest non-empty `hostname`. */
  friendlyName: string | null;
  /**
   * Opaque group handle: `'g:' + sha256(group_key | PEPPER).slice(0, 24)`.
   * Not reversible, not queryable, and rejected by every read that expects a
   * row address — `getDevice` only accepts a real `deviceId`.
   */
  groupKey: string;
  /**
   * `'owner-machine'` (grouped through `owner_personal_device_id`),
   * `'share-link'` (grouped through a share origin), `'managed'` (managed cloud
   * device, never merged) or `'singleton'` (one row, no second identity yet).
   */
  groupKind: 'managed' | 'owner-machine' | 'share-link' | 'singleton';
  hostname: string | null;
  lastSeenAt: Date;
  /** True member count, even when `members` is truncated. */
  memberCount: number;
  /** At most `ADMIN_DEVICE_GROUP_MEMBER_CAP` members; the whole group otherwise. */
  members: AdminDeviceGroupMember[];
  /** `true` when `memberCount > members.length`. */
  membersTruncated: boolean;
  /** Shorthand for `scopes.length === 2` — personal AND workspace members. */
  multiScope: boolean;
  online: AdminDeviceOnlineState;
  /** Dominant value: the `lastSeenAt`-newest member's. */
  platform: string | null;
  /** `true` when members report ≥2 distinct non-null platforms. */
  platformMixed: boolean;
  /** Distinct scopes present, sorted: `['personal','workspace']` or one of them. */
  scopes: AdminDeviceScope[];
}

/**
 * Device detail, with the admin privacy boundary fixed at the type level.
 *
 * The boundary is intentionally asymmetric:
 * - The LIST (`AdminDeviceSummary`) carries no filesystem path and no raw
 *   metadata: browsing the whole deployment must not sweep every owner's paths
 *   into one response.
 * - The DETAIL (`AdminDeviceDetail`) DOES carry `defaultCwd` and `workingDirs`,
 *   because the console detail page mirrors `/settings/devices/:id`: an
 *   administrator sees what the owner sees, including the directories work
 *   runs in. This supersedes the original CUST-010 "read-only ledger, paths
 *   never leave the database" rule (see CUSTOMIZATIONS.md).
 *
 * `devices.metadata` is never returned wholesale. The detail exposes only the
 * version keys listed in {@link ADMIN_DEVICE_DETAIL_METADATA_KEYS} and a boolean
 * derived from the `terminal` capability; unknown metadata stays private.
 */
export interface AdminDeviceDetail extends AdminDeviceSummary {
  /** `metadata.appVersion` of the last connect; absent for CLI/ghost rows. */
  appVersion?: string;
  /** Most recent owner-scope gateway channels; empty when unreachable/offline. */
  channels: AdminDeviceChannel[];
  /** `metadata.cliVersion` of the last connect; absent for desktop rows. */
  cliVersion?: string;
  /** Default working directory of the machine's last connect; `null` when unset. */
  defaultCwd: string | null;
  /** Whether the device carries a fixed agent binding (never the binding itself). */
  hasFixedAgentBinding?: boolean;
  /** Managed cloud devices only; absent for regular machines. */
  managedPhase?: ManagedDevicePhase;
  /** Whether an online desktop client advertises PTY support. */
  terminalSupported: boolean;
  /** Directories work may run in, most recent first (detail reads only). */
  workingDirs: WorkingDirEntry[];
}

/** Version metadata keys the detail projects; PTY support is exposed separately as a boolean. */
export const ADMIN_DEVICE_DETAIL_METADATA_KEYS = ['appVersion', 'cliVersion'] as const;

export type AdminDeviceDetailMetadataKey = (typeof ADMIN_DEVICE_DETAIL_METADATA_KEYS)[number];

/** Hard cap for {@link AdminDeviceListParams.pageSize}; the server clamps to it. */
export const ADMIN_DEVICE_MAX_PAGE_SIZE = 100;

/**
 * Most members returned per group; beyond it `membersTruncated` is set and
 * `memberCount` keeps the real value. Existing deployments hold a handful of
 * rows per machine, so this only bounds a pathological fan-out.
 */
export const ADMIN_DEVICE_GROUP_MEMBER_CAP = 50;

/**
 * Most gateway principals one read probes; members beyond it stay `unknown`
 * rather than being wrongly reported `offline`.
 */
export const ADMIN_DEVICE_GROUP_PROBE_PRINCIPAL_CAP = 50;

/** Admin list query. Every filter is optional and ANDed. */
export interface AdminDeviceListParams {
  online?: AdminDeviceOnlineState;
  page?: number;
  /** Groups per page, clamped to {@link ADMIN_DEVICE_MAX_PAGE_SIZE}. */
  pageSize?: number;
  /** Exact match on the reported platform (`darwin` / `win32` / `linux`). */
  platform?: string;
  /**
   * Search across the members: friendly name, hostname, owner username /
   * full name / email and workspace name. A hit pulls its whole group in.
   */
  q?: string;
  /**
   * `personal` / `workspace` match a group holding at least one such member;
   * `multi` matches a group holding both kinds.
   */
  scope?: AdminDeviceScopeFilter;
  /**
   * Workspace members only. Personal members carry no visibility, so setting
   * this narrows the result to groups with a workspace member of that
   * visibility.
   */
  visibility?: AdminDeviceVisibility;
  workspaceId?: string;
}

/** Presence tally of the returned groups, one count per group. */
export interface AdminDeviceOnlineStats {
  offline: number;
  online: number;
  unknown: number;
}

export interface AdminDeviceListResult {
  items: AdminDeviceGroup[];
  /** Number of underlying registration rows behind `items`, diagnostics only. */
  memberTotal: number;
  onlineStats: AdminDeviceOnlineStats;
  page: number;
  pageSize: number;
  /**
   * Number of GROUPS matching the filters — the machine count, not the row
   * count. Unaffected by the post-SQL `online` filter, so a page may come back
   * short (ADMIN_CONSOLE_DESIGN.md §17.8).
   */
  total: number;
}

/**
 * Header counters for the overview page; independent of the current filter.
 *
 * Counted in machines (groups), matching the list. `total` is the machine
 * count, `personal` / `workspace` count machines holding such a member, so
 * `personal + workspace` may exceed `total` — `multiScope` is the overlap and
 * is what explains the difference to the reader.
 */
export interface AdminDeviceStats {
  /** Groups whose newest member was seen inside the last 7 days. */
  activeLast7d: number;
  /**
   * Machines per dominant platform. A machine registered as both `darwin` and
   * `linux` counts once, under its newest member's platform.
   */
  byPlatform: Record<string, number>;
  /** Machines with at least one personal member. */
  multiScope: number;
  personal: number;
  /** Underlying registration rows; diagnostics only, never shown as a device count. */
  rowTotal: number;
  /** Machines (groups), not rows. */
  total: number;
  /** Machines with at least one workspace member. */
  workspace: number;
  /** Distinct workspaces with at least one enrolled device. */
  workspaceCount: number;
}

// ── Remote channel maintenance (owner-relayed writes) ─────────────────────
//
// `/settings/devices/:id` drives the app/CLI update RPCs as the caller. The
// console drives the same RPCs on someone else's machine, acting for the row's
// OWNER; the results keep the personal shapes (`DeviceAppUpdateStateResult`,
// `DeviceAppUpdateInstallResult`, `DeviceCliUpdateStateResult` in `./device`),
// so the console can render them with the personal components.

/**
 * Input of `restartDeviceCli`: the row address plus the device's own
 * idempotency key.
 *
 * `requestId` is minted per attempt — the device deduplicates a retry of an
 * ambiguous request with it — and `update` asks it to upgrade before
 * restarting. Both are the personal route's parameters, unchanged.
 */
export interface AdminDeviceCliRestartInput extends AdminDeviceTarget {
  requestId: string;
  update: boolean;
}
