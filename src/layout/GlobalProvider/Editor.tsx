'use client';

// @lobehub/editor/react re-exports the whole editor runtime (lexical, yjs,
// fuse) and rolldown does not shake it down to the provider, so take the
// provider-only entry to keep that runtime off the first screen.
import { EditorProvider } from '@lobehub/editor/react/EditorProvider';
import { type PropsWithChildren } from 'react';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Editor locale config for `EditorProvider`. Mounting a nested
 * `<EditorProvider>` replaces the context instead of inheriting it, so every
 * provider that hosts an editor has to pass this config again — otherwise the
 * editor falls back to the package's built-in English copy.
 */
export const useEditorLocaleConfig = () => {
  const { i18n } = useTranslation('editor');
  const { language } = i18n;

  const locale = useMemo(() => i18n.getResourceBundle(language, 'editor'), [i18n, language]);

  return useMemo(() => ({ locale }), [locale]);
};

const Editor = memo<PropsWithChildren>(({ children }) => {
  const config = useEditorLocaleConfig();

  return <EditorProvider config={config}>{children}</EditorProvider>;
});

Editor.displayName = 'Editor';

export default Editor;
