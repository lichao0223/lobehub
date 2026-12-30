import type { RouteObject } from 'react-router';

import { dynamicElement, dynamicLayout, ErrorBoundary } from '@/utils/router';

const userManagementElement = dynamicElement(
  () => import('@/routes/(main)/admin/users'),
  'Desktop > Admin > Users',
);

const devicesElement = dynamicElement(
  () => import('@/routes/(main)/admin/devices'),
  'Desktop > Admin > Devices',
);

const deviceDetailElement = dynamicElement(
  () => import('@/routes/(main)/admin/devices/detail'),
  'Desktop > Admin > Device detail',
);

const workspacesElement = dynamicElement(
  () => import('@/routes/(main)/admin/workspaces'),
  'Desktop > Admin > Workspaces',
);

const modelServiceElement = dynamicElement(
  () => import('@/routes/(main)/admin/model-service'),
  'Desktop > Admin > Model service',
);

const networkProxyElement = dynamicElement(
  () => import('@/routes/(main)/admin/network-proxy'),
  'Desktop > Admin > Network proxy',
);

const imGatewayElement = dynamicElement(
  () => import('@/routes/(main)/admin/im-gateway'),
  'Desktop > Admin > IM gateway',
);

const nasSourcesElement = dynamicElement(
  () => import('@/routes/(main)/admin/nas-sources'),
  'Desktop > Admin > NAS sources',
);

const labsElement = dynamicElement(
  () => import('@/routes/(main)/admin/labs'),
  'Desktop > Admin > Labs',
);

const taskTemplatesElement = dynamicElement(
  () => import('@/routes/(main)/admin/task-templates'),
  'Desktop > Admin > Task templates',
);

const featureGatesElement = dynamicElement(
  () => import('@/routes/(main)/admin/feature-gates'),
  'Desktop > Admin > Feature gates',
);

/**
 * `/admin` route definition (personal-only, desktop shell).
 *
 * Only the container route is registered in `desktopRouter.shared.tsx`; nested
 * paths live here so the shared router keeps a single-line change. `/admin`
 * itself renders user management (the canonical URL) and `/admin/users` stays
 * as a stable alias for deep links.
 */
export const adminConsoleRoute: RouteObject = {
  children: [
    { element: userManagementElement, index: true },
    { element: userManagementElement, path: 'users' },
    { element: devicesElement, path: 'devices' },
    { element: deviceDetailElement, path: 'devices/:deviceId' },
    { element: workspacesElement, path: 'workspaces' },
    { element: modelServiceElement, path: 'model-service' },
    { element: networkProxyElement, path: 'network-proxy' },
    { element: imGatewayElement, path: 'im-gateway' },
    { element: nasSourcesElement, path: 'nas-sources' },
    { element: labsElement, path: 'labs' },
    { element: taskTemplatesElement, path: 'task-templates' },
    { element: featureGatesElement, path: 'feature-gates' },
  ],
  element: dynamicLayout(() => import('@/routes/(main)/admin'), 'Desktop > Admin', {
    preloadId: 'adminConsole',
  }),
  errorElement: <ErrorBoundary />,
  path: 'admin',
};
