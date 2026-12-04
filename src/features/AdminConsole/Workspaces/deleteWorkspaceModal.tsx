'use client';

import {
  Button,
  createModal,
  Flexbox,
  Input,
  type ModalInstance,
  Text,
  useModalContext,
} from '@lobehub/ui';
import { t } from 'i18next';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface DeleteWorkspaceFormProps {
  /** The typed name must equal this before the delete button unlocks. */
  name: string;
  /** Deletes on the server; a rejection keeps the dialog open. */
  onConfirm: () => Promise<void>;
}

/**
 * The confirmation for an irreversible delete: the workspace name is the only
 * thing between a stray click and somebody's workspace, so the danger button
 * stays inert until it is typed back exactly.
 */
export const DeleteWorkspaceForm = memo<DeleteWorkspaceFormProps>(({ name, onConfirm }) => {
  const { t: translate } = useTranslation('adminConsole');
  const { close } = useModalContext();
  const [typed, setTyped] = useState('');
  const [loading, setLoading] = useState(false);

  const confirmed = typed.trim() === name;

  const submit = async () => {
    if (!confirmed || loading) return;
    setLoading(true);
    try {
      await onConfirm();
      close();
    } catch {
      // A refused delete (still has environments, pending transfer, …) keeps
      // the dialog and the typed name: the reason arrives as a toast, and the
      // admin can retry instead of reopening the menu.
    } finally {
      setLoading(false);
    }
  };

  return (
    <Flexbox gap={12}>
      <Text type={'secondary'}>{translate('workspaces.deleteContent')}</Text>
      <Text>{translate('workspaces.deleteHint', { name })}</Text>
      <Input
        autoFocus
        disabled={loading}
        placeholder={name}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onPressEnter={() => {
          void submit();
        }}
      />
      <Flexbox horizontal gap={8} justify={'flex-end'}>
        <Button disabled={loading} onClick={close}>
          {translate('cancel', { ns: 'common' })}
        </Button>
        <Button
          disabled={!confirmed}
          loading={loading}
          variant={'destructive'}
          onClick={() => {
            void submit();
          }}
        >
          {translate('workspaces.delete')}
        </Button>
      </Flexbox>
    </Flexbox>
  );
});

DeleteWorkspaceForm.displayName = 'AdminDeleteWorkspaceForm';

interface OpenDeleteWorkspaceModalParams {
  name: string;
  /** Deletes on the server; a rejection keeps the dialog open. */
  onConfirm: () => Promise<void>;
}

export const openDeleteWorkspaceModal = ({
  name,
  onConfirm,
}: OpenDeleteWorkspaceModalParams): ModalInstance =>
  createModal({
    content: <DeleteWorkspaceForm name={name} onConfirm={onConfirm} />,
    footer: null,
    maskClosable: true,
    title: t('workspaces.deleteTitle', { name, ns: 'adminConsole' }),
    width: 'min(90vw, 480px)',
  });
