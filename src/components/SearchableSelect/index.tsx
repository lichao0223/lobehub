'use client';

import type { SelectProps } from '@lobehub/ui';
import { Select } from '@lobehub/ui';
import type { MouseEvent } from 'react';

export type SearchableSelectProps<Value = string> = Omit<SelectProps<Value>, 'showSearch'>;

/**
 * Base UI focuses the option under the pointer on every `mousemove`. On a
 * `Select` with `showSearch` that costs the popup's search box its focus, so
 * the first typed letter lands and the rest go to the list — the user appears
 * unable to type a query. Keep the pointer event away from the option: the CSS
 * `:hover` highlight still renders, clicking still selects, and focus stays in
 * the search box.
 */
export const stopOptionPointerFocus = (event: MouseEvent<HTMLDivElement>) => {
  if (!(event.target as Element).closest?.('[role="option"]')) return;

  event.stopPropagation();
};

/**
 * A `Select` whose popup carries a search box. Use it instead of
 * `<Select showSearch />`: hovering the option list must not take focus away
 * from the query field. `display: contents` keeps the layout unchanged.
 */
export const SearchableSelect = <Value = string,>(props: SearchableSelectProps<Value>) => (
  <div style={{ display: 'contents' }} onMouseMoveCapture={stopOptionPointerFocus}>
    <Select showSearch {...props} />
  </div>
);
