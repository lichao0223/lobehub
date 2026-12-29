import type { MessengerPlatformDefinition } from '../types';
import { MessengerYufengBinder } from './binder';

export const yufeng: MessengerPlatformDefinition = {
  // SystemBot Yufeng is delivered via the gateway's webhook pushes (v6 A2).
  connectionMode: 'webhook',
  createBinder: () => new MessengerYufengBinder(),
  id: 'yufeng',
  name: 'Yufeng',
};
