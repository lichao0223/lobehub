'use client';

import type { AdminWorkspaceMemberCandidate } from '@lobechat/types';
import {
  Button,
  Center,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  SkeletonAvatar,
  SkeletonText,
  Tag,
  Text,
  useModalContext,
} from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { useDebounce } from 'ahooks';
import { CheckIcon, SearchXIcon, UsersIcon } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import UserAvatar from '@/components/UserAvatar';

import { useAdminUsers } from '../hooks/useAdminUsers';
import { styles } from '../Workspaces/style';
import { personDisplayName, personSecondaryText, selectionNames } from '../Workspaces/utils';

/** How long typing settles before a keystroke becomes a candidate request. */
const CANDIDATE_SEARCH_DEBOUNCE_MS = 300;

const CandidateRow = memo<{
  candidate: AdminWorkspaceMemberCandidate;
  onToggle: (userId: string) => void;
  selected: boolean;
}>(({ candidate, onToggle, selected }) => {
  const name = personDisplayName(candidate);
  const secondary = personSecondaryText(candidate, name);

  return (
    <div
      {...stylex.props(styles.pickerRow, selected && styles.pickerRowSelected)}
      aria-selected={selected}
      role={'option'}
      tabIndex={0}
      onClick={() => onToggle(candidate.userId)}
      onKeyDown={(event) => {
        // Focus reaches this row by tabbing out of the search field. Enter and
        // Space are what a listbox option answers to; Space needs the
        // preventDefault or it scrolls the list instead.
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onToggle(candidate.userId);
      }}
    >
      <UserAvatar avatar={candidate.avatar} name={name} size={36} />
      <div {...stylex.props(styles.pickerRowText)}>
        <Text ellipsis weight={500}>
          {name}
        </Text>
        {secondary ? (
          <Text ellipsis fontSize={12} type={'secondary'}>
            {secondary}
          </Text>
        ) : null}
      </div>
      {selected ? (
        <span {...stylex.props(styles.pickerRowIndicator)}>
          <Icon icon={CheckIcon} size={'small'} />
        </span>
      ) : null}
    </div>
  );
});

CandidateRow.displayName = 'AdminAddExcludeUserCandidateRow';

interface AddExcludeUsersModalProps {
  excludeUserIds: string[];
  /**
   * Saves the combined list. Resolves `true` once the server saved; a failed
   * save keeps this dialog open with its selection intact.
   */
  onSave: (userIds: string[]) => Promise<boolean>;
}

/**
 * Pick accounts to add to a gate's exception list.
 *
 * Only user ids leave this dialog — names and emails come from `listUsers` on
 * every open and are never stored. Administrators and accounts already on the
 * list are never offered.
 */
const AddExcludeUsersModal = memo<AddExcludeUsersModalProps>(({ excludeUserIds, onSave }) => {
  const { t } = useTranslation('adminConsole');
  const { close } = useModalContext();

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const debouncedQuery = useDebounce(query, { wait: CANDIDATE_SEARCH_DEBOUNCE_MS }).trim();
  const params = useMemo(
    () => ({
      page: 1,
      pageSize: 50,
      q: debouncedQuery || undefined,
      role: 'user' as const,
    }),
    [debouncedQuery],
  );
  const { data, error, isLoading } = useAdminUsers(params);

  // Admins always keep access and anyone already listed needs no second slot,
  // so neither is offered even if a row slips through the query filter.
  const candidates = useMemo<AdminWorkspaceMemberCandidate[]>(
    () =>
      (data?.items ?? [])
        .filter((user) => user.role !== 'admin' && !excludeUserIds.includes(user.id))
        .map((user) => ({
          avatar: user.avatar,
          email: user.email,
          fullName: user.fullName,
          userId: user.id,
          username: user.username,
        })),
    [data?.items, excludeUserIds],
  );

  /**
   * Names for the summary. A picked person can scroll out of the current
   * result, so the label comes from whoever we last saw rather than from the
   * filtered list alone.
   */
  const picked = useMemo(() => selectionNames(selected, candidates), [candidates, selected]);

  const toggle = (userId: string) => {
    setSelected((previous) =>
      previous.includes(userId) ? previous.filter((id) => id !== userId) : [...previous, userId],
    );
  };

  const isInitialLoading = isLoading && candidates.length === 0;
  // A zero-result search must read as "no match", not as "everyone is already
  // listed": they call for different user reactions.
  const isSearchMiss = candidates.length === 0 && debouncedQuery.length > 0;

  const confirm = async () => {
    if (selected.length === 0 || submitting) return;

    setSubmitting(true);
    try {
      const ok = await onSave([...excludeUserIds, ...selected]);
      if (ok) close();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Flexbox>
      <div {...stylex.props(styles.header)}>
        <SearchBar
          autoFocus
          placeholder={t('featureGates.exclude.searchPlaceholder')}
          value={query}
          variant={'filled'}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <div
        aria-multiselectable
        aria-label={t('featureGates.exclude.addModal.title')}
        role={'listbox'}
        style={{ minHeight: 240 }}
      >
        <div {...stylex.props(styles.pickerList)}>
          {isInitialLoading ? (
            [0, 1, 2].map((key) => (
              <Center
                horizontal
                gap={12}
                justify={'flex-start'}
                key={key}
                style={{ paddingBlock: 10, paddingInline: 12 }}
              >
                <SkeletonAvatar size={36} />
                <SkeletonText style={{ marginBottom: 0, width: 180 }} />
              </Center>
            ))
          ) : error ? (
            <Empty
              description={t('featureGates.exclude.loadFailed')}
              icon={UsersIcon}
              style={{ paddingBlock: 48 }}
            />
          ) : candidates.length === 0 ? (
            <Empty
              icon={isSearchMiss ? SearchXIcon : UsersIcon}
              style={{ paddingBlock: 48 }}
              description={t(
                isSearchMiss ? 'featureGates.exclude.empty' : 'featureGates.exclude.addModal.empty',
              )}
            />
          ) : (
            candidates.map((candidate) => (
              <CandidateRow
                candidate={candidate}
                key={candidate.userId}
                selected={selected.includes(candidate.userId)}
                onToggle={toggle}
              />
            ))
          )}
        </div>
      </div>

      {picked.length > 0 ? (
        <Flexbox paddingInline={16} style={{ paddingBlockEnd: 8 }}>
          <div
            aria-label={t('featureGates.exclude.selectedCount', { count: picked.length })}
            {...stylex.props(styles.selectionSummary)}
          >
            {picked.map((person) => (
              <Tag
                closable
                key={person.userId}
                shape={'round'}
                size={'small'}
                variant={'borderless'}
                onClose={() => toggle(person.userId)}
              >
                {person.name}
              </Tag>
            ))}
          </div>
        </Flexbox>
      ) : null}

      <div {...stylex.props(styles.footer)}>
        <Flexbox flex={1} />
        <Button onClick={() => close()}>{t('cancel', { ns: 'common' })}</Button>
        <Button
          disabled={selected.length === 0}
          loading={submitting}
          type={'primary'}
          onClick={() => void confirm()}
        >
          {selected.length > 0
            ? t('featureGates.exclude.addModal.confirmCount', { count: selected.length })
            : t('featureGates.exclude.addModal.confirm')}
        </Button>
      </div>
    </Flexbox>
  );
});

AddExcludeUsersModal.displayName = 'AdminAddExcludeUsersModal';

export default AddExcludeUsersModal;
