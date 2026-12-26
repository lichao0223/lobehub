import { describe, expect, it } from 'vitest';

import { buildLoginCommand } from './loginCommand';

describe('buildLoginCommand', () => {
  it('points a self-hosted sign-in at its own origin', () => {
    expect(buildLoginCommand('http://192.168.14.51:3210')).toBe(
      'lh login --server http://192.168.14.51:3210',
    );
    expect(buildLoginCommand('http://192.168.14.51:3210', 'PTSL-PCSH')).toBe(
      'lh login --pair PTSL-PCSH --server http://192.168.14.51:3210',
    );
  });

  it('leaves the official cloud command untouched', () => {
    expect(buildLoginCommand('https://app.lobehub.com')).toBe('lh login');
    expect(buildLoginCommand('https://app.lobehub.com', 'PTSL-PCSH')).toBe(
      'lh login --pair PTSL-PCSH',
    );
  });

  it('omits the flag when the origin is unknown', () => {
    expect(buildLoginCommand()).toBe('lh login');
  });
});
