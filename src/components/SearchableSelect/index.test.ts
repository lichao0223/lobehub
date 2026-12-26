import type { MouseEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { stopOptionPointerFocus } from './index';

const pointerMoveOver = (target: unknown) => {
  const stopPropagation = vi.fn();
  const event = { stopPropagation, target } as unknown as MouseEvent<HTMLDivElement>;

  stopOptionPointerFocus(event);

  return stopPropagation;
};

describe('stopOptionPointerFocus', () => {
  it('stops a pointer move that lands on an option', () => {
    // The event would otherwise reach the option, whose Base UI handler focuses
    // it and pulls focus out of the popup search box.
    expect(pointerMoveOver({ closest: () => ({}) })).toHaveBeenCalled();
  });

  it('leaves every other pointer move alone', () => {
    expect(pointerMoveOver({ closest: () => null })).not.toHaveBeenCalled();
  });
});
