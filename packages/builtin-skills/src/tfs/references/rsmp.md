# RSMP 项目惯例

RSMP 是 Tellhow TFS 上的主项目。它的流程规则比默认模板严格：创建「任务」时漏字段会直接被服务端拒绝（`TF401320`），而不是留空。

## 创建「任务」的必填字段

除 `System.Title` 外，实测以下字段缺失会返回 `TF401320`：

| 字段     | referenceName                                | 说明                                |
| -------- | -------------------------------------------- | ----------------------------------- |
| 指派给   | `System.AssignedTo`                          | TFS 账号；可继承父项的指派对象      |
| 说明     | `System.Description`                         | 需求 / 完成说明，空字符串同样算缺失 |
| 活动     | `Microsoft.VSTS.Common.Activity`             | 见下方「完成代码开发」惯例          |
| 初始估计 | `Microsoft.VSTS.Scheduling.OriginalEstimate` | 人天，数字                          |
| 剩余工作 | `Microsoft.VSTS.Scheduling.RemainingWork`    | 人天，新建时通常等于初始估计        |
| 目标日期 | `Microsoft.VSTS.Scheduling.TargetDate`       | ISO 时间，如 `2026-03-31T16:00:00Z` |

已验证案例：以用户情景 `1475545` 创建开发任务时，缺上述字段会依次触发校验错误。2026-12-07 对 `RSMP` 任务做真实创建时，补齐前四项仍被拒，错误消息点名 `System.AssignedTo`（RuleValidationErrors: required, invalidEmpty）与 `System.Description`（required, invalidEmpty）；两者补齐后创建成功（id 1767579）。**所有 RuleValidationErrors 会一次性返回，按点名补字段即可，不要盲加全部。**

## 创建「用户情景」的必填字段

除 `System.Title` 外，实测以下七个字段缺失会返回 `TF401320`（2026-12-09 对 `RSMP` 只带标题创建一次，`RuleValidationErrors` 一次点名七条；`GET /RSMP/_apis/wit/workitemtypes/用户情景` 的字段元数据同样把这七个标为 `alwaysRequired: true`）：

| 字段             | referenceName                                 | 说明                                     |
| ---------------- | --------------------------------------------- | ---------------------------------------- |
| 说明             | `System.Description`                          | 需求正文，空字符串同样算缺失             |
| 验收条件         | `Microsoft.VSTS.Common.AcceptanceCriteria`    | 验收口径，HTML 字段                      |
| 价值分类         | `Microsoft.VSTS.Common.ValueArea`             | 只接受预设值，同项目用户情景常见「业务」 |
| 优先级别         | `Custom.33013e1b-308c-4fff-bc66-986d9c3eb11f` | 只接受预设值，已有用户情景用 `1-高`      |
| 版本             | `Custom.90c20a2f-15c5-4a8b-bc5f-b2fb565171c5` | 字符串，示例「0」                        |
| 是否涉及重点模块 | `Custom.e90d429f-b36d-4fec-b12d-de71fb012c67` | 只接受预设值，实测已有用户情景用「否」   |
| 目标日期         | `Microsoft.VSTS.Scheduling.TargetDate`        | ISO 时间，如 `2026-12-31T16:00:00Z`      |

与「任务」的必填集合**不同**：`System.AreaPath`、`System.IterationPath`、`System.AssignedTo`、`Microsoft.VSTS.Common.Activity` 以及两个工天字段都**不在**用户情景的创建必填里 —— 只带上面七个字段创建成功（id 1770742），TFS 自己把区域 / 迭代补成 `RSMP`、指派留空。不要把任务的字段表照搬过来。

进入「已关闭」时另有一套状态必填（实测：`System.AssignedTo`、`Microsoft.VSTS.Scheduling.StoryPoints`、`Custom.146b526c…` 验收负责人、`Custom.2962dce6…` 验收通过日期），只在改状态时需要，与创建无关。

父项层级：实测把用户情景挂在用户情景 `2467` 下**没有被拒**（同一工作项 1770742 带 `Hierarchy-Reverse` 关系创建成功），所以创建前不需要校验父项类型。RSMP 里用户情景通常挂在「特性」下只是团队惯例，不是 TFS 规则。

## 父项继承规则

创建子任务前先读父工作项，能从父项继承就不要让用户重新填：

- `System.AreaPath` —— 必须继承，否则任务落在错误的区域
- `System.IterationPath` —— 必须继承，否则脱离当前迭代
- `System.AssignedTo` —— 默认继承，用户另行指派时以用户为准
- `Microsoft.VSTS.Scheduling.TargetDate` —— 可继承父项目标日期，用户指定时以用户为准

## 「完成代码开发」类任务的惯例

任务语义是「给某个用户情景补代码」时：

- 活动 = `开发`
- 初始估计 / 剩余工作按同人、同迭代、同类任务取常见值（常见 4 或 8），**取值前回显给用户确认**，不要自己编
- 标题沿用父项口径，例如 `OS245流程合并加锁问题代码开发`
- 描述指向父项，例如 `完成情景「【OS245平台】流程合并加锁问题完善」（1475545）的代码开发工作。`

## 创建任务的完整形态

一次创建要同时给出字段和父子关联。若客户端无法在一次调用里表达 `relations`，就先建任务再补父项关联，但**不能只建不关联**——RSMP 里孤立任务会被当作漏填。

```json
[
  { "op": "add", "path": "/fields/System.Title", "value": "OS245流程合并加锁问题代码开发" },
  {
    "op": "add",
    "path": "/fields/System.Description",
    "value": "完成情景「【OS245平台】流程合并加锁问题完善」（1475545）的代码开发工作。"
  },
  { "op": "add", "path": "/fields/System.AssignedTo", "value": "李超 <TELLHOW\\lichao>" },
  { "op": "add", "path": "/fields/System.AreaPath", "value": "RSMP" },
  { "op": "add", "path": "/fields/System.IterationPath", "value": "RSMP\\迭代5-2026" },
  { "op": "add", "path": "/fields/Microsoft.VSTS.Common.Activity", "value": "开发" },
  { "op": "add", "path": "/fields/Microsoft.VSTS.Scheduling.OriginalEstimate", "value": 8 },
  { "op": "add", "path": "/fields/Microsoft.VSTS.Scheduling.RemainingWork", "value": 8 },
  {
    "op": "add",
    "path": "/fields/Microsoft.VSTS.Scheduling.TargetDate",
    "value": "2026-03-31T16:00:00Z"
  },
  {
    "op": "add",
    "path": "/relations/-",
    "value": {
      "rel": "System.LinkTypes.Hierarchy-Reverse",
      "url": "http://<collection>/_apis/wit/workItems/1475545"
    }
  }
]
```

要点：

- `Hierarchy-Reverse` 是「指向父项」的方向；写成 `Hierarchy-Forward` 会变成父项挂子项，语义相反
- `url` 必须是完整的工作项 REST 地址（`.../_apis/wit/workItems/<id>`），不是纯 id
- 提交路径：`POST /{project}/_apis/wit/workitems/$任务?api-version=6.0`，`Content-Type: application/json-patch+json`
- 类型名含中文时要 URL 编码（`$%E4%BB%BB%E5%8A%A1`）

## 排查 TF401320

1. 先确认缺的是哪个字段 —— 错误消息里点名了字段就补它，不要盲加全部必填
2. 若字段都给了还报，检查 `System.WorkItemType` 与项目实际类型名是否一致（`listWorkItemTypes` 可查）
3. 字段给了但值为空字符串同样会被判缺失；`TargetDate` 必须是可解析的 ISO 时间
4. 创建前把拟提交的关键字段回显给用户确认，尤其是估计工天和指派对象
5. 把任务置为「已关闭」时若报 `TF401320` 点名 `Microsoft.VSTS.Scheduling.CompletedWork`（已完成工作），须把它与 `System.State` 一起提交；只改状态必被拒（实测 2026-12-07）
