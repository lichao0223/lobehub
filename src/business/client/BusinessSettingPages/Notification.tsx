'use client';

import type { NotificationSettings } from '@lobechat/types';
import { Button, Icon, List, Spin, Switch } from '@lobehub/ui';
import { Form, type FormFieldProps, type FormGroupItem, useForm } from '@lobehub/ui/form';
import { LinkIcon, Trash2Icon } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import useSWR from 'swr';

import AsyncError from '@/components/AsyncError';
import { FORM_STYLE } from '@/const/layoutTokens';
import { PlatformAvatar } from '@/features/Messenger/constants';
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
 * The visible card title. The channel rides the Telegram pipeline but is the
 * company IM brand — the required visible wording is 御风IM (CUST-032), so
 * write it directly instead of deriving it from the product name 御风Hub.
 */
const IM_DISPLAY_NAME = '御风IM';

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
  const navigate = useNavigate();

  messengerActions.useFetchPlatforms();
  messengerActions.useFetchLinks();
  const links = useMessengerStore(messengerSelectors.linksByPlatform(IM_PLATFORM));
  const link = links?.[0];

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

  // Web-side bind: mint a pending link token, then jump to /verify-im with the
  // same query shape the IM bot's /start deep link produces — one confirm page
  // for both entry paths. Coming back (or the success page's return link)
  // refetches the link list, which flips the card to the linked state.
  const [linking, setLinking] = useState(false);

  const handleLink = async () => {
    setLinking(true);
    try {
      const { randomId } = await lambdaClient.messenger.createLinkToken.mutate({
        platform: IM_PLATFORM,
      });
      const params = new URLSearchParams({
        im_type: IM_PLATFORM,
        random_id: randomId,
        utm_source: 'messenger_tg',
      });
      navigate(`/verify-im?${params.toString()}`);
    } finally {
      setLinking(false);
    }
  };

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
                icon={linking ? <Spin size={'small'} /> : <Icon icon={LinkIcon} />}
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
              <SettingsSearchAnchor id={'notification-im'}>{IM_DISPLAY_NAME}</SettingsSearchAnchor>
            ),
            // @lobehub/ui List hides row actions (display:none) unless the
            // item opts in with showAction — without it the bind/unbind
            // button renders with zero size.
            showAction: true,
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
