'use client';

import { Flexbox, Tag } from '@lobehub/ui';
import {
  Building2,
  CalendarClock,
  FlaskConical,
  HardDrive,
  MessageSquareCode,
  MonitorSmartphone,
  Network,
  Server,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import NavItem from '@/features/NavPanel/components/NavItem';
import SectionTitle from '@/features/NavPanel/components/SectionTitle';
import { useActiveLocation } from '@/hooks/useActiveLocation';

const USERS_PATH = '/admin';
const DEVICES_PATH = '/admin/devices';
const WORKSPACES_PATH = '/admin/workspaces';
const MODEL_SERVICE_PATH = '/admin/model-service';
const NETWORK_PROXY_PATH = '/admin/network-proxy';
const IM_GATEWAY_PATH = '/admin/im-gateway';
const NAS_SOURCES_PATH = '/admin/nas-sources';
const LABS_PATH = '/admin/labs';
const TASK_TEMPLATES_PATH = '/admin/task-templates';
const FEATURE_GATES_PATH = '/admin/feature-gates';

const Body = memo(() => {
  const { t } = useTranslation('adminConsole');
  const { t: tCommon } = useTranslation('common');
  const { pathname } = useActiveLocation();

  const usersActive = pathname === USERS_PATH || pathname.startsWith(`${USERS_PATH}/users`);
  const devicesActive = pathname.startsWith(DEVICES_PATH);
  const workspacesActive = pathname.startsWith(WORKSPACES_PATH);
  const modelServiceActive = pathname.startsWith(MODEL_SERVICE_PATH);
  const networkProxyActive = pathname.startsWith(NETWORK_PROXY_PATH);
  const imGatewayActive = pathname.startsWith(IM_GATEWAY_PATH);
  const nasSourcesActive = pathname.startsWith(NAS_SOURCES_PATH);
  const labsActive = pathname.startsWith(LABS_PATH);
  const taskTemplatesActive = pathname.startsWith(TASK_TEMPLATES_PATH);
  const featureGatesActive = pathname.startsWith(FEATURE_GATES_PATH);

  return (
    <Flexbox gap={4} paddingInline={4}>
      <Flexbox gap={1} paddingBlock={1}>
        <SectionTitle>{t('group.management')}</SectionTitle>
        <Link to={USERS_PATH}>
          <NavItem active={usersActive} icon={Users} title={t('nav.users')} />
        </Link>
        <Link to={DEVICES_PATH}>
          <NavItem active={devicesActive} icon={MonitorSmartphone} title={t('nav.devices')} />
        </Link>
        <Link to={WORKSPACES_PATH}>
          <NavItem active={workspacesActive} icon={Building2} title={t('nav.workspaces')} />
        </Link>
        <Link to={MODEL_SERVICE_PATH}>
          <NavItem active={modelServiceActive} icon={Server} title={t('nav.modelService')} />
        </Link>
        <Link to={NETWORK_PROXY_PATH}>
          <NavItem active={networkProxyActive} icon={Network} title={t('nav.networkProxy')} />
        </Link>
        <Link to={IM_GATEWAY_PATH}>
          <NavItem active={imGatewayActive} icon={MessageSquareCode} title={t('nav.imGateway')} />
        </Link>
        <Link to={NAS_SOURCES_PATH}>
          <NavItem
            active={nasSourcesActive}
            icon={HardDrive}
            title={t('nav.nasSources')}
            slots={{
              titleSuffix: (
                <Tag size={'small'} variant={'borderless'}>
                  {tCommon('new')}
                </Tag>
              ),
            }}
          />
        </Link>
        <Link to={TASK_TEMPLATES_PATH}>
          <NavItem
            active={taskTemplatesActive}
            icon={CalendarClock}
            title={t('nav.taskTemplates')}
          />
        </Link>
        <Link to={FEATURE_GATES_PATH}>
          <NavItem
            active={featureGatesActive}
            icon={SlidersHorizontal}
            title={t('nav.featureGates')}
          />
        </Link>
        <Link to={LABS_PATH}>
          <NavItem active={labsActive} icon={FlaskConical} title={t('nav.labs')} />
        </Link>
      </Flexbox>
    </Flexbox>
  );
});

Body.displayName = 'AdminConsoleBody';

export default Body;
