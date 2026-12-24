'use client';

import type { NasDirectoryEntry, NasFileTypeGroup } from '@lobechat/types';
import {
  Alert,
  Button,
  Checkbox,
  createModal,
  Flexbox,
  ModalFooter,
  Select,
  Switch,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ICON_SIZE } from '@/const/iconSize';
import { nasService } from '@/services/nas';
import { nasActions, nasSelectors, useNasStore } from '@/store/nas';
import { sx } from '@/styles/sx';

import { styles } from './style';
import {
  countImportableFiles,
  countSubdirsIn,
  DEFAULT_FILE_TYPES,
  errorMessageOf,
  FILE_TYPE_OPTIONS,
  FREQUENCY_LABEL_KEYS,
  FREQUENCY_OPTIONS,
  normalizeNasPath,
  shareRootLabel,
  stripSourceBasePath,
  treeBasePath,
} from './utils';

const DEFAULT_FREQUENCY = 30;

interface BindModalProps {
  knowledgeBaseId: string;
  onCreated?: () => Promise<unknown> | void;
}

const BindModal = memo<BindModalProps>(({ knowledgeBaseId, onCreated }) => {
  const { t } = useTranslation('file');
  const { close } = useModalContext();

  const [step, setStep] = useState<1 | 2>(1);
  const [sourceId, setSourceId] = useState<string>();
  const [selectedPath, setSelectedPath] = useState<string>();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dirs, setDirs] = useState<Record<string, NasDirectoryEntry[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [failedDirs, setFailedDirs] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [inlineError, setInlineError] = useState<string>();

  const [frequency, setFrequency] = useState<number>(DEFAULT_FREQUENCY);
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  const [fileTypes, setFileTypes] = useState<NasFileTypeGroup[]>(DEFAULT_FILE_TYPES);

  const { error: sourceError, revalidate: revalidateSources } = nasActions.useFetchSources();
  const sources = useNasStore(nasSelectors.getSources);

  const source = useMemo(() => sources?.find((item) => item.id === sourceId), [sourceId, sources]);
  const rootPath = treeBasePath(source?.basePath);
  const rootEntries = dirs[rootPath];

  const loadDir = useCallback(
    async (path: string) => {
      if (!sourceId) return;
      setLoadingDirs((prev) => new Set(prev).add(path));
      setFailedDirs((prev) => {
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      try {
        // The server lists relative to the share root and rejects a leading `/`;
        // the tree shows `/knowledge` while the base directory has no path at all.
        const entries = await nasService.listDirectories({
          knowledgeBaseId,
          path: path === '/' ? undefined : normalizeNasPath(path),
          sourceId,
        });
        setDirs((prev) => ({ ...prev, [path]: entries }));
      } catch {
        setFailedDirs((prev) => new Set(prev).add(path));
      } finally {
        setLoadingDirs((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    },
    [knowledgeBaseId, sourceId],
  );

  // The first source, so the tree is usable without an extra click.
  useEffect(() => {
    if (!sourceId && sources?.[0]) setSourceId(sources[0].id);
  }, [sourceId, sources]);

  // A different source has a different base directory and its own tree.
  useEffect(() => {
    setDirs({});
    setExpanded(new Set());
    setFailedDirs(new Set());
    setSelectedPath(undefined);
  }, [sourceId]);

  useEffect(() => {
    if (!sourceId || !source || rootEntries !== undefined) return;
    void loadDir(rootPath);
  }, [loadDir, rootEntries, rootPath, source, sourceId]);

  const toggle = (path: string) => {
    const next = new Set(expanded);
    if (next.has(path)) {
      next.delete(path);
      setExpanded(next);
      return;
    }

    next.add(path);
    setExpanded(next);
    // Selecting the row and opening it is one gesture here: the directory the
    // person just opened is the one they mean.
    setSelectedPath(path);
    setInlineError(undefined);
    if (dirs[path] === undefined) void loadDir(path);
  };

  const selectedEntries = selectedPath === undefined ? undefined : dirs[selectedPath];
  const importableCount = useMemo(
    () => countImportableFiles(selectedEntries, fileTypes),
    [fileTypes, selectedEntries],
  );
  const subdirCount = countSubdirsIn(selectedEntries);
  const displayPath = selectedPath ? `/${normalizeNasPath(selectedPath)}` : '';

  const goNext = () => {
    if (!sourceId) {
      setInlineError(t('nas.bind.errors.selectSource'));
      return;
    }
    if (!selectedPath) {
      setInlineError(t('nas.bind.errors.selectDir'));
      return;
    }
    setInlineError(undefined);
    setStep(2);
  };

  const submit = async () => {
    if (!sourceId || !selectedPath) return;
    if (fileTypes.length === 0) {
      toast.error(t('nas.bind.errors.selectFileType'));
      return;
    }

    setSubmitting(true);
    try {
      await nasActions.createBinding({
        fileTypes,
        frequencyMinutes: frequency,
        includeSubfolders,
        knowledgeBaseId,
        path: stripSourceBasePath(source?.basePath, selectedPath),
        sourceId,
      });
      await onCreated?.();
      close();
    } catch (error) {
      toast.error(errorMessageOf(error) || t('nas.bind.errors.failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleFileType = (value: NasFileTypeGroup, checked: boolean) =>
    setFileTypes((prev) =>
      checked ? [...new Set([...prev, value])] : prev.filter((item) => item !== value),
    );

  const renderDir = (path: string, depth: number) => {
    const entries = dirs[path];
    const folders = (entries ?? []).filter((entry) => entry.isDir);
    const isOpen = expanded.has(path);
    const isSelected = selectedPath === path;
    const isLoading = loadingDirs.has(path);
    const meta = [
      depth === 0 ? t('nas.bind.baseDirMeta') : undefined,
      entries ? t('nas.bind.subdirCount', { count: folders.length }) : undefined,
      isSelected ? t('nas.bind.selectedTag') : undefined,
    ]
      .filter(Boolean)
      .join(' · ');

    return (
      <div aria-expanded={isOpen} aria-selected={isSelected} key={path} role={'treeitem'}>
        <div
          {...sx(
            styles.treeRow,
            isSelected && styles.treeRowSelected,
            depth === 0 && styles.treeRootRow,
          )}
        >
          <button
            aria-label={t(isOpen ? 'nas.bind.treeCollapse' : 'nas.bind.treeExpand')}
            {...sx(styles.treeToggle)}
            type={'button'}
            onClick={() => toggle(path)}
          >
            {isLoading ? (
              <span {...sx(styles.treeChev)}>·</span>
            ) : isOpen ? (
              <ChevronDown size={ICON_SIZE.sm} />
            ) : (
              <ChevronRight size={ICON_SIZE.sm} />
            )}
          </button>
          <button {...sx(styles.treeSelectButton)} type={'button'} onClick={() => toggle(path)}>
            <span {...sx(styles.treeFolder)}>
              <Folder size={ICON_SIZE.sm} />
            </span>
            <span {...sx(styles.mono)}>{path === '/' ? '/' : `/${normalizeNasPath(path)}`}</span>
            <span {...sx(styles.treeMeta)}>{meta}</span>
          </button>
        </div>

        {failedDirs.has(path) && (
          <div {...sx(styles.treeEmpty, styles.treeChildren)}>{t('nas.bind.dirLoadFailed')}</div>
        )}

        {isOpen && entries && folders.length === 0 && (
          <div {...sx(styles.treeEmpty, styles.treeChildren)}>{t('nas.bind.dirEmpty')}</div>
        )}

        {isOpen && folders.length > 0 && (
          <div {...sx(styles.treeChildren)}>
            {folders.map((entry) => renderDir(entry.path, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <Flexbox paddingBlock={12} paddingInline={20}>
        <div {...sx(styles.steps)}>
          <span {...sx(styles.step, step === 1 && styles.stepActive)}>
            <span {...sx(styles.stepNo, step === 1 && styles.stepNoActive)}>
              {step === 2 ? '✓' : '1'}
            </span>
            {t('nas.bind.stepSelect')}
          </span>
          <span {...sx(styles.stepLine)} />
          <span {...sx(styles.step, step === 2 && styles.stepActive)}>
            <span {...sx(styles.stepNo, step === 2 && styles.stepNoActive)}>2</span>
            {t('nas.bind.stepSchedule')}
          </span>
        </div>

        {step === 1 ? (
          <>
            <div style={{ marginBlockEnd: 14 }}>
              <div {...sx(styles.fieldLabelTitle)} style={{ marginBlockEnd: 4 }}>
                {t('nas.bind.sourceLabel')}
              </div>
              {sourceError && !sources ? (
                <Flexbox align={'flex-start'} gap={6}>
                  <span {...sx(styles.inlineError)}>{t('nas.bind.sourceLoadFailed')}</span>
                  <Button size={'small'} onClick={() => void revalidateSources()}>
                    {t('retry', { ns: 'common' })}
                  </Button>
                </Flexbox>
              ) : sources && sources.length === 0 ? (
                <div {...sx(styles.treeEmpty)}>{t('nas.bind.sourceEmpty')}</div>
              ) : (
                <Select
                  loading={!sources}
                  options={(sources ?? []).map((item) => ({ label: item.name, value: item.id }))}
                  value={sourceId}
                  optionRender={(option) => {
                    const item = sources?.find((candidate) => candidate.id === option.value);
                    return (
                      <span {...sx(styles.selectOption)}>
                        {option.label}
                        {item && (
                          <span {...sx(styles.selectOptionMeta)}>
                            {`· ${item.host} / ${item.share}`}
                          </span>
                        )}
                      </span>
                    );
                  }}
                  placeholder={
                    sources ? t('nas.bind.sourcePlaceholder') : t('nas.bind.loadingSources')
                  }
                  onChange={(value) => setSourceId((value as string | null) ?? undefined)}
                />
              )}
              <div {...sx(styles.fieldDesc)} style={{ marginBlockStart: 4 }}>
                {t('nas.bind.sourceDesc')}
              </div>
            </div>

            <Flexbox
              horizontal
              align={'center'}
              justify={'space-between'}
              style={{ marginBlockEnd: 6 }}
            >
              <span {...sx(styles.fieldLabelTitle)}>{t('nas.bind.stepSelect')}</span>
              {source && (
                <span {...sx(styles.mono, styles.cardDesc)}>
                  {shareRootLabel(source.host, source.share)}
                </span>
              )}
            </Flexbox>

            <div {...sx(styles.tree)} role={'tree'}>
              <div {...sx(styles.treeScroll)}>
                {!source ? (
                  <div {...sx(styles.treeEmpty)}>{t('nas.bind.sourcePlaceholder')}</div>
                ) : rootEntries === undefined && loadingDirs.has(rootPath) ? (
                  <div {...sx(styles.treeEmpty)}>{t('nas.bind.loadingDirs')}</div>
                ) : (
                  renderDir(rootPath, 0)
                )}
              </div>
            </div>

            {inlineError && (
              <div {...sx(styles.inlineError)} style={{ marginBlockStart: 8 }}>
                {inlineError}
              </div>
            )}

            {selectedPath && (
              <Alert
                showIcon
                style={{ marginBlockStart: 12 }}
                title={t('nas.bind.importAlertTitle')}
                type={'info'}
                variant={'soft'}
                description={
                  importableCount === undefined
                    ? t('nas.bind.importAlertTextNoCount', { path: displayPath })
                    : t('nas.bind.importAlertText', { count: importableCount, path: displayPath })
                }
              />
            )}
          </>
        ) : (
          <>
            {source && selectedPath && (
              <div {...sx(styles.summaryBox)}>
                <span {...sx(styles.nasBadge)}>NAS</span>
                <span {...sx(styles.summaryText)}>
                  <b>{source.name}</b> · <span {...sx(styles.mono)}>{displayPath}</span>
                </span>
                <Button
                  size={'small'}
                  style={{ marginInlineStart: 'auto' }}
                  variant={'text'}
                  onClick={() => setStep(1)}
                >
                  {t('nas.bind.change')}
                </Button>
              </div>
            )}

            <div {...sx(styles.fieldRow)}>
              <div {...sx(styles.fieldLabel)}>
                <span {...sx(styles.fieldLabelTitle)}>{t('nas.bind.frequency')}</span>
                <span {...sx(styles.fieldDesc)}>{t('nas.bind.frequencyDesc')}</span>
              </div>
              <div {...sx(styles.fieldControl, styles.fieldControlStack)}>
                <div {...sx(styles.pills)} role={'radiogroup'}>
                  {FREQUENCY_OPTIONS.map((value) => (
                    <button
                      aria-checked={frequency === value}
                      key={value}
                      role={'radio'}
                      type={'button'}
                      {...sx(styles.pill, frequency === value && styles.pillSelected)}
                      onClick={() => setFrequency(value)}
                    >
                      {t(FREQUENCY_LABEL_KEYS[value])}
                    </button>
                  ))}
                </div>
                <span {...sx(styles.fieldDesc)}>{t('nas.bind.frequencyHint')}</span>
              </div>
            </div>

            <div {...sx(styles.fieldRow)}>
              <div {...sx(styles.fieldLabel)}>
                <span {...sx(styles.fieldLabelTitle)}>{t('nas.bind.includeSubfolders')}</span>
                <span {...sx(styles.fieldDesc)}>
                  {t('nas.bind.includeSubfoldersDesc', { path: displayPath })}
                </span>
              </div>
              <div {...sx(styles.fieldControl)}>
                <Switch
                  checked={includeSubfolders}
                  onChange={(checked) => setIncludeSubfolders(checked)}
                />
                <span {...sx(styles.switchRow)}>
                  {t(includeSubfolders ? 'nas.bind.switchOn' : 'nas.bind.switchOff')}
                </span>
              </div>
            </div>

            <div {...sx(styles.fieldRow, styles.fieldRowLast)}>
              <div {...sx(styles.fieldLabel)}>
                <span {...sx(styles.fieldLabelTitle)}>{t('nas.bind.fileTypes')}</span>
                <span {...sx(styles.fieldDesc)}>{t('nas.bind.fileTypesDesc')}</span>
              </div>
              <div {...sx(styles.fieldControl, styles.fieldControlStack)}>
                <div {...sx(styles.fileTypes)}>
                  {FILE_TYPE_OPTIONS.map((option) => (
                    <Checkbox
                      checked={fileTypes.includes(option.value)}
                      key={option.value}
                      onChange={(checked) => toggleFileType(option.value, checked)}
                    >
                      {t(option.key)}
                    </Checkbox>
                  ))}
                </div>
                <span {...sx(styles.fieldDesc)}>{t('nas.bind.fileTypesHint')}</span>
              </div>
            </div>

            <Alert
              showIcon
              style={{ marginBlockStart: 12 }}
              title={t('nas.bind.rulesTitle')}
              type={'info'}
              variant={'soft'}
              description={
                <span style={{ whiteSpace: 'pre-line' }}>{t('nas.bind.rulesText')}</span>
              }
            />
          </>
        )}
      </Flexbox>

      <ModalFooter>
        <div {...sx(styles.footerLeft)}>
          {step === 1
            ? selectedPath &&
              (importableCount === undefined
                ? t('nas.bind.selectedSummaryPath', { path: displayPath })
                : t('nas.bind.selectedSummary', { count: importableCount, path: displayPath }))
            : typeof importableCount === 'number' && (
                <>
                  {t('nas.bind.willImport', { count: importableCount })}
                  {subdirCount ? ` · ${t('nas.bind.subdirCount', { count: subdirCount })}` : ''}
                </>
              )}
        </div>
        <Button disabled={submitting} onClick={close}>
          {t('cancel', { ns: 'common' })}
        </Button>
        {step === 1 ? (
          <Button variant={'primary'} onClick={goNext}>
            {t('nas.bind.next')}
          </Button>
        ) : (
          <>
            <Button disabled={submitting} onClick={() => setStep(1)}>
              {t('nas.bind.prev')}
            </Button>
            <Button loading={submitting} variant={'primary'} onClick={() => void submit()}>
              {t('nas.bind.submit')}
            </Button>
          </>
        )}
      </ModalFooter>
    </>
  );
});

BindModal.displayName = 'NasBindModal';

const BindModalTitle = memo(() => {
  const { t } = useTranslation('file');

  return (
    <Flexbox gap={2} style={{ minWidth: 0 }}>
      <span>{t('nas.bind.title')}</span>
      <span {...sx(styles.modalSub)}>{t('nas.bind.subtitleSchedule')}</span>
    </Flexbox>
  );
});

BindModalTitle.displayName = 'NasBindModalTitle';

export const openNasBindModal = ({ knowledgeBaseId, onCreated }: BindModalProps): void => {
  createModal({
    content: <BindModal knowledgeBaseId={knowledgeBaseId} onCreated={onCreated} />,
    footer: null,
    maskClosable: true,
    styles: { content: { padding: 0 } },
    title: <BindModalTitle />,
    width: 680,
  });
};
