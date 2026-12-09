'use client';

import {
  Button,
  createModal,
  Flexbox,
  Input,
  ModalFooter,
  Text,
  TextArea,
  useModalContext,
} from '@lobehub/ui';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export interface OpenBulkActionModalOptions {
  /**
   * The word the admin has to retype (case-insensitive) to arm the action.
   * Omitted when the input is a free-text reason instead — both arm the same
   * way: the confirm button stays disabled until the input is valid.
   */
  confirmWord?: string;
  description: string;
  okText: string;
  onSubmit: (value: string) => Promise<void>;
  placeholder: string;
  title: string;
}

const BulkActionContent = memo<Omit<OpenBulkActionModalOptions, 'title'>>(
  ({ confirmWord, description, okText, onSubmit, placeholder }) => {
    const { t } = useTranslation('common');
    const { close } = useModalContext();
    const [value, setValue] = useState('');
    const [loading, setLoading] = useState(false);

    const armed = confirmWord
      ? value.trim().toLowerCase() === confirmWord.toLowerCase()
      : value.trim().length > 0;

    const submit = async () => {
      if (!armed || loading) return;
      setLoading(true);
      try {
        await onSubmit(value.trim());
        close();
      } catch {
        // The caller already reported the failure; keep the dialog and its input open.
      } finally {
        setLoading(false);
      }
    };

    return (
      <>
        <Flexbox gap={12} paddingBlock={8} paddingInline={16}>
          <Text type={'secondary'}>{description}</Text>
          {confirmWord ? (
            <Input
              autoFocus
              disabled={loading}
              placeholder={placeholder}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              onPressEnter={submit}
            />
          ) : (
            <TextArea
              autoFocus
              disabled={loading}
              placeholder={placeholder}
              rows={3}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </Flexbox>
        <ModalFooter>
          <Flexbox horizontal gap={8} justify={'flex-end'}>
            <Button disabled={loading} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              danger={!confirmWord}
              disabled={!armed}
              loading={loading}
              variant={confirmWord ? 'destructive' : 'outline'}
              onClick={submit}
            >
              {okText}
            </Button>
          </Flexbox>
        </ModalFooter>
      </>
    );
  },
);

BulkActionContent.displayName = 'AdminUserBulkActionContent';

/**
 * `confirmModal` freezes `okButtonProps` when it opens, so a typed confirmation
 * cannot enable its OK button. `createModal` + an in-content footer is the
 * repo's pattern for exactly this (see `WorkspaceSetting/Labels/DeleteLabelModal`).
 */
export const openBulkActionModal = ({ title, ...props }: OpenBulkActionModalOptions) => {
  createModal({
    content: <BulkActionContent {...props} />,
    footer: null,
    styles: { content: { padding: 0 } },
    title,
    width: 440,
  });
};
