'use client';

import type { ChatContextContent, TfsUserStory, TfsUserStoryAttachment } from '@lobechat/types';
import { tfsTaskboardUrl, tfsWorkItemUrl } from '@lobechat/utils/tfs';
import { Button, createModal, Flexbox, Select, Text, useModalContext } from '@lobehub/ui';
import { t as translate } from 'i18next';
import { ExternalLinkIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { tfsService } from '@/services/tfs';
import { useTfsData } from '@/store/tfs/action';
import { useUserStore } from '@/store/user';
import type { UploadFileItem } from '@/types/files/upload';

import { useTfsConnection } from './useTfsConnection';
import { useTfsPickerPages } from './useTfsPickerPages';

/** Typing pause before the User Story search reaches TFS. */
const SEARCH_DEBOUNCE_MS = 300;

/** TFS descriptions are HTML; the model reads plain text. */
const plainText = (html?: string) =>
  html
    ?.replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();

/**
 * One User Story as the picker shows it: `[状态] #id 标题`. New and active
 * stories look alike otherwise, so the state leads. A story TFS returned
 * without one drops the bracket instead of showing an empty `[]`.
 */
export const scenarioLabel = (story: { id: number; state?: string; title?: string }) =>
  `${story.state ? `[${story.state}] ` : ''}#${story.id} ${story.title ?? ''}`.trim();

/**
 * The "open in TFS" target of a picked story: its card on the sprint taskboard
 * when the story carries an iteration, otherwise the work item page. Both live
 * in TFS, so reading the whole story never costs the pick. `undefined` when
 * this build cannot address either — no connection URL, or a project that is
 * not one segment — and the caller then renders no link at all, never a dead one.
 */
export const scenarioOpenUrl = (
  collectionUrl: string | null | undefined,
  project: string,
  story?: { id: number; iterationPath?: string },
) => {
  if (!collectionUrl || !story) return undefined;
  return (
    (story.iterationPath &&
      tfsTaskboardUrl(collectionUrl, project, story.iterationPath, story.id)) ||
    tfsWorkItemUrl(collectionUrl, project, story.id)
  );
};

/** The User Story as one composer context selection the model reads this turn. */
export const toScenarioSelection = (
  project: string,
  story: TfsUserStory,
  attachments: TfsUserStoryAttachment[] = [],
): ChatContextContent => {
  const description = plainText(story.description);
  const acceptance = plainText(story.acceptanceCriteria);
  const lines = [
    `项目：${project}`,
    `工作项 ID：${story.id}`,
    `标题：${story.title ?? ''}`,
    story.state && `状态：${story.state}`,
    story.assignedTo && `指派给：${story.assignedTo}`,
    story.areaPath && `区域路径：${story.areaPath}`,
    story.iterationPath && `迭代路径：${story.iterationPath}`,
    description && `描述：${description}`,
    acceptance && `验收标准：${acceptance}`,
    ...attachments.map((attachment) =>
      attachment.content.trim()
        ? `附件「${attachment.name}」：\n${attachment.content}`
        : // An image travels as a real attachment; a document that failed to parse,
          // and an image that failed to upload, are still named so the model never
          // has to guess whether one was there.
          `附件「${attachment.name}」：${
            attachment.fileId
              ? '图片，见本轮附图'
              : attachment.mimeType?.startsWith('image/')
                ? '图片，未能载入'
                : '无法解析为文本'
          }`,
    ),
  ].filter(Boolean);

  return {
    content: lines.join('\n'),
    id: `tfs-story-${story.id}`,
    preview: scenarioLabel(story),
    source: 'text',
    title: `TFS 用户情景 #${story.id}`,
    type: 'text',
  };
};

/**
 * The stored images of a picked story as composer drafts. They are already
 * uploaded, so only the id (the send reads `f.id`) and a preview url matter.
 * Unlike a draft restored from an old message, this file belongs to this
 * pick, so removing the chip may delete it as any other fresh upload would.
 */
export const toScenarioImages = (attachments: TfsUserStoryAttachment[]): UploadFileItem[] =>
  attachments
    .filter((attachment) => !!attachment.fileId)
    .map((attachment) => {
      const fileType = attachment.mimeType || 'image/png';
      return {
        file: { name: attachment.name, size: 0, type: fileType } as File,
        fileType,
        fileUrl: attachment.url,
        id: attachment.fileId!,
        previewUrl: attachment.url,
        status: 'success' as const,
      };
    });

interface ScenarioContentProps {
  /** Remembered project, filled in on open. The User Story always starts empty. */
  initial?: { project?: string };
  /** The story as composer context, plus its images as already-uploaded drafts. */
  onPicked: (selection: ChatContextContent, images: UploadFileItem[]) => void;
}

export const ScenarioContent = ({ initial, onPicked }: ScenarioContentProps) => {
  const { t } = useTranslation('chat');
  const { close } = useModalContext();
  const navigate = useWorkspaceAwareNavigate();
  const updatePreference = useUserStore((s) => s.updatePreference);

  const status = useTfsConnection();
  const binding = status.connection?.identity?.updatedAt ?? '';
  const connected = Boolean(binding);

  const [project, setProject] = useState(initial?.project ?? '');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [workItem, setWorkItem] = useState('');

  const projects = useTfsPickerPages({ binding, kind: 'projects' }, connected);
  const stories = useTfsData(
    { binding, kind: 'userStories', project, search },
    connected && Boolean(project),
  );

  // A search per keystroke would spend a WIQL round trip each; settle first.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const items = useMemo(() => stories.data?.userStories?.items ?? [], [stories.data]);
  const selected = items.find((item) => String(item.id) === workItem);
  const options = items.map((item) => ({ label: scenarioLabel(item), value: String(item.id) }));
  // Only a story this page actually lists may fill the trigger: a remembered id the
  // filters no longer return would otherwise render as a bare number.
  const shown = selected ? workItem : undefined;
  // The story itself lives in TFS; reading it opens there, without spending the pick.
  const storyUrl = scenarioOpenUrl(status.connection?.collectionUrl, project, selected);

  if (status.connection?.configured === false) {
    return <Text type="secondary">{t('tfsScenario.notConfigured')}</Text>;
  }

  if (!status.connection && !status.error) return <Text>{t('tfsScenario.loading')}</Text>;

  if (!connected) {
    return (
      <Flexbox gap={12}>
        <Text type="secondary">{t('tfsScenario.notConnected')}</Text>
        <Button
          onClick={() => {
            close();
            navigate('/settings/tfs');
          }}
        >
          {t('tfsScenario.connect')}
        </Button>
      </Flexbox>
    );
  }

  return (
    <Flexbox gap={12}>
      <Text fontSize={12} type="secondary">
        {t('tfsScenario.hint')}
      </Text>
      <Select
        showSearch
        aria-label={t('tfsScenario.project')}
        loading={projects.isValidating}
        options={projects.items.map((item) => ({ label: item.name, value: item.name }))}
        placeholder={t('tfsScenario.project')}
        value={project || undefined}
        onChange={(next) => {
          setProject(String(next ?? ''));
          setWorkItem('');
        }}
      />
      {project && (
        <Select
          showSearch
          aria-label={t('tfsScenario.workItem')}
          filterOption={false}
          loading={stories.isValidating}
          options={options}
          placeholder={t('tfsScenario.workItem')}
          value={shown}
          onChange={(next) => setWorkItem(String(next ?? ''))}
          onSearch={setSearchInput}
        />
      )}
      {project && !stories.isValidating && options.length === 0 && (
        <Text type="secondary">{t('tfsScenario.empty')}</Text>
      )}
      {stories.data?.userStories?.truncated && (
        <Text fontSize={12} type="secondary">
          {t('tfsScenario.truncated')}
        </Text>
      )}
      {selected && (
        <Flexbox gap={4}>
          <Flexbox horizontal align={'center'} gap={8} justify={'space-between'}>
            <Text weight={500}>{scenarioLabel(selected)}</Text>
            {/* Reading the whole story happens in TFS: the picker only lists titles. */}
            {storyUrl && (
              <Button
                href={storyUrl}
                icon={ExternalLinkIcon}
                rel={'noopener noreferrer'}
                size={'small'}
                target={'_blank'}
                variant={'text'}
              >
                {t('tfsScenario.open')}
              </Button>
            )}
          </Flexbox>
          {/* The state is already in the label above; repeating it here is noise. */}
          <Text fontSize={12} type="secondary">
            {[selected.assignedTo, selected.iterationPath].filter(Boolean).join(' · ')}
          </Text>
        </Flexbox>
      )}
      <Flexbox horizontal gap={8} justify={'flex-end'}>
        <Button onClick={() => close()}>{t('tfsScenario.cancel')}</Button>
        <Button
          disabled={!selected}
          loading={attaching}
          type={'primary'}
          onClick={async () => {
            if (!selected) return;
            setAttaching(true);
            // Attachments are read once, on attach: the picker stays a list of titles.
            const attachments = await tfsService
              .query({ id: selected.id, kind: 'userStoryAttachments' })
              .then((data) => data.userStoryAttachments?.items ?? [])
              .catch(() => []);
            void updatePreference({ tfsScenario: { project } });
            onPicked(
              toScenarioSelection(project, selected, attachments),
              toScenarioImages(attachments),
            );
            close();
          }}
        >
          {t('tfsScenario.confirm')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
};

/**
 * Pick a TFS project and one of its User Stories, then attach it to this
 * composer as a context selection. The project is remembered per user; the
 * User Story is not, so every open starts with an empty picker.
 */
export const createTfsScenarioModal = (options: {
  initial?: { project?: string };
  onPicked: (selection: ChatContextContent, images: UploadFileItem[]) => void;
}) =>
  createModal({
    content: <ScenarioContent {...options} />,
    footer: null,
    maskClosable: true,
    styles: { content: { overflow: 'visible' } },
    title: translate('tfsScenario.title', { ns: 'chat' }),
    width: 'min(90vw, 480px)',
  });
