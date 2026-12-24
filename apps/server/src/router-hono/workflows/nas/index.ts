import { Hono } from 'hono';

import { getServerDB } from '@/database/core/db-adaptor';
import { sweepNasBindings } from '@/server/services/nas/sweep';

import { qstashAuth } from '../middlewares/qstashAuth';

export const nasWorkflowApp = new Hono();
nasWorkflowApp.post('/sweep', qstashAuth(), async (c) =>
  c.json(await sweepNasBindings(await getServerDB())),
);
