# 工作项字段与查询

## 常用字段 referenceName

工具返回的是精简视图（`id / title / state / workItemType / assignedTo / changedDate`），下面这些 referenceName 用于读懂底层字段、以及在创建任务时填 `/fields/<referenceName>`。

| 中文名 | referenceName | 类型 |
| --- | --- | --- |
| 标题 | `System.Title` | 文本 |
| 工作项类型 | `System.WorkItemType` | 文本（`需求` / `任务` / `Bug` / `用户情景` …） |
| 状态 | `System.State` | 文本，取值随流程模板 |
| 指派给 | `System.AssignedTo` | 标识（对象或字符串，见下） |
| 区域路径 | `System.AreaPath` | 树路径 |
| 迭代路径 | `System.IterationPath` | 树路径 |
| 创建者 / 修改者 | `System.CreatedBy` / `System.ChangedBy` | 标识 |
| 创建时间 / 修改时间 | `System.CreatedDate` / `System.ChangedDate` | 时间 |
| 描述 | `System.Description` | HTML 文本 |
| 优先级 | `Microsoft.VSTS.Common.Priority` | 1–4，越小越紧急 |
| 活动 | `Microsoft.VSTS.Common.Activity` | 文本（`开发` / `测试` / `设计` …） |
| 初始估计 | `Microsoft.VSTS.Scheduling.OriginalEstimate` | 数字（人天） |
| 剩余工作 | `Microsoft.VSTS.Scheduling.RemainingWork` | 数字（人天） |
| 已完成工作 | `Microsoft.VSTS.Scheduling.CompletedWork` | 数字（人天） |
| 目标日期 | `Microsoft.VSTS.Scheduling.TargetDate` | 时间 |
| 父项关联 | `System.LinkTypes.Hierarchy-Reverse` | relation，指向父项 |

## 状态语义

各项目模板的状态名不完全一样，但有固定的「打开 / 关闭」语义。服务器在 `listMyOpenItems` 里默认排除这些关闭态：

`已关闭`、`关闭`、`已完成`、`已取消`、`已移除`、`已拒绝`、`Closed`、`Done`、`Removed`、`Cancelled`、`Rejected`、`Abandoned`

- `新建` / `New`、`激活` / `Active`、`进行中` / `In Progress`、`已解决` / `Resolved` → 属于未完成，会被返回
- `已解决` 语义分歧最大：有的团队把它当「待验证的未完成」，有的当「做完」。用户抱怨答案里混进已完成的条目时，用 `excludeStates` 显式加上 `已解决`
- RSMP 的 `任务` 流转一般是 `新建 → 进行中 → 已完成`，`Bug` 多一档 `已解决`
- 状态名区分大小写，`closed` 不会匹配 `Closed`

## 查询套路

下层是 WIQL，但**工具只接受结构化参数，不接受原始 WIQL**（服务端拼装并校验）。下面片段说明每种意图落到哪些参数上：

```text
我有哪些没完成的任务
→ listMyOpenItems()                                  # 含 [System.AssignedTo] = @Me 和关闭态排除

RSMP 里指派给我的 Bug
→ queryWorkItems({ project: 'RSMP', assignedTo: '@Me', types: ['Bug'] })

本周一之后动过的、未关闭的
→ listMyOpenItems({ changedSince: '2026-12-01' })

迭代 5-2026（含子迭代）下的任务
→ listMyOpenItems({ iteration: 'RSMP\\迭代5-2026', types: ['任务'] })

最近改动的前 50 条
→ queryWorkItems({ orderBy: 'changed', top: 50 })

已知 id 查详情
→ getWorkItem({ ids: [1475545, 1476865] })
```

拼装后的 WIQL 长这样，便于对照排错：

```sql
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = 'RSMP'
  AND [System.AssignedTo] = @Me
  AND [System.State] NOT IN ('已关闭', '已完成', ...)
  AND [System.IterationPath] UNDER 'RSMP\迭代5-2026'
ORDER BY [System.ChangedDate] DESC
```

- `UNDER` 含子路径，`=` 只匹配自身；区域/迭代用 `UNDER` 才是常见期望
- `@Me` 由服务端替换成绑定账号在该集合上的身份，**不是**当前登录的 LobeHub 账号
- 单页上限 1000，默认 200；返回 `truncated: true` 说明还有更多。`total` 是本次返回的条数，不是总匹配数——TFS 不提供后者
- 工具视图的字段只有 `id / title / state / workItemType / assignedTo / changedDate`；状态语义与下面这些 referenceName 用于读懂底层，不是工具的直接入参

## System.AssignedTo 可能是对象或字符串

`System.AssignedTo` 是标识字段，6.0 的 `workitems` 详情接口通常返回对象：

```json
{ "displayName": "李超", "uniqueName": "TELLHOW\\lichao", "id": "..." }
```

但 WIQL 结果、某些 `2.0` 响应、以及手工拼的字段里可能是纯字符串 `"李超 <TELLHOW\\lichao>"`。

- 工具已在服务端把该字段归一成 `assignedTo` 字符串（优先 `displayName`，回退 `uniqueName`），模型侧不用判断类型
- 反方向要注意：用 `assignedTo` 过滤时传**显示名或唯一名都可以**，但传 `李超 <TELLHOW\lichao>` 这种带尖括号的完整形态可能匹配不上，优先传唯一名
- 创建/更新时写 `System.AssignedTo` 用 `显示名 <唯一名>` 形态，例如 `李超 <TELLHOW\\lichao>`

## 错误码对照（排错用，调用方不需要也不应该接触连接细节）

- 认证发生在服务端进程内，**凭据不出服务端**：模型、设备、沙箱、日志都拿不到用户名、密码或 PAT
- API 版本统一 `6.0`
- 返回 `401` / `403` → 绑定账号失效或没有该集合权限，让用户去「设置 → TFS / Azure DevOps」重连
- 返回 `404` → 多半是接口层级用错（collection 级 vs project 级），而不是项目不存在
- 返回 `TF401320` → 字段校验失败，见 `references/rsmp.md`
- 返回 `truncated: true` → 不是错误，是分页到了上限，见上文「查询套路」