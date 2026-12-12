import type { ScmRepositoryListItem } from '@lobechat/types';
import { Avatar, Button, Flexbox, Icon, SearchBar, Skeleton, Tag, Text } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';
import { ArrowRightIcon, LockIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { densityTokens } from '@/styles/density.stylex';

import { useScmRepositories } from './useScmRepositories';

const styles = stylex.create({
  guide: {
    alignItems: 'center',
    backgroundColor: cssVar.colorFillQuaternary,
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,
    borderStyle: 'solid',
    borderWidth: 1,
    display: 'flex',
    gap: 10,
    paddingBlock: densityTokens['--lobe-density-content-gap'],
    paddingInline: densityTokens['--lobe-density-content-gap'],
  },
  guideText: {
    color: cssVar.colorTextSecondary,
    flex: '1',
    fontSize: 12,
    minWidth: 0,
  },
  list: {
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,
    borderStyle: 'solid',
    borderWidth: 1,
    maxHeight: 252,
    overflowY: 'auto',
  },
  row: {
    alignItems: 'center',
    backgroundColor: {
      ':hover': cssVar.colorFillTertiary,
      'default': 'transparent',
    },
    borderBlockEndColor: cssVar.colorBorderSecondary,
    borderBlockEndStyle: {
      ':last-child': 'none',
      'default': 'solid',
    },
    borderBlockEndWidth: 1,
    borderInlineWidth: 0,
    borderBlockStartWidth: 0,
    color: 'inherit',
    cursor: 'pointer',
    display: 'flex',
    gap: 10,
    paddingBlock: 8,
    paddingInline: densityTokens['--lobe-density-content-gap'],
    textAlign: 'start',
    width: '100%',
  },
  selected: {
    backgroundColor: {
      ':hover': cssVar.colorFillSecondary,
      'default': cssVar.colorFillSecondary,
    },
  },
  private: {
    color: cssVar.colorTextQuaternary,
    flex: 'none',
  },
});

interface RepositoryListProps {
  /**
   * Renders nothing unless there is a list to pick from — for a second list in
   * the same dialog, whose guidance the first one already gives.
   */
  hideGuide?: boolean;
  /** Overrides the list's own label, for a second list in the same dialog. */
  label?: string;
  /** Leave the dialog for where the connection is made or replaced. */
  onConnect: () => void;
  onSelect: (repository: ScmRepositoryListItem) => void;
  /** More `owner/name`s shown as picked, beside `selected`. */
  picked?: string[];
  /** `owner/name` of the repository the URL field currently names. */
  selected?: string;
}

/**
 * The repositories this scope can read, most recently pushed first and
 * searchable, with the account and credential the list came from beside the
 * label. Not being connected is one click from being solved, so that state
 * offers the click instead of only reporting it.
 */
const RepositoryList = ({
  hideGuide,
  label: labelText,
  onConnect,
  onSelect,
  picked,
  selected,
}: RepositoryListProps) => {
  const { t } = useTranslation(['project', 'common']);
  const { isValidating, login, repositories, retry, source, state, truncated } =
    useScmRepositories();
  const [keyword, setKeyword] = useState('');

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    if (!repositories || !query) return repositories ?? [];
    return repositories.filter(
      (repo) =>
        repo.fullName.toLowerCase().includes(query) ||
        repo.description?.toLowerCase().includes(query),
    );
  }, [keyword, repositories]);

  const selectedKey = selected?.toLowerCase();
  const pickedKeys = new Set((picked ?? []).map((item) => item.toLowerCase()));

  // A token names its own account; an App has none, so the first repository's
  // owner is the closest the list can honestly show.
  const firstRepository = repositories?.[0];
  const account = login ?? firstRepository?.fullName.split('/')[0];
  const avatar = login || !firstRepository ? undefined : firstRepository.ownerAvatarUrl;
  const showSource = (state === 'ready' || state === 'empty') && Boolean(source);

  const label = (
    <Flexbox horizontal align={'center'} gap={8} justify={'space-between'} wrap={'wrap'}>
      <Text fontSize={13} weight={500}>
        {labelText ?? t('createFromGithub.repositoriesLabel')}
      </Text>
      {showSource && (
        <Flexbox horizontal align={'center'} gap={6} style={{ minWidth: 0 }}>
          {account && (
            <Avatar
              avatar={avatar ?? account}
              fallbackVariant={'initials'}
              shape={'circle'}
              size={20}
              title={account}
            />
          )}
          {account && (
            <Text ellipsis fontSize={12} style={{ maxWidth: 160 }} type={'secondary'}>
              {t('createFromGithub.loginMeta', { login: account })}
            </Text>
          )}
          <Tag size={'small'}>
            {source === 'pat' ? t('createFromGithub.source.pat') : t('createFromGithub.source.app')}
          </Tag>
        </Flexbox>
      )}
    </Flexbox>
  );

  if (hideGuide && state !== 'ready') return null;

  if (state === 'loading')
    return (
      <Flexbox gap={6}>
        {label}
        <Skeleton height={44} radius={6} />
        <Skeleton height={44} radius={6} />
        <Skeleton height={44} radius={6} />
      </Flexbox>
    );

  if (state !== 'ready') {
    const guide =
      state === 'unconfigured'
        ? {
            action: 'connect' as const,
            description: t('createFromGithub.unconfiguredHint'),
            title: t('createFromGithub.unconfigured'),
          }
        : state === 'empty'
          ? {
              action: 'changeToken' as const,
              description: t('createFromGithub.emptyHint'),
              title: t('createFromGithub.empty'),
            }
          : state === 'disconnected'
            ? { action: 'connect' as const, text: t('createFromGithub.disconnected') }
            : { action: 'retry' as const, text: t('createFromGithub.loadFailed') };

    return (
      <Flexbox gap={6}>
        {label}
        <div {...stylex.props(styles.guide)} role={state === 'error' ? 'alert' : undefined}>
          <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
            {'title' in guide ? (
              <>
                <Text fontSize={13} weight={600}>
                  {guide.title}
                </Text>
                <span {...stylex.props(styles.guideText)}>{guide.description}</span>
              </>
            ) : (
              <span {...stylex.props(styles.guideText)}>{guide.text}</span>
            )}
          </Flexbox>
          <Button
            loading={guide.action === 'retry' && isValidating}
            variant={guide.action === 'connect' ? 'primary' : 'outline'}
            onClick={guide.action === 'retry' ? () => void retry() : onConnect}
          >
            {guide.action === 'retry'
              ? t('retry', { ns: 'common' })
              : t(
                  guide.action === 'connect'
                    ? 'createFromGithub.connect'
                    : 'createFromGithub.changeToken',
                )}
            {guide.action !== 'retry' && <Icon icon={ArrowRightIcon} />}
          </Button>
        </div>
      </Flexbox>
    );
  }

  return (
    <Flexbox gap={6}>
      {label}
      <SearchBar
        allowClear
        placeholder={t('createFromGithub.searchPlaceholder')}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />
      {filtered.length === 0 ? (
        <Text fontSize={12} style={{ paddingBlock: 8, textAlign: 'center' }} type={'secondary'}>
          {t('createFromGithub.searchEmpty')}
        </Text>
      ) : (
        <div {...stylex.props(styles.list)} role={'listbox'}>
          {filtered.map((repo) => {
            const isSelected =
              repo.fullName.toLowerCase() === selectedKey ||
              pickedKeys.has(repo.fullName.toLowerCase());
            return (
              <button
                aria-selected={isSelected}
                key={repo.fullName}
                role={'option'}
                type={'button'}
                {...stylex.props(styles.row, isSelected && styles.selected)}
                onClick={() => onSelect(repo)}
              >
                <Avatar
                  avatar={repo.ownerAvatarUrl ?? undefined}
                  shape={'square'}
                  size={28}
                  title={repo.fullName}
                />
                <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
                  <Flexbox horizontal align={'center'} gap={6}>
                    <Text ellipsis weight={500}>
                      {repo.fullName}
                    </Text>
                    {repo.private && (
                      <span {...stylex.props(styles.private)} title={t('createFromGithub.private')}>
                        <Icon icon={LockIcon} />
                      </span>
                    )}
                  </Flexbox>
                  {repo.description && (
                    <Text ellipsis fontSize={12} type={'secondary'}>
                      {repo.description}
                    </Text>
                  )}
                </Flexbox>
              </button>
            );
          })}
        </div>
      )}
      {truncated && (
        <Text fontSize={12} type={'secondary'}>
          {t('createFromGithub.truncated', { count: repositories?.length ?? 0 })}
        </Text>
      )}
    </Flexbox>
  );
};

export default RepositoryList;
