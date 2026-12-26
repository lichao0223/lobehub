import type { MenuItemType } from '@lobehub/ui';

import type { ActionDropdownMenuItems } from '../components/ActionDropdown';

/**
 * Joins menu groups in order, dropping the ones a host composer does not
 * provide. A row is accepted on its own as well as in an array, because a hook
 * written for `Plus` returns a single row.
 */
export const mergeMenuItems = (
  groups: (ActionDropdownMenuItems | MenuItemType | undefined)[],
): ActionDropdownMenuItems => groups.flatMap((group) => (group ? [group].flat() : []));
