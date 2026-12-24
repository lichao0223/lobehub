import { renderHook } from '@testing-library/react';
import { type TFunction } from 'i18next';
import { describe, expect, it, vi } from 'vitest';

import useAddMenuItems from './useAddMenuItems';

const t = ((key: string) => key) as unknown as TFunction<'file'>;

/**
 * The connect submenu's children, in order. The dropdown item union is deep
 * enough that reading `children` back needs one narrowing cast.
 */
const connectChildren = (items: ReturnType<typeof useAddMenuItems>) => {
  const connect = items.find((item) => item && 'key' in item && item.key === 'connect');
  const children = connect && 'children' in connect ? connect.children : undefined;
  return (children ?? []).filter(Boolean) as { key: string; onClick?: () => void }[];
};

describe('useAddMenuItems', () => {
  it('uses a plain text label and onClick handler for upload-file so no tabbable Upload wrapper steals initial menu focus', () => {
    const onOpenFileUpload = vi.fn();

    const { result } = renderHook(() =>
      useAddMenuItems({
        folderUploadInputId: 'folder-input-1',
        onCreateFolder: vi.fn(),
        onCreatePage: vi.fn(),
        onOpenFileUpload,
        onOpenNotionGuide: vi.fn(),
        t,
      }),
    );

    const uploadFileItem = result.current.find(
      (item) => item && 'key' in item && item.key === 'upload-file',
    );

    expect(uploadFileItem).toMatchObject({
      key: 'upload-file',
      label: 'header.actions.uploadFile',
      onClick: onOpenFileUpload,
    });
    expect(uploadFileItem).not.toHaveProperty('closeOnClick');
  });

  it('adds the NAS entry to the connect submenu only where a library is in context', () => {
    const withoutNas = renderHook(() =>
      useAddMenuItems({
        folderUploadInputId: 'folder-input-1',
        onCreateFolder: vi.fn(),
        onCreatePage: vi.fn(),
        onOpenFileUpload: vi.fn(),
        onOpenNotionGuide: vi.fn(),
        t,
      }),
    );
    // A NAS directory binds to one library, so the drive must not offer it.
    expect(connectChildren(withoutNas.result.current).map((child) => child.key)).toEqual([
      'connect-notion',
    ]);

    const onOpenNasBind = vi.fn();
    const withNas = renderHook(() =>
      useAddMenuItems({
        folderUploadInputId: 'folder-input-1',
        onCreateFolder: vi.fn(),
        onCreatePage: vi.fn(),
        onOpenFileUpload: vi.fn(),
        onOpenNasBind,
        onOpenNotionGuide: vi.fn(),
        t,
      }),
    );

    expect(connectChildren(withNas.result.current).map((child) => child.key)).toEqual([
      'connect-nas',
      'connect-notion',
    ]);

    const nasItem = connectChildren(withNas.result.current).find(
      (child) => child.key === 'connect-nas',
    );
    expect(nasItem).toMatchObject({ key: 'connect-nas', onClick: onOpenNasBind });
  });

  it('omits create-folder when showCreateFolder is false', () => {
    const { result } = renderHook(() =>
      useAddMenuItems({
        folderUploadInputId: 'folder-input-1',
        onCreateFolder: vi.fn(),
        onCreatePage: vi.fn(),
        onOpenFileUpload: vi.fn(),
        onOpenNotionGuide: vi.fn(),
        showCreateFolder: false,
        t,
      }),
    );

    const keys = result.current
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .map((item) => ('key' in item ? item.key : item.type));

    expect(keys).toEqual([
      'create-note',
      'divider',
      'upload-file',
      'upload-folder',
      'divider',
      'connect',
    ]);
  });
});
