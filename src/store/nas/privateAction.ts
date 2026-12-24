import type { NasBindingItem } from '@lobechat/types';

import { createReplicaSlice, recordLens } from '@/libs/replica';
import { nasService, type NasSourceOption } from '@/services/nas';
import type { StoreSetter } from '@/store/types';

import type { NasState } from './initialState';
import { nasBindingsResource, nasSourcesResource } from './projection';

type Setter = StoreSetter<NasState>;

export class NasPrivateAction {
  readonly bindings;
  readonly sources;

  constructor(set: Setter, get: () => NasState) {
    this.bindings = createReplicaSlice(nasBindingsResource, {
      actionPrefix: 'nasBindings',
      fetcher: (knowledgeBaseId) => nasService.listBindings(knowledgeBaseId),
      get,
      set,
      stateKey: 'bindingsReplica',
      view: recordLens<NasState, NasBindingItem[]>('bindingsMap'),
    });
    this.sources = createReplicaSlice(nasSourcesResource, {
      actionPrefix: 'nasSources',
      fetcher: () => nasService.listSources(),
      get,
      set,
      stateKey: 'sourcesReplica',
      view: recordLens<NasState, NasSourceOption[]>('sourcesMap'),
    });
  }
}
