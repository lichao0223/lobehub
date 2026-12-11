'use client';

import type { ChatContextContent, TfsUserStory, TfsUserStoryAttachment } from '@lobechat/types';
import { tfsTaskboardUrl, tfsWorkItemUrl } from '@lobechat/utils/tfs';
import { Button, createModal, Flexbox, Tag, Text, useModalContext } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { t as translate } from 'i18next';
import { ArrowLeftRightIcon, ExternalLinkIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SearchableSelect } from '@/components/SearchableSelect';
import { useWorkspaceAwareNavigate } from '@/features/Workspace/useWorkspaceAwareNavigate';
import { tfsService } from '@/services/tfs';
import { useTfsData } from '@/store/tfs/action';
import { useUserStore } from '@/store/user';
import type { UploadFileItem } from '@/types/files/upload';

import { useTfsConnection } from './useTfsConnection';
import { useTfsPickerPages } from './useTfsPickerPages';

/** Typing pause before the User Story search reaches TFS. */
const SEARCH_DEBOUNCE_MS = 300;

const styles = stylex.create({
  card: {
    paddingBlock: 12,
    paddingInline: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadiusLG,
    backgroundColor: cssVar.colorFillQuaternary,
  },
  foot: {
    marginBlockStart: 10,
  },
  tools: {
    flex: 'none',
    marginInlineStart: 'auto',
  },
});

/** TFS descriptions are HTML; the model reads plain text. */
const plainText = (html?: string) =>
  html
    ?.replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();

/**
 * One User Story as the dropdown lists it: `[状态] #id 标题`. New and active
 * stories look alike otherwise, so the state leads. A story TFS returned
 * without one drops the bracket instead of showing an empty `[]`. The picked
 * card splits these fields instead of repeating this line.
 */
export const scenarioLabel = (story: { id: number; state?: string; title?: string }) =>
  `${story.state ? `[${story.state}] ` : ''}#${story.id} ${story.title ?? ''}`.trim();

/**
 * A TFS iteration path repeats its project root (`RSMP\迭代24-2026`), and the
 * picker already names the project above the card. Strip that one level; a path
 * rooted in another project is left as TFS returned it rather than mangled.
 */
export const withoutProjectPrefix = (project: string, path?: string) =>
  path?.startsWith(`${project}\\`) ? path.slice(project.length + 1) : path;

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
    // A document's text is not inlined here: it travels as a stored file and the
    // send path reads it, so a long one degrades to a preview the model can page
    // through instead of being cut at whatever the prompt allowed.
    ...attachments.map((attachment) =>
      attachment.content.trim()
        ? // Only the "more attachments than this turn read" note carries text.
          `附件「${attachment.name}」：\n${attachment.content}`
        : // Every attachment that reached storage is named so the model knows to
          // look for it in this turn's attachments; one that did not is named too,
          // so the turn never has to guess whether it existed.
          `附件「${attachment.name}」：${
            attachment.fileId
              ? attachment.mimeType?.startsWith('image/')
                ? '图片，见本轮附图'
                : '文档，见本轮附件'
              : attachment.mimeType?.startsWith('image/')
                ? '图片，未能载入'
                : '未能载入'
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
 * The stored files of a picked story — documents as well as images — as composer
 * drafts. They are already uploaded, so only the id (the send reads `f.id` into
 * `fileIds`) and a preview url matter. A document chip renders as a file icon;
 * only an image gets a thumbnail.
 *
 * Unlike a draft restored from an old message, this file belongs to this pick,
 * so removing the chip may delete it as any other fresh upload would.
 */
export const toScenarioFiles = (attachments: TfsUserStoryAttachment[]): UploadFileItem[] =>
  attachments
    .filter((attachment) => !!attachment.fileId)
    .map((attachment) => {
      const fileType = attachment.mimeType || 'application/octet-stream';
      const isImage = fileType.startsWith('image/');
      return {
        file: { name: attachment.name, size: attachment.size ?? 0, type: fileType } as File,
        fileType,
        fileUrl: attachment.url,
        id: attachment.fileId!,
        previewUrl: isImage ? attachment.url : undefined,
        status: 'success' as const,
      };
    });

interface ScenarioPickedCardProps {
  /** Back to the list, with the current story still marked. */
  onChange: () => void;
  project: string;
  /** The story itself, so the title appears here and nowhere else once picked. */
  story: TfsUserStory;
  /** Where "open in TFS" leads; omitted when this build cannot address the story. */
  url?: string;
}

/**
 * The picked story as one read-only card. The dropdown is gone by the time this
 * renders, so the state, id and title appear exactly once; only a long title
 * wraps, never truncates.
 */
export const ScenarioPickedCard = ({ project, story, url, onChange }: ScenarioPickedCardProps) => {
  const { t } = useTranslation('chat');
  const meta = [story.assignedTo, withoutProjectPrefix(project, story.iterationPath)]
    .filter(Boolean)
    .join(' · ');

  return (
    <Flexbox className={stylex.props(styles.card).className} gap={6}>
      <Flexbox horizontal align={'center'} gap={6}>
        {story.state && (
          <Tag color={'blue'} size={'small'}>
            {story.state}
          </Tag>
        )}
        <Text
          fontSize={12}
          style={{ color: cssVar.colorTextTertiary, fontFamily: cssVar.fontFamilyCode }}
        >
          #{story.id}
        </Text>
      </Flexbox>
      <Text fontSize={13} style={{ wordBreak: 'break-word' }} weight={500}>
        {story.title}
      </Text>
      <Flexbox
        horizontal
        align={'center'}
        className={stylex.props(styles.foot).className}
        gap={8}
        justify={'space-between'}
        wrap={'wrap'}
      >
        {meta && (
          <Text fontSize={12} type={'secondary'}>
            {meta}
          </Text>
        )}
        <Flexbox
          horizontal
          align={'center'}
          className={stylex.props(styles.tools).className}
          gap={8}
        >
          <Button icon={ArrowLeftRightIcon} size={'small'} variant={'outline'} onClick={onChange}>
            {t('tfsScenario.change')}
          </Button>
          {/* Reading the whole story happens in TFS: the picker only lists titles. */}
          {url && (
            <Button
              href={url}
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
      </Flexbox>
    </Flexbox>
  );
};

interface ScenarioContentProps {
  /** Remembered project, filled in on open. The User Story always starts empty. */
  initial?: { project?: string };
  /** The story as composer context, plus its files as already-uploaded drafts. */
  onPicked: (selection: ChatContextContent, files: UploadFileItem[]) => void;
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
  // The list is only one half of the picker: once a story is chosen it gives way
  // to the card, and "change" brings it back with the current story still marked.
  const [editing, setEditing] = useState(false);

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
      <SearchableSelect
        aria-label={t('tfsScenario.project')}
        loading={projects.isValidating}
        options={projects.items.map((item) => ({ label: item.name, value: item.name }))}
        placeholder={t('tfsScenario.project')}
        value={project || undefined}
        onChange={(next) => {
          setProject(String(next ?? ''));
          setWorkItem('');
          setEditing(false);
        }}
      />
      {project &&
        (selected && !editing ? (
          <ScenarioPickedCard
            project={project}
            story={selected}
            url={storyUrl}
            onChange={() => setEditing(true)}
          />
        ) : (
          <SearchableSelect
            aria-label={t('tfsScenario.workItem')}
            filterOption={false}
            loading={stories.isValidating}
            open={editing}
            options={options}
            placeholder={t('tfsScenario.workItem')}
            value={shown}
            labelRender={(option) => {
              // The trigger names the picked story, not the whole list label:
              // its state and id belong to the card / marked row, not here.
              const item = items.find((story) => String(story.id) === String(option.value));
              return item?.title ?? option.label;
            }}
            optionRender={(option) => {
              const current = String(option.value) === workItem;
              return (
                <Flexbox gap={2}>
                  <Text style={current ? { color: cssVar.colorPrimary } : undefined}>
                    {option.label}
                  </Text>
                  {current && (
                    <Text fontSize={11} type={'secondary'}>
                      {t('tfsScenario.current')}
                    </Text>
                  )}
                </Flexbox>
              );
            }}
            onOpenChange={setEditing}
            onSearch={setSearchInput}
            onChange={(next) => {
              setWorkItem(String(next ?? ''));
              setEditing(false);
            }}
          />
        ))}
      {project && !stories.isValidating && options.length === 0 && (
        <Text type="secondary">{t('tfsScenario.empty')}</Text>
      )}
      {stories.data?.userStories?.truncated && (
        <Text fontSize={12} type="secondary">
          {t('tfsScenario.truncated')}
        </Text>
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
              toScenarioFiles(attachments),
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
  onPicked: (selection: ChatContextContent, files: UploadFileItem[]) => void;
}) =>
  createModal({
    content: <ScenarioContent {...options} />,
    footer: null,
    maskClosable: true,
    styles: { content: { overflow: 'visible' } },
    title: translate('tfsScenario.title', { ns: 'chat' }),
    width: 'min(90vw, 480px)',
  });
