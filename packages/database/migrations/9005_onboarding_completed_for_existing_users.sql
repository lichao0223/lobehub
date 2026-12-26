-- CUST-019：账号 onboarding 闸门重新打开（单页 TFS 绑定向导）。
-- 迁移执行时刻库里已有的账号都视为「已引导完成」，否则他们会全被拦进向导。
-- 之后新注册的账号 onboarding 为 NULL，正常进入 /onboarding。
UPDATE "users"
SET "onboarding" = COALESCE("onboarding", '{}'::jsonb) || jsonb_build_object(
  'version', 2,
  'finishedAt', to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
WHERE "onboarding" ->> 'finishedAt' IS NULL;
