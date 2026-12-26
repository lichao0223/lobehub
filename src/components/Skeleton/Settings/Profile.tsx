'use client';

import { isDesktop } from '@lobechat/const';
import { Flexbox, Text } from '@lobehub/ui';
import { Form } from '@lobehub/ui/form';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { media } from '@lobehub/ui/stylex/media.stylex';
import * as stylex from '@stylexjs/stylex';
import { type ReactNode } from 'react';

import { useServerConfigStore } from '@/store/serverConfig';
import { serverConfigSelectors } from '@/store/serverConfig/selectors';
import { useUserStore } from '@/store/user';
import { authSelectors, userProfileSelectors } from '@/store/user/selectors';

import SkeletonBar from '../Bar';
import { useSkeletonText } from './useSkeletonText';

const styles = stylex.create({
  action: { flexShrink: 0, marginInlineStart: 'auto' },
  body: {
    display: 'flex',
    flex: '1',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'space-between',
    minWidth: '0',
  },
  divider: {
    width: '100%',
    height: '1px',
    backgroundColor: cssVar.colorBorderSecondary,
    backgroundImage: 'none',
  },
  label: {
    flexGrow: { default: 0, [media.md]: 0 },
    flexShrink: { default: 0, [media.md]: 0 },
    flexBasis: { default: '160px', [media.md]: 'auto' },
  },
  row: {
    display: 'flex',
    gap: { default: '24px', [media.md]: '12px' },
    alignItems: { default: 'center', [media.md]: 'stretch' },
    minHeight: '48px',
    paddingBlock: '16px',
    flexDirection: { default: null, [media.md]: 'column' },
  },
});

interface SettingsProfileRowSkeletonProps {
  action?: boolean;
  actionNode?: ReactNode;
  body?: ReactNode;
  bodyWidth?: number;
  height?: number;
  /** The row's real label; static copy renders as text instead of a bar. */
  label?: ReactNode;
  labelWidth?: number;
}

export const SettingsProfileRowSkeleton = ({
  action = true,
  actionNode,
  body,
  bodyWidth = 160,
  height,
  label,
  labelWidth = 80,
}: SettingsProfileRowSkeletonProps) => (
  <div
    className={stylex.props(styles.row).className}
    style={height ? { minHeight: height } : undefined}
  >
    <div {...stylex.props(styles.label)}>
      {label === undefined ? (
        <SkeletonBar height={22} width={labelWidth} />
      ) : (
        <Text strong>{label}</Text>
      )}
    </div>
    <div {...stylex.props(styles.body)}>
      {body === undefined ? <SkeletonBar height={22} width={bodyWidth} /> : body}
      {action && (
        <div {...stylex.props(styles.action)}>
          {actionNode ?? <SkeletonBar height={22} width={80} />}
        </div>
      )}
    </div>
  </div>
);

/**
 * The profile tab's account group: same title and row labels as the settled
 * group, with placeholders only for the user's values. Rows the settled page
 * shows conditionally (passkey, email) follow the same conditions.
 */
const SettingsProfileSkeleton = () => {
  const isLogin = useUserStore(authSelectors.isLogin);
  const email = useUserStore(userProfileSelectors.email);
  const disableEmailPassword = useServerConfigStore(serverConfigSelectors.disableEmailPassword);
  const text = useSkeletonText('auth');
  const label = (key: string, width: number) => {
    const node = text(key, width, 22);
    return typeof node === 'string' ? node : undefined;
  };
  const showPassword = !isDesktop && isLogin && !disableEmailPassword;

  return (
    <Form.Group
      aria-busy
      collapsible={false}
      data-testid={'settings-profile-skeleton'}
      title={text('profile.account', 80, 18)}
      variant={'filled'}
    >
      <Flexbox>
        <SettingsProfileRowSkeleton
          actionNode={<SkeletonBar height={40} radius={'50%'} width={40} />}
          body={null}
          height={72}
          label={label('profile.avatar', 48)}
        />
        <div {...stylex.props(styles.divider)} />
        <SettingsProfileRowSkeleton
          action={false}
          bodyWidth={194}
          height={68}
          label={label('profile.fullName', 72)}
          labelWidth={72}
        />
        {showPassword && (
          <>
            <div {...stylex.props(styles.divider)} />
            <SettingsProfileRowSkeleton
              action={false}
              label={label('profile.passkey.title', 64)}
              labelWidth={64}
            />
          </>
        )}
        {isLogin && email && (
          <>
            <div {...stylex.props(styles.divider)} />
            <SettingsProfileRowSkeleton
              bodyWidth={184}
              height={54}
              label={label('profile.email', 96)}
              labelWidth={96}
            />
          </>
        )}
        {isLogin && !isDesktop && (
          <>
            <div {...stylex.props(styles.divider)} />
            <SettingsProfileRowSkeleton
              action={false}
              bodyWidth={120}
              label={label('profile.sso.providers', 96)}
              labelWidth={96}
            />
          </>
        )}
      </Flexbox>
    </Form.Group>
  );
};

export default SettingsProfileSkeleton;
