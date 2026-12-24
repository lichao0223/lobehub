'use client';

import type {
  NasConnectionTestResult,
  NasDirectoryEntry,
  NasSourceItemView,
} from '@lobechat/types';
import {
  Alert,
  Button,
  createModal,
  Flexbox,
  Input,
  ModalFooter,
  Segmented,
  Text,
  toast,
  useModalContext,
} from '@lobehub/ui';
import { t as translate } from 'i18next';
import { ArrowUp, FolderOpen } from 'lucide-react';
import { memo, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { sx } from '@/styles/sx';

import { nasSourcesService } from './service';
import { styles } from './style';
import {
  displayBasePath,
  errorMessageOf,
  formatDuration,
  joinDirectoryNames,
  NAS_PROTOCOLS,
  type NasDraftIssue,
  type NasSourceDraft,
  normalizeBasePathInput,
  protocolLabelKey,
  summarizeTestResult,
  testFailureText,
  toDirectoryInput,
  toDraft,
  toInput,
  toTestInput,
  validateDraft,
} from './utils';

const RequiredLabel = memo<{ children: ReactNode }>(({ children }) => (
  <span>
    {children}
    <span {...sx(styles.required)}>*</span>
  </span>
));

RequiredLabel.displayName = 'AdminNasSourceRequiredLabel';

interface SourceFormProps {
  onClose?: () => void;
  /** Refreshes the list behind the dialog once the write landed. */
  onSaved?: () => Promise<unknown> | void;
  /** `undefined` opens the dialog in add mode. */
  source?: NasSourceItemView;
}

export const SourceForm = memo<SourceFormProps>(({ source, onSaved, onClose }) => {
  const { t, i18n } = useTranslation('adminConsole');
  const { close } = useModalContext();
  const isEdit = Boolean(source);
  const credentialStored = Boolean(source?.credentialConfigured);
  const zh = i18n.language?.toLowerCase().startsWith('zh');
  const issueText = (issue: NasDraftIssue) => t(`nasSources.error.${issue}`);

  const [draft, setDraft] = useState<NasSourceDraft>(() => toDraft(source));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<NasConnectionTestResult | undefined>();
  const [testError, setTestError] = useState<string | undefined>();

  const [browserOpen, setBrowserOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [browseError, setBrowseError] = useState<string | undefined>();
  const [browseEntries, setBrowseEntries] = useState<NasDirectoryEntry[] | undefined>();

  const dismiss = () => (onClose ? onClose() : close());

  const patch = (next: Partial<NasSourceDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    // The earlier probe was against the fields as they were; it is stale now.
    setTestResult(undefined);
    setTestError(undefined);
  };

  const summary = testResult ? summarizeTestResult(testResult) : undefined;
  const failed = Boolean(testError) || testResult?.ok === false;

  const runTest = async () => {
    const issue = validateDraft(draft, { isEdit });
    if (issue) {
      setTestResult(undefined);
      setTestError(issueText(issue));
      return;
    }

    setTesting(true);
    setTestResult(undefined);
    setTestError(undefined);
    try {
      const result = await nasSourcesService.test(toTestInput(draft, source));
      setTestResult(result);
    } catch (error) {
      setTestError(errorMessageOf(error) || t('nasSources.error.generic'));
    } finally {
      setTesting(false);
    }
  };

  const browse = async (path: string) => {
    const issue = validateDraft(draft, { isEdit });
    if (issue) {
      setBrowseError(issueText(issue));
      return;
    }

    setBrowsing(true);
    setBrowseError(undefined);
    try {
      const input = toDirectoryInput(draft, source);
      const { entries } = await nasSourcesService.listDirectories({ ...input, path });
      setBrowseEntries(entries.filter((entry) => entry.isDir));
    } catch (error) {
      setBrowseEntries(undefined);
      setBrowseError(errorMessageOf(error) || t('nasSources.form.browseFailed'));
    } finally {
      setBrowsing(false);
    }
  };

  const currentPath = normalizeBasePathInput(draft.basePath);

  const pickDirectory = (path: string) => {
    patch({ basePath: path ? `/${path}` : '' });
    void browse(path);
  };

  const openBrowser = () => {
    setBrowserOpen(true);
    void browse(currentPath);
  };

  const goUp = () => {
    const segments = currentPath.split('/').filter(Boolean);
    segments.pop();
    const parent = segments.join('/');
    patch({ basePath: parent ? `/${parent}` : '' });
    void browse(parent);
  };

  const save = async () => {
    const issue = validateDraft(draft, { isEdit });
    if (issue) {
      toast.error(issueText(issue));
      return;
    }

    setSaving(true);
    try {
      const input = toInput(draft);
      if (source) {
        await nasSourcesService.update(source.id, input);
        toast.success(t('nasSources.form.saved'));
      } else {
        const created = await nasSourcesService.create({ ...input, password: draft.password });
        // The pre-save probe had no id to record against; replay it on the stored
        // source so a connection that just succeeded is persisted as `ok`.
        if (testResult?.ok && created.id) {
          await nasSourcesService.test({ id: created.id }).catch(() => undefined);
        }
        toast.success(t('nasSources.form.created'));
      }
      await onSaved?.();
      dismiss();
    } catch (error) {
      toast.error(errorMessageOf(error) || t('nasSources.error.generic'));
    } finally {
      setSaving(false);
    }
  };

  const successNote = summary
    ? {
        directories: summary.directories.length
          ? joinDirectoryNames(summary.directories, i18n.language) +
            (summary.hiddenCount > 0
              ? `${zh ? '' : ' '}${t('nasSources.test.moreDirectories', { count: summary.hiddenCount })}`
              : '')
          : '',
        line1: t('nasSources.test.readable', {
          ms: summary.durationMs,
          share: draft.share.trim(),
        }),
        line2: testResult?.basePathExists
          ? t('nasSources.test.basePathExists', {
              basePath: displayBasePath(currentPath),
              count: summary.directoryCount,
            })
          : '',
      }
    : undefined;

  return (
    <>
      <div {...sx(styles.formStack)}>
        <Input
          label={<RequiredLabel>{t('nasSources.form.name')}</RequiredLabel>}
          placeholder={t('nasSources.form.namePlaceholder')}
          value={draft.name}
          onChange={(event) => patch({ name: event.target.value })}
        />

        <Flexbox gap={6}>
          <Flexbox horizontal gap={8}>
            <Flexbox flex={1}>
              <Input
                label={<RequiredLabel>{t('nasSources.form.host')}</RequiredLabel>}
                placeholder={'192.168.1.10'}
                value={draft.host}
                onChange={(event) => patch({ host: event.target.value })}
              />
            </Flexbox>
            <div style={{ width: 104 }}>
              <Input
                inputMode={'numeric'}
                label={t('nasSources.form.port')}
                placeholder={'445'}
                value={draft.port}
                onChange={(event) => patch({ port: event.target.value })}
              />
            </div>
          </Flexbox>
          <span {...sx(styles.fieldDesc)}>{t('nasSources.form.hostDesc')}</span>
        </Flexbox>

        <Input
          label={<RequiredLabel>{t('nasSources.form.share')}</RequiredLabel>}
          placeholder={'office'}
          value={draft.share}
          onChange={(event) => patch({ share: event.target.value })}
        />

        <Flexbox gap={6}>
          <Flexbox horizontal align={'flex-end'} gap={8}>
            <Flexbox flex={1}>
              <Input
                label={t('nasSources.form.basePath')}
                placeholder={'/knowledge'}
                value={draft.basePath}
                onChange={(event) => patch({ basePath: event.target.value })}
              />
            </Flexbox>
            <Button onClick={() => (browserOpen ? setBrowserOpen(false) : openBrowser())}>
              {t('nasSources.form.browse')}
            </Button>
          </Flexbox>
          <span {...sx(styles.fieldDesc)}>{t('nasSources.form.basePathDesc')}</span>

          {browserOpen && (
            <div {...sx(styles.browser)}>
              <div {...sx(styles.browserHeader)}>
                <span {...sx(styles.browserPath)}>{displayBasePath(currentPath)}</span>
                <Flexbox horizontal gap={4}>
                  <Button
                    disabled={!currentPath}
                    icon={ArrowUp}
                    size={'small'}
                    type={'text'}
                    onClick={goUp}
                  >
                    {t('nasSources.form.browseUp')}
                  </Button>
                  <Button size={'small'} type={'text'} onClick={() => pickDirectory('')}>
                    {t('nasSources.form.browseRoot')}
                  </Button>
                </Flexbox>
              </div>

              {browsing ? (
                <span {...sx(styles.fieldDesc)}>{t('nasSources.form.browseLoading')}</span>
              ) : browseError ? (
                <span {...sx(styles.fieldDesc, styles.errorText)}>{browseError}</span>
              ) : browseEntries && browseEntries.length > 0 ? (
                <div {...sx(styles.browserList)}>
                  {browseEntries.map((entry) => (
                    <button
                      key={entry.path}
                      type={'button'}
                      {...sx(styles.browserItem)}
                      onClick={() => pickDirectory(entry.path)}
                    >
                      <FolderOpen size={'1em'} />
                      <span>{entry.name}</span>
                    </button>
                  ))}
                </div>
              ) : browseEntries ? (
                <span {...sx(styles.fieldDesc)}>{t('nasSources.form.browseEmpty')}</span>
              ) : null}
            </div>
          )}
        </Flexbox>

        <Flexbox horizontal gap={8}>
          <Flexbox flex={1}>
            <Input
              autoComplete={'off'}
              label={<RequiredLabel>{t('nasSources.form.username')}</RequiredLabel>}
              placeholder={'svc_lobehub'}
              value={draft.username}
              onChange={(event) => patch({ username: event.target.value })}
            />
          </Flexbox>
          <Flexbox flex={1}>
            <Input
              autoComplete={'new-password'}
              label={<RequiredLabel>{t('nasSources.form.password')}</RequiredLabel>}
              type={'password'}
              value={draft.password}
              placeholder={
                credentialStored
                  ? t('nasSources.form.passwordEditPlaceholder')
                  : t('nasSources.form.passwordPlaceholder')
              }
              onChange={(event) => patch({ password: event.target.value })}
            />
          </Flexbox>
        </Flexbox>

        <Segmented
          block
          label={t('nasSources.form.protocol')}
          value={draft.protocol}
          options={NAS_PROTOCOLS.map((protocol) => ({
            label: t(protocolLabelKey(protocol)),
            value: protocol,
          }))}
          onChange={(protocol) => patch({ protocol })}
        />

        {testError && (
          <Alert
            showIcon
            description={[testError, t('nasSources.form.failedHint')].join(zh ? '。' : '. ')}
            title={t('nasSources.test.failedTitlePlain')}
            type={'error'}
            variant={'soft'}
          />
        )}

        {testResult && summary && (
          <Alert
            showIcon
            type={testResult.ok ? 'success' : 'error'}
            variant={'soft'}
            description={
              testResult.ok ? (
                <Flexbox gap={2}>
                  <span>{successNote?.line1}</span>
                  {successNote?.line2 && (
                    <span>
                      {successNote.line2}
                      {successNote.directories
                        ? `${zh ? '：' : ': '}${successNote.directories}`
                        : ''}
                    </span>
                  )}
                </Flexbox>
              ) : (
                <span {...sx(styles.mono)}>
                  {testFailureText(summary) || t('nasSources.status.error')}
                </span>
              )
            }
            title={
              testResult.ok
                ? t('nasSources.test.successTitle', {
                    duration: formatDuration(summary.durationMs),
                  })
                : t('nasSources.test.failedTitle', {
                    duration: formatDuration(summary.durationMs),
                  })
            }
          />
        )}
      </div>

      <ModalFooter>
        <div {...sx(styles.footerLeft)}>
          {failed && (
            <Text fontSize={12} type={'secondary'}>
              {t('nasSources.form.failedHint')}
            </Text>
          )}
        </div>
        <Button loading={testing} onClick={() => void runTest()}>
          {testResult ? t('nasSources.form.retest') : t('nasSources.form.test')}
        </Button>
        <Button disabled={saving} onClick={dismiss}>
          {t('cancel', { ns: 'common' })}
        </Button>
        <Button loading={saving} type={'primary'} onClick={() => void save()}>
          {t('nasSources.form.save')}
        </Button>
      </ModalFooter>
    </>
  );
});

SourceForm.displayName = 'AdminNasSourceForm';

export const openSourceFormModal = ({
  source,
  onSaved,
}: {
  onSaved?: () => Promise<unknown> | void;
  source?: NasSourceItemView;
}): void => {
  createModal({
    content: <SourceForm source={source} onSaved={onSaved} />,
    footer: null,
    title: translate(source ? 'nasSources.form.editTitle' : 'nasSources.form.addTitle', {
      ns: 'adminConsole',
    }),
    width: 'min(94vw, 640px)',
  });
};
