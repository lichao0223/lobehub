/**
 * CUST-029: SSO 回调侧的同步触发入口。
 *
 * 为什么单独一层：`sso-ticket/index.ts` 是上游文件（CUST-007），改动只允许 1 行；
 * 这个模块静态依赖只有 `debug`，数据库与服务实现全部延后到真正调用时动态加载——
 * 于是 SSO 插件的模块图不变，登录页冷启动也不会因为镜像服务多加载一堆模型代码。
 *
 * 语义：
 * - 未配置 `TELLHOW_GATEWAY_URL`、或本次 profile 没有外部用户 id → 静默跳过；
 * - 同步失败只记日志，绝不影响登录（调用方 `void` 掉 Promise 并挂 catch）。
 */
import debug from 'debug';

const log = debug('lobe-chat:service:external-assistant');

export interface ExternalSyncTriggerParams {
  /** 对端（御风）用户 id，来自 SSO profile。 */
  externalUserId?: string;
  /** 本地 LobeHub 用户 id，同步结果的归属。 */
  userId: string;
}

/**
 * 触发一次异步全量同步。
 *
 * 返回 Promise 供测试等待；生产调用方不 await（登录不能等同步跑完）。
 */
export const triggerExternalAssistantSync = async (
  params: ExternalSyncTriggerParams,
): Promise<void> => {
  const externalUserId = params.externalUserId?.trim();

  if (!externalUserId) {
    log('skip external assistant sync: profile has no external user id');
    return;
  }

  if (!process.env.TELLHOW_GATEWAY_URL?.trim()) {
    log('skip external assistant sync: TELLHOW_GATEWAY_URL is not configured');
    return;
  }

  try {
    const [{ getServerDB }, { syncExternalAssistants }] = await Promise.all([
      import('@lobechat/database'),
      import('./index'),
    ]);

    const db = await getServerDB();
    const summary = await syncExternalAssistants({ externalUserId, userId: params.userId }, { db });

    log(
      'external assistant sync for user %s: status=%s created=%d updated=%d deleted=%d%s',
      params.userId,
      summary.status,
      summary.created,
      summary.updated,
      summary.deleted,
      summary.error ? ` error=${summary.error}` : '',
    );
  } catch (error) {
    log('external assistant sync threw for user %s: %o', params.userId, error);
    throw error;
  }
};
