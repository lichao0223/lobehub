import { z } from 'zod';

import type { TfsClient } from './client';
import { tfsSegment } from './workItemGuard';
import type { TfsWorkItemsService, TfsWorkItemTypeFieldMetadata } from './workItems';

/**
 * What a caller may ask for. Only project, type and title are unconditional;
 * every other field comes from the target type's metadata as a referenceName
 * key in `fields`.
 */
export interface TfsCreateWorkItemInput {
  /** Field values keyed by TFS referenceName, e.g. `System.Description`. */
  fields?: Record<string, unknown>;
  parentId?: number;
  project: string;
  title: string;
  type: string;
}

/** One field the creation cannot proceed without, with where a real value may come from. */
export interface TfsRequiredField {
  /** Real picklist values TFS accepts for this field, when it declares any. */
  allowedValues?: string[];
  /** A default TFS itself declares for this field; the caller may adopt it as-is. */
  defaultValue?: unknown;
  field: string;
  hint: string;
  label: string;
}

/** A field prefilled from TFS's own declared default; reported so the caller can review or change it. */
export interface TfsDefaultedField {
  field: string;
  label: string;
  value: unknown;
}

export interface TfsCreatedWorkItem {
  /** Fields filled from TFS's own declared defaults instead of the caller. */
  defaulted: string[];
  id: number;
  /** Fields filled from the parent item instead of the caller. */
  inherited: string[];
  /** Exactly what went into the patch, in order — report this verbatim. */
  submitted: { field: string; value: unknown }[];
  url: string;
}

export type TfsCreateOutcome =
  { created: TfsCreatedWorkItem } | { defaulted: TfsDefaultedField[]; missing: TfsRequiredField[] };

/** The parent fields worth inheriting; also the field list requested from TFS. */
const INHERITED_FIELDS = [
  'Microsoft.VSTS.Scheduling.TargetDate',
  'System.AreaPath',
  'System.AssignedTo',
  'System.IterationPath',
] as const;

/**
 * TFS owns these fields: the project's process template computes them and a
 * create call must not supply or demand them. `System.Title` is reserved for
 * the `title` argument instead.
 */
const READ_ONLY_FIELDS = new Set([
  'System.AreaId',
  'System.AuthorizedAs',
  'System.AuthorizedDate',
  'System.AttachedFileCount',
  'System.BoardColumn',
  'System.BoardColumnDone',
  'System.BoardLane',
  'System.ChangedBy',
  'System.ChangedDate',
  'System.CommentCount',
  'System.CreatedBy',
  'System.CreatedDate',
  'System.ExternalLinkCount',
  'System.History',
  'System.HyperLinkCount',
  'System.Id',
  'System.IterationId',
  'System.NodeName',
  'System.Parent',
  'System.RelatedLinkCount',
  'System.Rev',
  'System.RevisedDate',
  'System.State',
  'System.TeamProject',
  'System.Watermark',
  'System.WorkItemType',
]);

/** A TFS referenceName made of dot-separated identifier segments; never a JSON Pointer. */
const REFERENCE_NAME = /^[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_TITLE_LENGTH = 255;
const MAX_FIELD_STRING_LENGTH = 32_000;

const isSafeReferenceName = (name: string) =>
  REFERENCE_NAME.test(name) && !FORBIDDEN_KEYS.has(name);

const isProtectedField = (name: string) => name === 'System.Title' || READ_ONLY_FIELDS.has(name);

const bad = (message: string) => new Error(`TFS_INVALID_INPUT: ${message}`);

const hasUnsafeControlCharacter = (value: string) =>
  [...value].some((char) => {
    const code = char.codePointAt(0)!;
    return code < 32 && char !== '\n' && char !== '\r' && char !== '\t';
  });

const textValue = (field: string, value: unknown, max: number): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw bad(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) throw bad(`${field} is too long`);
  if (hasUnsafeControlCharacter(trimmed)) throw bad(`${field} carries control characters`);
  return trimmed;
};

const normalizeFields = (raw: unknown): Map<string, unknown> => {
  if (raw === undefined) return new Map();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw bad('`fields` must be an object keyed by TFS referenceName');
  }

  const values = new Map<string, unknown>();
  for (const [referenceName, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isSafeReferenceName(referenceName)) {
      throw bad(`invalid field referenceName: ${referenceName}`);
    }
    if (isProtectedField(referenceName)) {
      throw bad(`${referenceName} is server-managed and cannot be supplied in fields`);
    }
    if (value === undefined) continue;
    if (typeof value === 'string') {
      const text = textValue(referenceName, value, MAX_FIELD_STRING_LENGTH);
      if (text !== undefined) values.set(referenceName, text);
      continue;
    }
    if (typeof value === 'boolean') {
      values.set(referenceName, value);
      continue;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw bad(`${referenceName} must be a finite number`);
      values.set(referenceName, value);
      continue;
    }
    throw bad(`${referenceName} must be a string, finite number or boolean`);
  }
  return values;
};

/** Identity fields are normalised to `{ displayName, uniqueName }`; TFS wants `Name <DOMAIN\name>`. */
const asIdentity = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value.trim() || undefined;
  if (!value || typeof value !== 'object') return undefined;
  const { displayName, uniqueName } = value as Record<string, unknown>;
  const name = typeof displayName === 'string' ? displayName.trim() : '';
  const unique = typeof uniqueName === 'string' ? uniqueName.trim() : '';
  if (name && unique && name !== unique) return `${name} <${unique}>`;
  return name || unique || undefined;
};

const defaultHint = (referenceName: string) =>
  (INHERITED_FIELDS as readonly string[]).includes(referenceName)
    ? '可由父项继承（传 parentId），或由用户提供真实值。'
    : '向用户确认该字段的真实值。';

/** TFS sends null for "no default" and blank for "empty default": both mean absent here. */
const meaningfulDefault = (value: unknown) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
};

/** TFS's own default, usable only where the field is still unset and not server-managed. */
const tfsDefaultOf = (field: TfsWorkItemTypeFieldMetadata) => {
  if (!field.alwaysRequired || isProtectedField(field.referenceName)) return undefined;
  return meaningfulDefault(field.defaultValue);
};

const patchResult = z.object({ id: z.number(), rev: z.number().optional() });

/**
 * Creates one work item over JSON Patch. The type's own field metadata decides
 * which fields are required and which referenceNames may be submitted; a
 * missing metadata answer or a failed read stops the call before anything is
 * inherited or written.
 */
export class TfsWorkItemCreateService {
  constructor(
    private client: TfsClient,
    private workItems: TfsWorkItemsService,
  ) {}

  /** Browser link a person can open; the collection URL carries no credentials. */
  url(project: string, id: number) {
    return `${this.client.collection}/${encodeURIComponent(project)}/_workitems/edit/${id}`;
  }

  async create(input: TfsCreateWorkItemInput): Promise<TfsCreateOutcome> {
    const project = tfsSegment.parse(input?.project ?? '');
    const type = tfsSegment.parse(input?.type ?? '');
    const title = textValue('title', input?.title, MAX_TITLE_LENGTH);
    if (!title) throw bad('title is required');
    const parentId = input.parentId;
    if (parentId !== undefined && !(Number.isInteger(parentId) && parentId > 0))
      throw bad('parentId must be a positive work item id');

    const callerFields = normalizeFields(input.fields);

    // The type metadata is the only source of truth for required fields. Never
    // read a failure or an empty field list as "nothing is required".
    const { items } = await this.workItems.types(project, type);
    const metadataFields = items[0]?.fields ?? [];
    if (metadataFields.length === 0) throw new Error('TFS_METADATA_UNAVAILABLE');
    const available = new Set(metadataFields.map((field) => field.referenceName));

    for (const referenceName of callerFields.keys()) {
      if (!available.has(referenceName)) {
        throw bad(`${referenceName} is not defined for ${project}/${type}`);
      }
    }

    const values = new Map<string, unknown>([['System.Title', title]]);
    for (const [referenceName, value] of callerFields) values.set(referenceName, value);

    const inherited = parentId ? await this.inherit(parentId, values, available) : [];

    // TFS's own declared defaults are a fact, not a guess; they still get reported separately.
    const defaulted: TfsDefaultedField[] = [];
    for (const field of metadataFields) {
      if (values.has(field.referenceName)) continue;
      const value = tfsDefaultOf(field);
      if (value === undefined) continue;
      values.set(field.referenceName, value);
      defaulted.push({
        field: field.referenceName,
        label: field.name?.trim() || field.referenceName,
        value,
      });
    }

    const gaps = metadataFields.filter(
      (field) =>
        field.alwaysRequired &&
        !isProtectedField(field.referenceName) &&
        !values.has(field.referenceName),
    );
    if (gaps.length > 0) {
      // One bulk read for every gap at once; per-field reads cost seconds each. A failed
      // read still leaves the gap list usable, just without picklists.
      const choices = await this.workItems
        .fieldChoices(
          project,
          type,
          gaps.map((field) => field.referenceName),
        )
        .catch(() => []);
      const choiceOf = new Map(choices.map((field) => [field.referenceName, field]));
      return {
        defaulted,
        missing: gaps.map((field) => {
          const choice = choiceOf.get(field.referenceName);
          const allowedValues = choice?.allowedValues ?? field.allowedValues;
          const defaultValue = meaningfulDefault(choice?.defaultValue ?? field.defaultValue);
          return {
            ...(allowedValues?.length && { allowedValues }),
            ...(defaultValue !== undefined && { defaultValue }),
            field: field.referenceName,
            hint: field.helpText?.trim() || defaultHint(field.referenceName),
            label: field.name?.trim() || field.referenceName,
          };
        }),
      };
    }

    const submitted = [...values.entries()];
    for (const [referenceName] of submitted) {
      if (!isSafeReferenceName(referenceName)) {
        throw bad(`invalid field referenceName: ${referenceName}`);
      }
    }

    const parentLink = parentId && {
      rel: 'System.LinkTypes.Hierarchy-Reverse',
      url: `${this.client.collection}/_apis/wit/workItems/${parentId}`,
    };
    const { id } = await this.client.write(
      `/${encodeURIComponent(project)}/_apis/wit/workitems/$${encodeURIComponent(type)}`,
      patchResult,
      [
        ...submitted.map(([field, value]) => ({
          op: 'add' as const,
          path: `/fields/${field}`,
          value,
        })),
        ...(parentLink ? [{ op: 'add' as const, path: '/relations/-', value: parentLink }] : []),
      ],
      'application/json-patch+json',
    );
    return {
      created: {
        defaulted: defaulted.map(({ field }) => field),
        id,
        inherited,
        submitted: [
          ...submitted.map(([field, value]) => ({ field, value })),
          ...(parentLink ? [{ field: '/relations/-', value: parentLink }] : []),
        ],
        url: this.url(project, id),
      },
    };
  }

  /** Fill an unset field from the parent; a caller-supplied value always wins. */
  private async inherit(parentId: number, values: Map<string, unknown>, available: Set<string>) {
    const { items } = await this.workItems.get([parentId], [...INHERITED_FIELDS]);
    const parent = items[0];
    if (!parent) throw new Error('TFS_NOT_FOUND: parent work item does not exist');
    const inherited: string[] = [];
    for (const field of INHERITED_FIELDS) {
      if (!available.has(field) || values.has(field)) continue;
      const value =
        field === 'System.AssignedTo'
          ? asIdentity(parent.fields[field])
          : typeof parent.fields[field] === 'string'
            ? parent.fields[field]
            : undefined;
      if (!value) continue;
      values.set(field, value);
      inherited.push(field);
    }
    return inherited;
  }
}
