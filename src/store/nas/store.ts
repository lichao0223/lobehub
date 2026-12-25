import { shallow } from 'zustand/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import { createDevtools } from '../middleware/createDevtools';
import { expose } from '../middleware/expose';
import { initialState, type NasState } from './initialState';

const devtools = createDevtools('nas');

export const useNasStore = createWithEqualityFn<NasState>()(
  devtools(() => initialState),
  shallow,
);

expose('nas', useNasStore);
