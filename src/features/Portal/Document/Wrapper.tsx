'use client';

import { EditorProvider } from '@lobehub/editor/react';
import { type PropsWithChildren } from 'react';
import { memo } from 'react';

import { useEditorLocaleConfig } from '@/layout/GlobalProvider/Editor';

import { useResolvedDocumentId } from './documentViewContext';
import { PortalDocumentTitleProvider } from './titleContext';

const Wrapper = memo<PropsWithChildren>(({ children }) => {
  const documentId = useResolvedDocumentId();
  // A nested EditorProvider replaces the outer context, so re-apply the locale.
  const editorLocaleConfig = useEditorLocaleConfig();

  if (!documentId) return null;

  return (
    <EditorProvider config={editorLocaleConfig}>
      <PortalDocumentTitleProvider>{children}</PortalDocumentTitleProvider>
    </EditorProvider>
  );
});

export default Wrapper;
