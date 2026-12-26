import { useSearchParams } from 'react-router';

const normalizeErrorCode = (code?: string | null) =>
  (code || 'UNKNOWN').trim().toUpperCase().replaceAll('-', '_');

/**
 * 重试无意义的错误码：「重新登录」跳 `/signin`，而 CUST-019 后那一页只服务管理员账号，
 * 普通用户没有可用的重试入口；封禁类账号更该看到的是「联系管理员」而不是再来一次。
 */
export const NON_RETRYABLE_CODES = new Set([
  'SSO_SIGNUP_DISABLED',
  'SSO_USER_DISABLED',
  'USER_BANNED',
]);

/**
 * 把 `?error=` 解析成页面要的两个值：值得展示的规范化错误码，以及是否给出重试入口。
 */
export const resolveAuthError = (raw: string | null) => {
  const code = normalizeErrorCode(raw);

  return { canRetry: !NON_RETRYABLE_CODES.has(code), code };
};

export const useAuthError = () => {
  const [searchParams] = useSearchParams();
  const raw = searchParams.get('error');

  return { ...resolveAuthError(raw), rawCode: raw };
};
