import { describe, expect, it } from 'vitest';

import { setReasoningEffortControlsThinking, updateReasoningEffortLevels } from './utils';

describe('updateReasoningEffortLevels', () => {
  it('removes the control when every level is cleared', () => {
    expect(updateReasoningEffortLevels({ default: 'high', levels: ['high'] }, [])).toBeUndefined();
  });

  it('keeps the chosen default and the thinking flag while the default is still offered', () => {
    expect(
      updateReasoningEffortLevels(
        { controlsThinking: true, default: 'high', levels: ['none', 'high'] },
        ['max', 'none', 'high'],
      ),
    ).toEqual({ controlsThinking: true, default: 'high', levels: ['none', 'high', 'max'] });
  });

  it('clears the default when it is unchecked, so it resolves at runtime', () => {
    expect(
      updateReasoningEffortLevels({ default: 'max', levels: ['low', 'high', 'max'] }, [
        'low',
        'medium',
        'high',
      ]),
    ).toEqual({ levels: ['low', 'medium', 'high'] });
  });
});

describe('setReasoningEffortControlsThinking', () => {
  const spec = { default: 'high' as const, levels: ['none' as const, 'high' as const] };

  it('lets a custom model couple its effort with thinking', () => {
    expect(setReasoningEffortControlsThinking(spec, true)).toEqual({
      ...spec,
      controlsThinking: true,
    });
  });

  it('drops the flag when unchecked', () => {
    expect(setReasoningEffortControlsThinking({ ...spec, controlsThinking: true }, false)).toEqual(
      spec,
    );
  });
});
