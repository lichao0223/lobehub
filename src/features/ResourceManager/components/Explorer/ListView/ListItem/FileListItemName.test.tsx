import { FileSource } from '@lobechat/types';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import FileListItemName from './FileListItemName';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/components/FileIcon', () => ({
  default: () => <span data-testid={'file-icon'} />,
}));

vi.mock('../../LibraryTags', () => ({
  default: () => null,
}));

vi.mock('./TruncatedFileName', () => ({
  default: ({ name }: { name: string }) => <span>{name}</span>,
}));

const baseProps = {
  fallbackName: 'Untitled',
  fileType: 'application/pdf',
  inputRef: { current: null },
  isFolder: false,
  isPage: false,
  isRenaming: false,
  name: '报销流程.pdf',
  onRenameCancel: vi.fn(),
  onRenameConfirm: vi.fn(),
  onRenamingValueChange: vi.fn(),
  privateTooltip: 'private',
  renamingValue: '',
};

describe('FileListItemName', () => {
  it('tags a NAS-mirrored file beside its name', () => {
    render(<FileListItemName {...baseProps} source={FileSource.Nas} />);

    expect(screen.getByText('报销流程.pdf')).toBeInTheDocument();
    expect(screen.getByText('nas.badge')).toBeInTheDocument();
  });

  it('leaves an ordinary upload untagged', () => {
    render(<FileListItemName {...baseProps} source={null} />);

    expect(screen.queryByText('nas.badge')).not.toBeInTheDocument();
  });
});
