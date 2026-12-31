import { describe, expect, it } from 'vitest';

import { TfsManifest } from './manifest';
import { TfsApiName } from './types';

const apiParameters = (name: string) =>
  TfsManifest.api.find((entry) => entry.name === name)!.parameters as any;

describe('TfsManifest', () => {
  it('registers listIterations with only a required project', () => {
    const parameters = apiParameters(TfsApiName.listIterations);
    const entry = TfsManifest.api.find((item) => item.name === TfsApiName.listIterations)!;

    expect(parameters.required).toEqual(['project']);
    expect(Object.keys(parameters.properties)).toEqual(['project']);
    expect(entry.description).toContain('current');
    expect(entry.description).toContain('next');
    expect(entry.description).toContain('latest');
    expect(entry.description).toContain('queryWorkItems');
    expect(entry.description).toContain('iteration');
    expect(entry.description).toContain('path');
    expect(TfsManifest.systemRole).toContain('listIterations');
  });

  it('lets listWorkItemTypes read optional field metadata for one type', () => {
    const parameters = apiParameters(TfsApiName.listWorkItemTypes);

    expect(parameters.required).toEqual(['project']);
    expect(parameters.properties.type?.type).toBe('string');
    expect(parameters.properties.type?.description).toMatch(/alwaysRequired|metadata/i);
    expect(parameters.properties.type?.description).toMatch(/allowedValues/);
    expect(parameters.properties.type?.description).toMatch(/defaultValue/);
    const description = TfsManifest.api.find(
      (entry) => entry.name === TfsApiName.listWorkItemTypes,
    )!.description;
    expect(description).toMatch(/allowedValues/);
    expect(description).toMatch(/defaultValue/);
  });

  it('tells the model not to guess values when createWorkItem reports missing fields', () => {
    const description = TfsManifest.api.find(
      (entry) => entry.name === TfsApiName.createWorkItem,
    )!.description;
    expect(description).toMatch(/allowedValues/);
    expect(description).toMatch(/defaultValue/);
    expect(description).toMatch(/never guess/i);
    expect(description).toMatch(/defaulted/);
    expect(TfsManifest.systemRole).toMatch(/allowedValues/);
    expect(TfsManifest.systemRole).toMatch(/defaultValue/);
    expect(TfsManifest.systemRole).toMatch(/never invent one/i);
    expect(TfsManifest.systemRole).toMatch(/defaulted/);
  });

  it('exposes the target-date and closed-date filters on queryWorkItems', () => {
    const parameters = apiParameters(TfsApiName.queryWorkItems);

    expect(Object.keys(parameters.properties)).toEqual(
      expect.arrayContaining(['closedDateFrom', 'closedDateTo', 'targetDateFrom', 'targetDateTo']),
    );
    expect(parameters.properties.targetDateFrom.description).toMatch(/YYYY-MM-DD/);
    expect(parameters.properties.targetDateTo.description).toMatch(/included/i);
    expect(parameters.properties.closedDateTo.description).toMatch(/included/i);
  });

  it('creates work items from a metadata-keyed fields map, not a fixed field list', () => {
    const parameters = apiParameters(TfsApiName.createWorkItem);

    expect(parameters.required).toEqual(['project', 'type', 'title']);
    expect(Object.keys(parameters.properties).sort()).toEqual([
      'fields',
      'parentId',
      'project',
      'title',
      'type',
    ]);
    expect(parameters.properties.fields).toMatchObject({
      additionalProperties: true,
      type: 'object',
    });

    const legacyProject = ['R', 'S', 'M', 'P'].join('');
    const manifest = JSON.stringify(TfsManifest);
    expect(manifest).not.toMatch(new RegExp(legacyProject, 'i'));
    // No project-specific custom field GUIDs hard-coded into the schema.
    expect(manifest).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('tells the model to read the type field metadata before creating', () => {
    expect(TfsManifest.systemRole).toContain('listWorkItemTypes');
    expect(TfsManifest.systemRole).toContain('alwaysRequired');
    expect(TfsManifest.systemRole).toContain('referenceName');
    // Creating still requires echoing the fields and waiting for the user's confirmation.
    expect(TfsManifest.systemRole).toContain('wait for the user to confirm');
    expect(TfsManifest.systemRole).toContain('Never fill one yourself');
    expect(TfsManifest.systemRole).not.toMatch(new RegExp(['R', 'S', 'M', 'P'].join(''), 'i'));
  });
});
