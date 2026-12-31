# 工作项字段与查询

## 常用字段 referenceName

工具返回的字段分两类：身份与时间（`id / title / state / workItemType / assignedTo / changedDate`），以及该类型定义了的 `targetDate / closedDate / completedWork / originalEstimate / remainingWork / storyPoints / effort`（有值才出现）。下面这些 referenceName 用于读懂底层字段、写过滤参数，以及创建时作为 `fields` 的键。

| 中文名              | referenceName                                | 类型                                                            |
| ------------------- | -------------------------------------------- | --------------------------------------------------------------- |
| 标题                | `System.Title`                               | 文本                                                            |
| 工作项类型          | `System.WorkItemType`                        | 文本（如 `需求` / `任务` / `Bug` / `用户情景`，以项目模板为准） |
| 状态                | `System.State`                               | 文本，取值随流程模板                                            |
| 指派给              | `System.AssignedTo`                          | 标识（对象或字符串，见下）                                      |
| 区域路径            | `System.AreaPath`                            | 树路径                                                          |
| 迭代路径            | `System.IterationPath`                       | 树路径                                                          |
| 创建者 / 修改者     | `System.CreatedBy` / `System.ChangedBy`      | 标识                                                            |
| 创建时间 / 修改时间 | `System.CreatedDate` / `System.ChangedDate`  | 时间                                                            |
| 描述                | `System.Description`                         | HTML 文本                                                       |
| 优先级              | `Microsoft.VSTS.Common.Priority`             | 1–4，越小越紧急                                                 |
| 活动                | `Microsoft.VSTS.Common.Activity`             | 文本（如 `开发` / `测试` / `设计`）                             |
| 初始估计            | `Microsoft.VSTS.Scheduling.OriginalEstimate` | 数字（人天）                                                    |
| 剩余工作            | `Microsoft.VSTS.Scheduling.RemainingWork`    | 数字（人天）                                                    |
| 已完成工作          | `Microsoft.VSTS.Scheduling.CompletedWork`    | 数字（人天）                                                    |
| 故事点              | `Microsoft.VSTS.Scheduling.StoryPoints`      | 数字（用户情景）                                                |
| 工作量              | `Microsoft.VSTS.Scheduling.Effort`           | 数字（用户情景）                                                |
| 目标日期            | `Microsoft.VSTS.Scheduling.TargetDate`       | 时间                                                            |
| 关闭日期            | `Microsoft.VSTS.Common.ClosedDate`           | 时间                                                            |
| 父项关联            | `System.LinkTypes.Hierarchy-Reverse`         | relation，指向父项                                              |

工具视图直接返回的键：`targetDate`（目标日期）、`closedDate`（关闭日期）、`completedWork`（已完成工作）、`originalEstimate`（初始估计）、`remainingWork`（剩余工作）、`storyPoints`（故事点）、`effort`（工作量）。字段随工作项类型而变：`任务` 有工时三件套，`用户情景` 有故事点 / 工作量；没回的键就是该条没有值（或该类型没有这个字段），不要当成 0。

## 创建前读取字段元数据

每个项目、每种工作项类型的必填字段都可能不同，**不要把某个项目的字段清单套到其他项目或其他类型上**。创建前先读取目标项目与目标类型的字段元数据：

```text
listWorkItemTypes({ project: 'Project', type: '任务' })
```

返回的字段列表里，每一项包含：

- `referenceName`：提交到 `fields` 时使用的唯一键（如 `System.Description`）
- `name`：字段显示名
- `alwaysRequired`：为 `true` 时，该项目 / 类型要求创建时必须提供
- `helpText`：可选的字段说明
- `allowedValues`：TFS 为该字段声明的可选值列表（只有声明了才有；取值必须从里面选）
- `defaultValue`：TFS 声明的默认值（只有声明了才有；用户未指定时可直接采用）

使用规则：

- `alwaysRequired: true` 的字段必须收齐；`System.Title` 通过 `title` 参数传入，服务端托管的只读字段（如 `System.Id`、`System.State`、`System.WorkItemType`）由 TFS 负责，既不需要也不能从 `fields` 传入
- 提交时把字段放进 `createWorkItem` 的 `fields` 对象，键必须是元数据里出现的 `referenceName`；值只能是字符串、有限数字或布尔值（`false` 和 `0` 都会原样保留）
- 不要提交任意 JSON Patch 路径、元数据未定义的字段、受保护字段或 `System.Title`；服务端会拒绝且不会写入
- 缺少必填字段时，服务端一次性返回全部缺口与提示（含每个字段的 `allowedValues` / `defaultValue`），且**不提交任何内容**；有 `allowedValues` 的只能从列表里选，有 `defaultValue` 且用户未指定时可采用，两者都没有才去问用户，而且一次把全部缺口问完
- 传了可选列表之外的值，TFS 会以 `TF401320` + `invalidListValue` 拒收。这时回到 `allowedValues` 重选，**不要换个近义词反复试**
- **项目自定义字段**：很多项目的必填字段里有自定义字段，它们的 `referenceName` 不是可读英文，而是 `Custom.` 后面跟一段 GUID（形如 `Custom.<guid>`），显示名（如「优先级别」「版本」「需求来源」「是否涉及重点模块」）由项目的字段实例决定。名字可能改、GUID 随项目而变，**不要背任何字段的 GUID 或必填清单**，一切以 `listWorkItemTypes` 返回的元数据为准；自定义字段同样适用 `alwaysRequired` / `allowedValues` / `defaultValue` 规则
- 字段看起来可选（如「说明」「验收条件」）但只要元数据标了 `alwaysRequired: true` 就是必填；反之亦然
- 元数据读取失败（`TFS_METADATA_UNAVAILABLE` 或请求失败）时禁止创建；不要把它当成「没有必填字段」，也不要盲目重试写请求
- 传入 `parentId` 时，只有该类型元数据定义了的区域路径、迭代路径、指派人、目标日期才会从父项继承；用户显式传的值优先，父项补不上的字段仍要向用户确认
- 用户确认前不要调用 `createWorkItem`：先回显类型、标题、父项和每个 `fields` 条目

```json
{
  "fields": {
    "System.Description": "<p>需求正文</p>",
    "System.AssignedTo": "张三 <DOMAIN\\zhangsan>"
  },
  "project": "Project",
  "title": "实现登录",
  "type": "任务"
}
```

上面的字段只是示例；实际必填字段与可提交字段以当前项目 / 类型的 `listWorkItemTypes` 元数据为准。

## 状态语义

各项目模板的状态名不完全一样，但有固定的「打开 / 关闭」语义。服务器在 `listMyOpenItems` 里默认排除这些关闭态：

`已关闭`、`关闭`、`已完成`、`已取消`、`已移除`、`已拒绝`、`Closed`、`Done`、`Removed`、`Cancelled`、`Rejected`、`Abandoned`

- `新建` / `New`、`激活` / `Active`、`进行中` / `In Progress`、`已解决` / `Resolved` → 属于未完成，会被返回
- `已解决` 语义分歧最大：有的团队把它当「待验证的未完成」，有的当「做完」。用户抱怨答案里混进已完成的条目时，用 `excludeStates` 显式加上 `已解决`
- 各类工作项的流转状态以项目流程模板为准（常见模板里 `任务` 与 `Bug` 的状态集合可能不同），不要凭记忆假设
- 状态名区分大小写，`closed` 不会匹配 `Closed`

## 查询套路

下层是 WIQL，但**工具只接受结构化参数，不接受原始 WIQL**（服务端拼装并校验）。下面片段说明每种意图落到哪些参数上：

```text
我有哪些没完成的任务
→ listMyOpenItems()                                  # 含 [System.AssignedTo] = @Me 和关闭态排除

Project 里指派给我的 Bug
→ queryWorkItems({ project: 'Project', assignedTo: '@Me', types: ['Bug'] })

本周一之后动过的、未关闭的
→ listMyOpenItems({ changedSince: '2026-12-01' })

迭代 1（含子迭代）下的任务
→ listMyOpenItems({ iteration: 'Project\\迭代1', types: ['任务'] })

最近改动的前 50 条
→ queryWorkItems({ orderBy: 'changed', top: 50 })

某月关闭、且目标日期也在该月的任务工时合计
→ queryWorkItems({
    project: 'Project', assignedTo: '@Me', types: ['任务'], states: ['已关闭'],
    targetDateFrom: '2026-12-01', targetDateTo: '2026-12-31',
    closedDateFrom: '2026-12-01', closedDateTo: '2026-12-31',
  })
  # 再对返回的每条 completedWork 求和

已知 id 查详情
→ getWorkItem({ ids: [101, 102] })

某项目现在 / 下一个 / 最新迭代
→ listIterations({ project: 'Project' })          # 直接给 current / next / latest + 起止日期

某个迭代（含子迭代）下的任务
→ listIterations({ project: 'Project' }) 拿 path → queryWorkItems({ project: 'Project', iteration: path, types: ['任务'] })
```

- **迭代日期只能来自 `listIterations` 的返回**（每项的 `startDate` / `finishDate`）：不要从迭代名字（序号、年份）推断日期，名字和日期没有必然关系
- `iteration` 传 `listIterations` 返回的 `path` 原样即可；工具按 `UNDER` 匹配，包含子迭代

日期过滤参数一律 `YYYY-MM-DD`：`…From` 含当天，`…To` 也**含当天**（服务端把 `To` 换成次日的开区间，如 `targetDateTo: '2026-12-31'` → `[Microsoft.VSTS.Scheduling.TargetDate] < '2027-01-01'`）。「某月关闭」用 `closedDateFrom` / `closedDateTo`，**不要用 `changedSince` 近似**：本月只是被改过的老任务目标日期在更早的月份，会被 `changedSince` 混进来。

拼装后的 WIQL 长这样，便于对照排错：

```sql
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = 'Project'
  AND [System.AssignedTo] = @Me
  AND [System.State] NOT IN ('已关闭', '已完成', ...)
  AND [System.IterationPath] UNDER 'Project\迭代1'
ORDER BY [System.ChangedDate] DESC
```

- `UNDER` 含子路径，`=` 只匹配自身；区域 / 迭代用 `UNDER` 才是常见期望
- `@Me` 由服务端替换成绑定账号在该集合上的身份，**不是**当前登录的 LobeHub 账号
- 单页上限 1000，默认 200；返回 `truncated: true` 说明还有更多。`total` 是本次返回的条数，不是总匹配数 ——TFS 不提供后者。工具没有翻页游标：大范围查询用 `changedSince` 分时间片或按项目 / 类型分批，不要只把 `top` 拉满
- 工具视图的返回键是 `id / title / state / workItemType / assignedTo / changedDate`，加上有值时出现的 `targetDate / closedDate / completedWork / originalEstimate / remainingWork / storyPoints / effort`；状态语义与上面这些 referenceName 用于读懂底层和填写过滤参数，referenceName 本身不是工具的直接入参

## System.AssignedTo 可能是对象或字符串

`System.AssignedTo` 是标识字段，6.0 的 `workitems` 详情接口通常返回对象：

```json
{ "displayName": "张三", "id": "...", "uniqueName": "DOMAIN\\zhangsan" }
```

但 WIQL 结果、某些 `2.0` 响应、以及手工拼的字段里可能是纯字符串 `"张三 <DOMAIN\\zhangsan>"`。

- 工具已在服务端把该字段归一成 `assignedTo` 字符串（优先 `displayName`，回退 `uniqueName`），模型侧不用判断类型
- 反方向要注意：用 `assignedTo` 过滤时传**显示名或唯一名都可以**，但传 `张三 <DOMAIN\zhangsan>` 这种带尖括号的完整形态可能匹配不上，优先传唯一名
- 创建时写 `System.AssignedTo` 用 `显示名 <唯一名>` 形态，例如 `张三 <DOMAIN\\zhangsan>`

## 错误码对照（排错用，调用方不需要也不应该接触连接细节）

- 认证发生在服务端进程内，**凭据不出服务端**：模型、设备、沙箱、日志都拿不到用户名、密码或 PAT
- API 版本统一 `6.0`
- 返回 `401` / `403` → 绑定账号失效或没有该集合权限，让用户去「设置 → TFS / Azure DevOps」重连
- 返回 `404` 且是 JSON（如 `TF401232`）→ 工作项不存在或绑定账号无权读取该 id；也可能是接口层级用错（collection 级 vs project 级）
- 返回 `404` 且是 HTML 错误页（IIS 的「找不到文件或目录」）→ 请求被 IIS 在进入 TFS API 前拒绝，常见于单次请求过大（`top` 太高、命中太多，详情请求 URL 过长）；把 `top` 降到 100 以内或收窄条件后重试一次，不要原样重发、也不要把 HTML 贴给用户
- 返回 `TF401320` → 字段校验失败：按 `listWorkItemTypes` 返回的 `alwaysRequired` 与字段说明补齐真实值，再一次性提交。若 `RuleValidationErrors` 里是 `invalidListValue`，说明该字段的值不在可选列表里：回到 `allowedValues` 重选后再提交，别换近义词重试（曾出现同一字段连续 6 次被拒）
- 返回 `TFS_METADATA_UNAVAILABLE` → 读不到类型字段元数据，本次没有创建任何工作项；告诉用户哪个项目 / 类型元数据不可用
- 返回 `truncated: true` → 不是错误，是分页到了上限，见上文「查询套路」
