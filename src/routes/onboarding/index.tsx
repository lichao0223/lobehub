import { Navigate } from 'react-router';

/**
 * CUST-019：账号 onboarding 向导已关闭（`SKIP_ACCOUNT_ONBOARDING`）。
 * `/onboarding` 保留路由注册但直接回首页，`@/features/Onboarding/**` 整份保留，
 * 便于后续跟上游合并时恢复。
 */
const OnboardingIndexRedirect = () => <Navigate replace to="/" />;

export default OnboardingIndexRedirect;
