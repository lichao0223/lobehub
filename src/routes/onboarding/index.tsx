/**
 * CUST-019：fork 用单页 TFS 绑定向导替代上游的多步账号引导。
 * 页面实现放在 fork 命名空间 `src/features/TfsOnboarding/`，
 * `@/features/Onboarding/**` 原样保留，便于跟上游合并。
 */
export { default } from '@/features/TfsOnboarding';
