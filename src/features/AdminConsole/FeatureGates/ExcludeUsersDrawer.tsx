'use client';

import type { AdminConsoleFeatureGateId } from '@lobechat/types';
import {
  ActionIcon,
  Button,
  Center,
  confirmModal,
  createModal,
  Drawer,
  Empty,
  Flexbox,
  Icon,
  SearchBar,
  Spin,
  Text,
  Tooltip,
} from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import { PlusIcon, TrashIcon } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import UserAvatar from '@/components/UserAvatar';

import { useAdminUsersByIds } from '../hooks/useAdminUsers';
import { styles } from '../Workspaces/style';
import {
  filterMembers,
  personDisplayName,
  personSecondaryText,
  type WorkspacePerson,
} from '../Workspaces/utils';
import AddExcludeUsersModal from './AddExcludeUsersModal';
import { GATE_COPY } from './utils';

interface ExcludeUsersContentProps {
  excludeUserIds: string[];
  /** Resolves `true` once the server saved; a failed save leaves the drawer open. */
  onSave: (userIds: string[]) => Promise<boolean>;
}

/** A person row on the exception list; `avatar` comes from the identity lookup. */
interface ExcludePerson extends WorkspacePerson {
  avatar?: string | null;
}

interface ExcludeRowProps {
  onRemove: (person: ExcludePerson) => void;
  person: ExcludePerson;
}

/** One exception row: identity on the left, remove on the right. */
const ExcludeRow = memo<ExcludeRowProps>(({ person, onRemove }) => {
  const { t } = useTranslation('adminConsole');
  const name = personDisplayName(person);
  const secondary = personSecondaryText(person, name);

  return (
    <div {...stylex.props(styles.memberRow)}>
      <UserAvatar avatar={person.avatar} name={name} size={36} />
      <div {...stylex.props(styles.memberText)}>
        <Text ellipsis weight={500}>
          {name}
        </Text>
        {secondary ? (
          <Text ellipsis fontSize={12} type={'secondary'}>
            {secondary}
          </Text>
        ) : null}
      </div>
      <div {...stylex.props(styles.memberTrailing)}>
        <Tooltip title={t('featureGates.exclude.remove')}>
          <ActionIcon
            aria-label={t('featureGates.exclude.removeUser', { name })}
            icon={<Icon icon={TrashIcon} />}
            size={'small'}
            variant={'borderless'}
            onClick={() => onRemove(person)}
          />
        </Tooltip>
      </div>
    </div>
  );
});

ExcludeRow.displayName = 'AdminFeatureGateExcludeRow';

/**
 * The exception list body: the users already excepted, searchable, each
 * removable; adding opens a picker dialog.
 *
 * Only user ids live in the gate config — the names and emails on screen are
 * resolved from `getUsersByIds` on every open and are never stored.
 */
export const ExcludeUsersContent = memo<ExcludeUsersContentProps>(({ excludeUserIds, onSave }) => {
  const { t } = useTranslation('adminConsole');
  const [keyword, setKeyword] = useState('');
  const { data, error, isLoading } = useAdminUsersByIds(excludeUserIds);

  // Keep the saved order. An id whose account is gone still gets a row, labelled
  // by the id, so it can be removed instead of becoming invisible dead weight.
  const people = useMemo<ExcludePerson[]>(() => {
    const byId = new Map<string, ExcludePerson>(
      (data ?? []).map((person) => [person.userId, person]),
    );
    return excludeUserIds.map((id) => byId.get(id) ?? { userId: id });
  }, [data, excludeUserIds]);

  const visiblePeople = filterMembers(people, keyword);
  const isResolving = excludeUserIds.length > 0 && isLoading && !data;

  const openAdd = () => {
    createModal({
      content: <AddExcludeUsersModal excludeUserIds={excludeUserIds} onSave={onSave} />,
      footer: null,
      maskClosable: true,
      styles: {
        // The content owns its paddings: search header, edge-to-edge scroll
        // list, and a divided sticky footer.
        content: { overflow: 'hidden', padding: 0 },
      },
      title: t('featureGates.exclude.addModal.title'),
      width: 'min(90vw, 520px)',
    });
  };

  const handleRemove = (person: ExcludePerson) => {
    const name = personDisplayName(person);

    confirmModal({
      cancelText: t('cancel', { ns: 'common' }),
      content: t('featureGates.exclude.removeContent', { name }),
      okButtonProps: { danger: true },
      okText: t('featureGates.exclude.remove'),
      title: t('featureGates.exclude.removeTitle', { name }),
      onOk: async () => {
        await onSave(excludeUserIds.filter((id) => id !== person.userId));
      },
    });
  };

  return (
    <Flexbox gap={16} padding={16}>
      <Flexbox horizontal align={'center'} gap={12} justify={'space-between'}>
        <Text fontSize={12} type={'secondary'}>
          {t('featureGates.exclude.hint')}
        </Text>
        <Button icon={<Icon icon={PlusIcon} />} type={'primary'} onClick={openAdd}>
          {t('featureGates.exclude.add')}
        </Button>
      </Flexbox>

      <SearchBar
        allowClear
        placeholder={t('featureGates.exclude.searchList')}
        value={keyword}
        variant={'filled'}
        onInputChange={setKeyword}
      />

      {error ? (
        <Text fontSize={12} type={'secondary'}>
          {t('featureGates.exclude.loadFailed')}
        </Text>
      ) : null}

      {isResolving ? (
        <Center height={160}>
          <Spin />
        </Center>
      ) : excludeUserIds.length === 0 ? (
        <Empty description={t('featureGates.exclude.emptyList')} />
      ) : visiblePeople.length === 0 ? (
        <Empty description={t('featureGates.exclude.noMatch')} />
      ) : (
        <Flexbox>
          {visiblePeople.map((person) => (
            <ExcludeRow key={person.userId} person={person} onRemove={handleRemove} />
          ))}
        </Flexbox>
      )}
    </Flexbox>
  );
});

ExcludeUsersContent.displayName = 'AdminFeatureGateExcludeContent';

interface ExcludeUsersDrawerProps {
  excludeUserIds: string[];
  gateId: AdminConsoleFeatureGateId | null;
  onClose: () => void;
  onSave: (userIds: string[]) => Promise<boolean>;
}

const ExcludeUsersDrawer = memo<ExcludeUsersDrawerProps>(
  ({ gateId, excludeUserIds, onClose, onSave }) => {
    const { t } = useTranslation('adminConsole');
    const copy = gateId ? GATE_COPY[gateId] : null;

    return (
      <Drawer
        open={Boolean(gateId)}
        placement={'right'}
        title={copy ? t('featureGates.exclude.drawerTitle', { name: t(copy.nameKey) }) : undefined}
        width={560}
        onClose={onClose}
      >
        {gateId ? (
          <ExcludeUsersContent excludeUserIds={excludeUserIds} key={gateId} onSave={onSave} />
        ) : null}
      </Drawer>
    );
  },
);

ExcludeUsersDrawer.displayName = 'AdminFeatureGateExcludeDrawer';

export default ExcludeUsersDrawer;
