import { BRANDING_NAME } from '@lobechat/business-const';
import type { NotificationSettings } from '@lobechat/types';
import { Button, Icon, List, Switch } from '@lobehub/ui';
import { Form, type FormFieldProps, type FormGroupItem, useForm } from '@lobehub/ui/form';
import { LinkIcon, Trash2Icon } from 'lucide-react';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';

import AsyncError from '@/components/AsyncError';
import { FORM_STYLE } from '@/const/layoutTokens';
import { PlatformAvatar } from '@/features/Messenger/constants';
import { createMessengerLinkModal } from '@/features/Messenger/LinkModal';
import { SettingsSearchAnchor } from '@/features/SettingsSearch/anchor';
import { lambdaClient } from '@/libs/trpc/client';
import { messengerActions, messengerSelectors, useMessengerStore } from '@/store/messenger';

/**
 * The fork's single IM channel rides the Telegram pipeline (S1 made the API
 * base configurable), so channel settings read/write
 * `im.platforms.telegram`. Other messenger platforms stay server-side
 * capable but are deliberately never surfaced here.
 */
const IM_PLATFORM = 'telegram';

/**
 * Per-type switches, grouped by the category ids the delivery pipeline reads
 * from `items[category][type]`. Mirrors the notification.inbox scenario
 * inventory this fork ships (see `notification.item.*` locale keys).
 */
const IM_ITEM_GROUPS = [
  {
    category: 'schedule',
    items: ['agent_cron_job_completed', 'agent_cron_job_failed', 'agent_task_run_failed'],
  },
  { category: 'agent', items: ['agent_intervention_required'] },
] as const;

const Notification = memo(() => {
  const { t } = useTranslation('setting');
  const form = useForm();

  messengerActions.useFetchPlatforms();
  messengerActions.useFetchLinks();
  const platforms = useMessengerStore(messengerSelectors.platforms);
  const links = useMessengerStore(messengerSelectors.linksByPlatform(IM_PLATFORM));
  const link = links?.[0];
  const botUsername = platforms?.find((p) => p.id === IM_PLATFORM)?.botUsername;

  const settingsSWR = useSWR<NotificationSettings>('user:notification-settings', () =>
    lambdaClient.user.getNotificationSettings.query(),
  );
  const settings = settingsSWR.data;
  const imSettings = settings?.im?.platforms?.[IM_PLATFORM];

  const patch = useMemo(
    () => async (next: NotificationSettings) => {
      await lambdaClient.user.updateNotificationSettings.mutate(next);
      void settingsSWR.mutate();
    },
    [settingsSWR],
  );

  const setChannelEnabled = (enabled: boolean) =>
    patch({ im: { platforms: { [IM_PLATFORM]: { enabled } } } });

  const setItemEnabled = (
    category: (typeof IM_ITEM_GROUPS)[number]['category'],
    item: string,
    enabled: boolean,
  ) =>
    patch({ im: { platforms: { [IM_PLATFORM]: { items: { [category]: { [item]: enabled } } } } } });

  const setContent = (scheduledTaskSummary: boolean) =>
    patch({ content: { scheduledTaskSummary } });

  const handleUnlink = async () => {
    await lambdaClient.messenger.unlink.mutate({ platform: IM_PLATFORM });
    void messengerActions.refreshConnections();
  };

  const handleLink = () =>
    createMessengerLinkModal({ botUsername, name: BRANDING_NAME, platform: 'telegram' });

  if (settingsSWR.error) {
    return <AsyncError error={settingsSWR.error} variant={'block'} onRetry={settingsSWR.mutate} />;
  }

  const typeItems: FormFieldProps[] = [
    {
      children: (
        <Switch
          checked={imSettings?.enabled ?? true}
          loading={!settings}
          onChange={setChannelEnabled}
        />
      ),
      desc: t('notification.im.desc'),
      label: t('notification.enabled'),
      minWidth: undefined,
    },
    ...IM_ITEM_GROUPS.flatMap(({ category, items }) =>
      items.map((item) => ({
        children: (
          <Switch
            checked={imSettings?.items?.[category]?.[item] ?? true}
            loading={!settings}
            onChange={(enabled: boolean) => setItemEnabled(category, item, enabled)}
          />
        ),
        label: t(`notification.item.${item}` as never),
        minWidth: undefined,
      })),
    ),
  ];

  const groups: FormGroupItem[] = [
    {
      children: typeItems,
      title: t('notification.im.title'),
    },
    {
      children: [
        {
          children: (
            <Switch
              checked={settings?.content?.scheduledTaskSummary ?? true}
              loading={!settings}
              onChange={setContent}
            />
          ),
          desc: t('notification.content.scheduledTaskSummary.desc'),
          label: t('notification.content.scheduledTaskSummary.title'),
          minWidth: undefined,
        },
      ],
      title: t('notification.content.title'),
    },
  ];

  return (
    <>
      <List
        items={[
          {
            actions: link ? (
              <Button danger icon={<Icon icon={Trash2Icon} />} size="small" onClick={handleUnlink}>
                {t('notification.im.unlink')}
              </Button>
            ) : (
              <Button
                icon={<Icon icon={LinkIcon} />}
                size="small"
                type="primary"
                onClick={handleLink}
              >
                {t('notification.im.link')}
              </Button>
            ),
            avatar: <PlatformAvatar platform={IM_PLATFORM} size={40} />,
            description: link?.platformUsername
              ? t('notification.im.linkedAs', { account: link.platformUsername })
              : t('notification.im.unlinked'),
            key: 'im-channel',
            label: (
              <SettingsSearchAnchor id={'notification-im'}>{BRANDING_NAME}</SettingsSearchAnchor>
            ),
          },
        ]}
      />

      <Form
        collapsible={false}
        form={form}
        items={groups}
        itemsType={'group'}
        variant={'filled'}
        {...FORM_STYLE}
      />
    </>
  );
});

Notification.displayName = 'BusinessNotification';

export default Notification;
