-- CUST-023：TFS 绑定唯一性约束的管理员豁免。
-- 原约束：一个 TFS 账号全局只能绑一个 LobeHub 用户（provider + external_user_id 唯一索引）。
-- 新约束：唯一性只约束普通用户行。管理员绑定（is_admin = true）不占坑也不被坑卡住——
-- 管理员绑过的账号普通用户仍可绑定，普通用户绑过的账号管理员仍可绑定；
-- 两个普通用户共享同一账号仍被该 partial 唯一索引在写入层硬拒绝。

-- 1. 豁免标记列。冗余自 users.role（is_admin = role = 'admin'），
--    因为 PG partial index 谓词只能引用本表列，不能含子查询。
ALTER TABLE "scm_identities" ADD COLUMN IF NOT EXISTS "is_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- 2. 唯一索引改 partial：只约束普通用户行。先删后建保证幂等。
DROP INDEX IF EXISTS "scm_identities_provider_external_user_unique";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "scm_identities_provider_external_user_unique"
  ON "scm_identities" USING btree ("provider","external_user_id") WHERE not "scm_identities"."is_admin";--> statement-breakpoint
-- 3. 回填：绑定时刻是管理员的存量行标记为豁免（9005 同款回填先例）。
--    幂等：is_admin 已为 true 的行不受影响。
UPDATE "scm_identities"
SET "is_admin" = TRUE
FROM "users"
WHERE "scm_identities"."user_id" = "users"."id"
  AND "users"."role" = 'admin'
  AND "scm_identities"."is_admin" = FALSE;
