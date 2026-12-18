import { describe, expect, it } from 'vitest';

import { mergeMenuItems } from './mergeMenuItems';

const row = (key: string) => ({ key, label: key });
const keys = (groups: Parameters<typeof mergeMenuItems>[0]) =>
  mergeMenuItems(groups).map((item) => (item && 'key' in item ? item.key : undefined));

describe('mergeMenuItems', () => {
  // A host composer's row must land between the upload rows and the knowledge
  // rows, never inside the upload group.
  it('keeps a host row between the upload rows and the knowledge rows', () => {
    expect(
      keys([[row('upload-image'), row('upload-file')], row('tfs-scenario'), [row('knowledge')]]),
    ).toEqual(['upload-image', 'upload-file', 'tfs-scenario', 'knowledge']);
  });

  it('accepts the host row as an array too', () => {
    expect(keys([[row('upload-image')], [row('tfs-scenario')], [row('knowledge')]])).toEqual([
      'upload-image',
      'tfs-scenario',
      'knowledge',
    ]);
  });

  // FileUpload is shared with composers that add nothing (the conversation
  // composer's `Plus`), so an absent group must not leave a hole.
  it('drops the groups a host does not provide', () => {
    expect(keys([[row('upload-image')], undefined, []])).toEqual(['upload-image']);
  });
});
