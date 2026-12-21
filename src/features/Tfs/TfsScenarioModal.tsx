'use client';

import type { ChatContextContent, TfsResource, TfsUserStoryAttachment } from '@lobechat/types';
import { tfsTaskboardUrl, tfsWorkItemUrl } from '@lobechat/utils/tfs';
import {
  Button,
  createModal,
  Divider,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  Tag,
  Text,
  useModalContext,
} from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { t as translate } from 'i18next';
import { Bug, ExternalLinkIcon, FileText, SearchXIcon } from 'lucide-react';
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

/** Typing pause before the resource search reaches TFS. */
const SEARCH_DEBOUNCE_MS = 300;

const styles = stylex.create({
  count: { marginInlineStart: 'auto' },
  group: { paddingBlockStart: '6px', paddingBlockEnd: '2px', paddingInline: 8 },
  list: {
    overflowY: 'auto',
    maxHeight: 320,
    marginInline: -4,
    paddingInline: 4,
    userSelect: 'none',
  },
  radio: { flex: 'none', margin: 0, accentColor: cssVar.colorPrimary },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    cursor: 'pointer',
    paddingBlock: 8,
    paddingInline: 8,
    borderRadius: cssVar.borderRadius,
  },
  rowHover: { backgroundColor: { 'default': 'transparent', ':hover': cssVar.colorFillTertiary } },
  selected: { backgroundColor: cssVar.colorFill },
});

/** TFS descriptions are HTML; the model reads plain text. */
const plainText = (html?: string) =>
  html
    ?.replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();

/**
 * The two kinds of work item the composer lists, split by the type TFS reports.
 * Anything that is not a Bug is a User Story: older rows carry no type at all,
 * and the picker's query only returns these two kinds.
 */
export type TfsResourceGroup = 'bug' | 'story';

export const resourceGroupOf = (resource: { workItemType?: string }): TfsResourceGroup =>
  resource.workItemType === 'Bug' ? 'bug' : 'story';

/**
 * The one-line label the selection preview shows: `[状态] #id 标题`. New and
 * active items look alike otherwise, so the state leads. A row TFS returned
 * without one drops the bracket instead of showing an empty `[]`.
 */
export const scenarioLabel = (resource: { id: number; state?: string; title?: string }) =>
  `${resource.state ? `[${resource.state}] ` : ''}#${resource.id} ${resource.title ?? ''}`.trim();

/**
 * A TFS iteration path repeats its project root (`RSMP\迭代24-2026`), and the
 * picker already names the project above the list. Strip that one level; a path
 * rooted in another project is left as TFS returned it rather than mangled.
 */
export const withoutProjectPrefix = (project: string, path?: string) =>
  path?.startsWith(`${project}\\`) ? path.slice(project.length + 1) : path;

/**
 * The "open in TFS" target of a picked resource: its card on the sprint
 * taskboard when it carries an iteration, otherwise the work item page. Both
 * live in TFS, so reading the whole item never costs the pick. `undefined` when
 * this build cannot address either — no connection URL, or a project that is
 * not one segment — and the caller then renders no link at all, never a dead one.
 */
export const scenarioOpenUrl = (
  collectionUrl: string | null | undefined,
  project: string,
  resource?: { id: number; iterationPath?: string },
) => {
  if (!collectionUrl || !resource) return undefined;
  return (
    (resource.iterationPath &&
      tfsTaskboardUrl(collectionUrl, project, resource.iterationPath, resource.id)) ||
    tfsWorkItemUrl(collectionUrl, project, resource.id)
  );
};

/** The TFS resource as one composer context selection the model reads this turn. */
export const toScenarioSelection = (
  project: string,
  resource: TfsResource,
  attachments: TfsUserStoryAttachment[] = [],
): ChatContextContent => {
  const description = plainText(resource.description);
  const acceptance = plainText(resource.acceptanceCriteria);
  const lines = [
    `项目：${project}`,
    `工作项 ID：${resource.id}`,
    `标题：${resource.title ?? ''}`,
    resource.state && `状态：${resource.state}`,
    resource.assignedTo && `指派给：${resource.assignedTo}`,
    resource.areaPath && `区域路径：${resource.areaPath}`,
    resource.iterationPath && `迭代路径：${resource.iterationPath}`,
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
    id: `tfs-story-${resource.id}`,
    preview: scenarioLabel(resource),
    source: 'text',
    title:
      resourceGroupOf(resource) === 'bug'
        ? `TFS Bug #${resource.id}`
        : `TFS 用户情景 #${resource.id}`,
    type: 'text',
  };
};

/**
 * The stored files of a picked resource — documents as well as images — as
 * composer drafts. They are already uploaded, so only the id (the send reads
 * `f.id` into `fileIds`) and a preview url matter. A document chip renders as a
 * file icon; only an image gets a thumbnail.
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

const GROUP_ICONS: Record<TfsResourceGroup, typeof FileText> = {
  bug: Bug,
  story: FileText,
};

interface ResourceRowProps {
  collectionUrl?: string | null;
  onSelect: () => void;
  project: string;
  resource: TfsResource;
  selected: boolean;
}

/**
 * One work item as a radio row: title on the first line, state / id / iteration
 * on the second. The whole row is the label, so a pointer anywhere selects it;
 * the TFS link rides on the selected row only, and a click on it never toggles
 * the radio (`<a>` is interactive content, which skips the label's activation).
 */
const ResourceRow = ({
  collectionUrl,
  project,
  resource,
  selected,
  onSelect,
}: ResourceRowProps) => {
  const { t } = useTranslation('chat');
  const iteration = withoutProjectPrefix(project, resource.iterationPath);
  const url = selected ? scenarioOpenUrl(collectionUrl, project, resource) : undefined;

  return (
    <label {...stylex.props(styles.row, selected ? styles.selected : styles.rowHover)}>
      <input
        checked={selected}
        className={stylex.props(styles.radio).className}
        name={'tfs-resource'}
        type={'radio'}
        value={resource.id}
        onChange={onSelect}
      />
      <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
        <Text ellipsis weight={500}>
          {resource.title ?? `#${resource.id}`}
        </Text>
        <Flexbox horizontal align={'center'} gap={6}>
          {resource.state && (
            <Tag color={'blue'} size={'small'}>
              {resource.state}
            </Tag>
          )}
          <Text
            fontSize={12}
            style={{ color: cssVar.colorTextTertiary, fontFamily: cssVar.fontFamilyCode }}
          >
            #{resource.id}
          </Text>
          {iteration && (
            <Text ellipsis fontSize={12} style={{ minWidth: 0 }} type={'secondary'}>
              {iteration}
            </Text>
          )}
        </Flexbox>
      </Flexbox>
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
    </label>
  );
};

/**
 * The raw resource behind a pick, for callers that need more than the composer
 * context — e.g. a task draft filling its fields. The composer selection and
 * its files remain the first two callback arguments, so existing handlers that
 * only read those keep working unchanged.
 */
export interface TfsScenarioPick {
  attachments: TfsUserStoryAttachment[];
  /** The "open in TFS" target, resolved while the connection is in hand. */
  openUrl?: string;
  project: string;
  resource: TfsResource;
}

export type TfsScenarioPickedHandler = (
  selection: ChatContextContent,
  files: UploadFileItem[],
  pick: TfsScenarioPick,
) => void;

interface ScenarioContentProps {
  /** Remembered project, filled in on open. The resource always starts empty. */
  initial?: { project?: string };
  /** The resource as composer context, its files, and the raw pick. */
  onPicked: TfsScenarioPickedHandler;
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
  const [selectedId, setSelectedId] = useState<number>();

  const projects = useTfsPickerPages({ binding, kind: 'projects' }, connected);
  const resources = useTfsData(
    { binding, kind: 'resources', project, search },
    connected && Boolean(project),
  );

  // A search per keystroke would spend a WIQL round trip each; settle first.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const items = useMemo(() => resources.data?.resources?.items ?? [], [resources.data]);
  const selected = items.find((item) => item.id === selectedId);
  const groups = useMemo(() => {
    const byGroup = (group: TfsResourceGroup) =>
      items.filter((item) => resourceGroupOf(item) === group);
    return (['story', 'bug'] as const)
      .map((group) => ({ group, items: byGroup(group) }))
      .filter((entry) => entry.items.length > 0);
  }, [items]);

  const clearSearch = () => {
    setSearchInput('');
    setSearch('');
  };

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
          setSelectedId(undefined);
          clearSearch();
        }}
      />
      {!project ? (
        <Empty
          description={t('tfsScenario.pickProject')}
          style={{ paddingBlock: 24 }}
          variant={'dashed'}
        />
      ) : (
        <>
          <SearchBar
            aria-label={t('tfsScenario.workItem')}
            placeholder={t('tfsScenario.workItem')}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {groups.length > 0 ? (
            <div
              aria-label={t('tfsScenario.title')}
              className={stylex.props(styles.list).className}
              role={'radiogroup'}
            >
              {groups.map((entry, index) => {
                const GroupIcon = GROUP_ICONS[entry.group];
                return (
                  <Flexbox gap={2} key={entry.group}>
                    {index > 0 && <Divider style={{ marginBlock: 4 }} />}
                    <Flexbox
                      horizontal
                      align={'center'}
                      className={stylex.props(styles.group).className}
                      gap={6}
                    >
                      <Icon icon={GroupIcon} size={'small'} />
                      <Text fontSize={12} type={'secondary'} weight={500}>
                        {t(`tfsScenario.group.${entry.group}`)}
                      </Text>
                      <Text
                        className={stylex.props(styles.count).className}
                        fontSize={12}
                        type={'secondary'}
                      >
                        {entry.items.length}
                      </Text>
                    </Flexbox>
                    {entry.items.map((item) => (
                      <ResourceRow
                        collectionUrl={status.connection?.collectionUrl}
                        key={item.id}
                        project={project}
                        resource={item}
                        selected={item.id === selectedId}
                        onSelect={() => setSelectedId(item.id)}
                      />
                    ))}
                  </Flexbox>
                );
              })}
            </div>
          ) : resources.isValidating ? (
            <Text type="secondary">{t('tfsScenario.loading')}</Text>
          ) : search ? (
            <Empty
              action={{ label: t('tfsScenario.clearSearch'), onClick: clearSearch }}
              description={t('tfsScenario.searchEmptyHint')}
              icon={SearchXIcon}
              style={{ paddingBlock: 24 }}
              title={t('tfsScenario.searchEmpty', { q: search })}
              variant={'dashed'}
            />
          ) : (
            <Empty
              description={t('tfsScenario.empty')}
              style={{ paddingBlock: 24 }}
              variant={'dashed'}
            />
          )}
          {resources.data?.resources?.truncated && (
            <Text fontSize={12} type={'secondary'}>
              {t('tfsScenario.truncated')}
            </Text>
          )}
        </>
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
            // Attachments are read once, on attach: the list stays a list of rows.
            const attachments = await tfsService
              .query({ id: selected.id, kind: 'userStoryAttachments' })
              .then((data) => data.userStoryAttachments?.items ?? [])
              .catch(() => []);
            void updatePreference({ tfsScenario: { project } });
            onPicked(
              toScenarioSelection(project, selected, attachments),
              toScenarioFiles(attachments),
              {
                attachments,
                openUrl: scenarioOpenUrl(status.connection?.collectionUrl, project, selected),
                project,
                resource: selected,
              },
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
 * Pick a TFS project and one of its User Stories or Bugs, then attach it to this
 * composer as a context selection. The project is remembered per user; the work
 * item is not, so every open starts with an empty selection.
 */
export const createTfsScenarioModal = (options: {
  initial?: { project?: string };
  onPicked: TfsScenarioPickedHandler;
}) =>
  createModal({
    content: <ScenarioContent {...options} />,
    footer: null,
    maskClosable: true,
    styles: { content: { overflow: 'visible' } },
    title: translate('tfsScenario.title', { ns: 'chat' }),
    width: 'min(90vw, 480px)',
  });
