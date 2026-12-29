# 御风 IM 原生协议规范（v6）— LobeHub 侧实现快照

> **契约权威**：《御风 IM ←→ LobeHub 接口集成文档 v6（御风原生协议 + 集成指南）》（agent 文档）。本文件是**代码侧快照**，描述 LobeHub 已实现的语义；两者不一致时以 v6 为准，并回写修订本文。
>
> 适用对象：① 御风 IM 网关团队 —— 实现本文第二、三部分即完成接入；② LobeHub 维护者 —— 本目录的协议事实源。
>
> 实现位置：`apps/server/src/services/bot/platforms/yufeng/`（本目录，自包含）。登记于 `CUSTOMIZATIONS.md` §CUST-034（原生渠道 per-agent bot）与 §CUST-035（接入共享 Messenger：`/agents` 文字版 + `/start` `/switch` `/new` `/stop` `/feedback` `/help`）。

## 1. 概述

双向各一条通道，其余全是 LobeHub 自己的事：

- **入站**（御风 → LobeHub，§2）：用户事件 POST 到收件口，统一事件信封（1 个口令头 + 2 种事件）。收件口有两种部署形态（同一套信封、口令校验与去重，只是 URL 与凭据来源不同）：
  - **原生渠道**（CUST-034，per-agent bot）：`POST /api/agent/webhooks/yufeng/<bot_id>`，凭据来自该 bot 的渠道配置；
  - **共享 Messenger**（CUST-035，系统 Bot）：`POST /api/agent/messenger/webhooks/yufeng`（路径不带 bot_id），凭据来自 `system_bot_providers` 中 `platform='yufeng'` 的系统 Bot；B2 下发的 `webhook_url` 就是该地址。
- **出站**（LobeHub → 御风，§3）：REST 指令 B1–B8，`Authorization: Bearer <bot_token>`，成败只看 HTTP 状态码。共享 Messenger 形态复用同一 `YufengApi`（B4 文本发送 / B6 typing / B7 命令菜单），入站复用同一 `YufengAdapter`；一期仍不下发按钮、不产生 A3、不调 B8。

LobeHub 是纯 webhook 模式，**不会来轮询**御风。一期无媒体上传 / 文件下发（§7）。

| 谁       | 职责                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 御风网关 | 把用户消息 / 按钮点击转寄给收件口（A2/A3）；实现 8 个 REST 接口（B1–B8） |
| LobeHub  | 提供收件口并校验口令、去重、401 自愈；生成回复、维护绑定、调用 B1–B8     |

## 2. 入站：御风 → LobeHub

### 2.1 A1 收件口

**地址**（以 B2 下发的 `webhook_url` 为准）：两种部署形态二选一

| 形态                                 | 收件口 URL                                               | 说明                                                                                                                                                                              |
| ------------------------------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原生渠道（CUST-034，per-agent bot）  | `POST {LobeHub域名}/api/agent/webhooks/yufeng/<bot_id>`  | `<bot_id>` 不可省略：推到不带 bot\_id 的 `/api/agent/webhooks/yufeng` 会被拒（**400 纯文本** `Missing appId for yufeng webhook`，由 `BotMessageRouter` 直接返回，不套 JSON 信封） |
| 共享 Messenger（CUST-035，系统 Bot） | `POST {LobeHub域名}/api/agent/messenger/webhooks/yufeng` | 路径不含 bot\_id；由 `MessengerRouter` 现有动态路由承接，凭据是 `system_bot_providers` platform='yufeng' 的系统 Bot；口令校验 / 信封 / 去重仍由同一 `YufengAdapter` 实现          |

- 完整地址不用御风自己拼：LobeHub 通过 B2 `PUT /v1/bots/me/webhook` 下发（原生渠道在启动 / 401 自愈时注册；共享 Messenger 在配置首次解析成功时幂等注册、失败按 60s 节流重试），存下 `webhook_url` 用它即可。
- 共享 Messenger 形态的路由层纯文本响应：未注册平台 404 `Unknown messenger platform: yufeng`、系统 Bot 未配置 404 `install not found`、Bot 未就绪 503；其余（口令 401 / 信封 400 / 405 等）与下表一致。一次性 `event_id` 去重与「先回再干」不变。

**请求头**

| 头                      | 必填 | 值                                                                |
| ----------------------- | ---- | ----------------------------------------------------------------- |
| `Content-Type`          | 是   | `application/json`                                                |
| `X-Yufeng-Secret-Token` | 是   | B2 下发的推送口令，原样带回（头名大小写不敏感，**值大小写敏感**） |

**口令**：43 位 base64url，由 LobeHub 在 B2 下发（御风只存不用想）。LobeHub 侧派生方式：`HMAC-SHA256(KEY_VAULTS_SECRET, bot_token)` → base64url（`helpers.ts`），收件口先校验口令头**再读 body**：做**恒时比对**（timing-safe），对不上直接 401，不缓冲请求体、事件一个字节都不处理。

**body 上限**：256 KB（口令通过后才读取）。超限按 400 `invalid_json` 拒绝（流式读取边收边计量，不整体缓冲）。

**状态码与错误信封**（adapter 层失败返回统一 JSON 信封；成功 200 回空 body；路由层的 400/404 是**纯文本**，不套信封）：

```json
{ "error": { "code": "<机器可读错误码>", "message": "<人话原因>" } }
```

| 状态    | `error.code` / body                        | 场景                                                 | 御风该干嘛                                         |
| ------- | ------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------- |
| **200** | —（空 body）                               | 收下了；处理是异步的，响应不代表处理结果             | 记下 `event_id`，推下一个                          |
| **400** | JSON：`invalid_json` / `missing_field`     | body 超 256KB／不是合法 JSON／字段类型不对／必填缺失 | 别原样重推，先检查序列化                           |
| **400** | 纯文本：`Missing appId for yufeng webhook` | URL 缺 `<bot_id>`                                    | 检查 `webhook_url` 末尾                            |
| **401** | JSON：`unauthorized`                       | 口令缺失或不对（读取 body 之前判定）                 | **别拿旧口令傻重试**，见下方「401 自愈」           |
| **404** | 纯文本：`No bot configured for yufeng`     | URL 里的 bot\_id 未配置 / 加载失败                   | 偶发加载中可隔 1 秒重试一次；持续 404 找管理员核对 |
| **405** | JSON：`method_not_allowed`                 | 非 POST                                              | —                                                  |
| **5xx** | 服务端错误（Hono 默认响应）                | 内部错误                                             | 可重试，1 秒起步，最多 3 次（无专门 503 语义）     |

**三条内置规则**：

1. **去重**：幂等键是 `bot_id + event_id`，24 小时 TTL 窗口（当前实现为进程内存窗口，上限 10 万条，超限按插入顺序淘汰最旧 key；多实例部署需全局去重时切 Redis `SET NX EX`，v6 允许两种实现）。同一个 `event_id` 推两次，第二次也回 200 但被忽略。御风不用自己做去重窗口，断线重连后从没推成功的接着推。
2. **401 自愈**：LobeHub 收到 401 会自动重新调一次 B2（多实例间 SET NX EX 限频，一个冷却窗最多一次），把当前口令重新下发。御风的正确恢复动作：等几秒 → 收到新的 B2 调用就更新存下的口令 → 用新口令按原 `event_id` 补推；**不要丢弃用户消息**，队列积压超限才允许丢最旧并记日志。重试纪律：同事件最多重试 3 次（1s → 2s → 4s），仍 401 停手告警人工核对。
3. **先回再干**：200 的意思是「收到了」不是「办完了」。回复用户走 B4/B5 异步送达，别在回推连接里等任何内容。

**时效约束**：按钮点击（A3）为**二期能力**——一期 LobeHub 不会下发按钮，契约保留 A3/B8 形状但一期不产生 A3。二期启用后，从用户点击到 LobeHub 调 B8 应答必须 **30 秒内**完成 —— 按钮事件要即时推、别攒批。普通消息无此约束。

### 2.2 A2 事件一：用户消息（type = `message.created`）

**什么时候推**：御风用户给 bot 发了任何消息 —— 内置命令（原生渠道 per-agent bot：`/new`、`/stop`、`/approve`、`/feedback`、`/whoami`；共享 Messenger：`/start`、`/agents`、`/switch`、`/new`、`/stop`、`/feedback`、`/help`）、普通聊天（含未准入用户的配对交互）。**只管转寄，不用理解内容**。

```json
{
  "data": {
    "message_id": "30002",
    "chat_id": "20001",
    "sender": { "id": "20001", "name": "李超", "username": "lichao" },
    "text": "/whoami",
    "sent_at": "2026-12-28T10:15:00+08:00"
  },
  "event_id": "evt_0000010001",
  "occurred_at": "2026-12-28T10:15:00+08:00",
  "type": "message.created"
}
```

| 字段                                        | 类型                           | 必填     | 说明                                                              |
| ------------------------------------------- | ------------------------------ | -------- | ----------------------------------------------------------------- |
| `event_id`                                  | string（≤255）                 | **必填** | 事件流水号，御风侧全局唯一；幂等键                                |
| `type`                                      | string，固定 `message.created` | **必填** | 事件类型                                                          |
| `occurred_at`                               | string，ISO 8601 带时区        | **必填** | 事件发生时间                                                      |
| `data.message_id`                           | string                         | **必填** | 御风侧消息 id                                                     |
| `data.chat_id`                              | string                         | **必填** | 该用户的会话号，**最重要**—— 以后推通知就发给它，一个用户固定一个 |
| `data.sender.id`                            | string                         | **必填** | 御风用户 ID，绑定关系靠它落库                                     |
| `data.sender.name` / `data.sender.username` | string                         | 选填     | 昵称 / 账号名                                                     |
| `data.text`                                 | string（1–4096）               | **必填** | 用户原话，别改                                                    |
| `data.sent_at`                              | string                         | 选填     | 消息发送时间，展示与排查用                                        |

### 2.3 A3 事件二：按钮点击（type = `callback.pressed`，二期能力）

**什么时候推**：用户点了 B4/B5 消息上的按钮。**一期 LobeHub 不会下发按钮，因此一期不产生 A3**；御风可按本节形状预先实现，二期启用后 **30 秒内推到**（原因见 B8）。

```json
{
  "data": {
    "callback_id": "cb_9f2a01",
    "message_id": "30001",
    "chat_id": "20001",
    "sender": { "id": "20001", "name": "李超" },
    "payload": "messenger:switch:agt_2"
  },
  "event_id": "evt_0000010002",
  "occurred_at": "2026-12-28T10:15:10+08:00",
  "type": "callback.pressed"
}
```

| 字段                                | 类型               | 必填     | 说明                                                     |
| ----------------------------------- | ------------------ | -------- | -------------------------------------------------------- |
| `event_id` / `type` / `occurred_at` | 同 A2              | **必填** | 幂等键 / 固定 `callback.pressed` / 事件时间              |
| `data.callback_id`                  | string             | **必填** | 本次点击流水号，LobeHub 调 B8 应答的凭据                 |
| `data.message_id`                   | string             | **必填** | 按钮所在消息（B4/B5 返回的那个 id）                      |
| `data.chat_id`                      | string             | **必填** | 按钮所在会话                                             |
| `data.sender.id`                    | string             | **必填** | 谁点的，绑定校验用                                       |
| `data.sender.name`                  | string             | 选填     | 昵称                                                     |
| `data.payload`                      | string（≤64 字节） | **必填** | 按钮暗号（含 `messenger:` 前缀），**照抄回传，别拆别改** |

## 3. 出站：LobeHub → 御风（B0–B8）

### 3.1 B0 协议长相（8 个接口通用）

- **认证**：所有请求带 `Authorization: Bearer <bot_token>`。token 不出现在任何 URL 里。
- **基址**：`{YUFENG_API_BASE_URL}` 由 LobeHub 环境变量配置（尾斜杠写不写都行）。**未配置时 yufeng 渠道不可出站**：凭证校验直接失败，出站调用抛 internal 错误。
- **路径 id 不透明**：`{chat_id}` / `{message_id}` / `{callback_id}` 等取自双方交互中交换过的 id，LobeHub 原样回传（会做 URL 编码），御风别改。
- **8 秒内响应（每次尝试独立计时）**：LobeHub 每次 HTTP 尝试设 8 秒超时（`AbortSignal.timeout`）；瞬时网络错误（超时 / 连接重置 / 拒连 / socket hang up）立即重试一次；429（HTTP 状态 429 或 body `rate_limited`）等 `retry_after` 秒（body 的 `retry_after` 优先，其次 HTTP `Retry-After` 头，都缺省 5 秒，封顶 30 秒）后再试一次；第二次同样是独立 8 秒超时。
- **成败只看 HTTP 状态码**：2xx = 成功（200 带 JSON / 204 无 body，不读 body 内容）；非 2xx 解析统一错误信封 `{ "error": { "code", "message", "retry_after"? } }`；HTTP 429 缺少 body code 时按 `rate_limited` 处理。
- **`error.code` 是机器可读的降级依据**，取值必须精确等于 B0.1 表中的码，`message` 随意。

**B0.1 错误码表（全集，8 个接口共用）**

| `error.code`          | HTTP | 场景                           | LobeHub 实现                                                                     |
| --------------------- | ---- | ------------------------------ | -------------------------------------------------------------------------------- |
| `invalid_token`       | 401  | bot\_token 不认识或已失效      | 凭证校验失败 / 启动报错；入站侧触发 401 自愈                                     |
| `invalid_webhook_url` | 400  | B2 的 webhook\_url 不合法      | 启动报错（运行状态 failed，日志可见）                                            |
| `text_empty`          | 400  | 消息正文为空                   | 该条放弃记日志（LobeHub 侧空文本直接跳过发送，正常不会触发）                     |
| `chat_not_found`      | 400  | 会话 ID 不认识                 | 该条失败；一直这样说明绑定失效。B6 typing 对它直接忽略                           |
| `text_invalid_markup` | 400  | 富文本标记解析失败             | **自动去掉标记用纯文本重发一次**（B4/B5 都会降级）                               |
| `recipient_blocked`   | 403  | 用户屏蔽了 bot                 | 记日志，不重试                                                                   |
| `rate_limited`        | 429  | 御风限流                       | 等 `error.retry_after` 秒（缺省回退 `Retry-After` 头／5 秒，封顶 30s）后重试一次 |
| `not_modified`        | 400  | B5 新旧内容一致                | **静默忽略，一切正常**—— 流式收尾常见，是正常路径不是故障                        |
| `message_not_found`   | 400  | 要编辑的消息不存在 / 太旧      | **自动降级**：放弃编辑，改用 B4 新发一条                                         |
| `callback_not_found`  | 400  | B8 的 callback\_id 无效 / 过期 | 记日志，不回滚 —— 切换动作在服务端已完成                                         |
| `command_invalid`     | 400  | B7 命令名 / 描述超限           | 记日志 —— 菜单缺失，对话不受影响                                                 |

### 3.2 B1 `GET /v1/bots/me` — 「你是谁？」

**什么时候调**：管理员保存 / 更新渠道凭证时（UI 校验流程调 `validateCredentials`）；**LobeHub 启动时不调 B1**（启动只调 B2）。

**要回**：

```json
{ "bot_id": "10001", "name": "御风小助手", "username": "yufeng_assistant" }
```

`bot_id` **必须等于渠道配置里的 bot\_id**（即收件口 URL 末尾那段），对不上 LobeHub 判定凭证无效（提示 Bot ID mismatch）；200 响应若缺 `bot_id`（含空 body）同样判定凭证无效（提示 `missing bot_id`）。token 无效 → 401 + `invalid_token`。

### 3.3 B2 `PUT /v1/bots/me/webhook` — 「以后用户事件发这个地址」

**什么时候调**：LobeHub 每次启动调一次；发生 A1「401 自愈」时再调（口令以最后一次为准）。

**请求**：

```json
{
  "events": ["message.created"],
  "secret_token": "xK9dMq2L...共43位base64url",
  "webhook_url": "https://<LobeHub域名>/api/agent/webhooks/yufeng/10001"
}
```

**要回**：回显生效配置即可，`200 + {}` 也行（LobeHub 不挑）。**幂等**：同一 bot\_token 重复调用以最后一次为准，都要返回成功。一期 `events` 仅含 `message.created`；二期启用按钮回调（§2.3 A3）时再加入 `callback.pressed`。

**出错**：url 不合法 → 400 + `invalid_webhook_url`，启动报错。

### 3.4 B3 `DELETE /v1/bots/me/webhook` — 「不用再推了」

**什么时候调**：管理员停用 / 删除渠道时。**要回**：`204 No Content`。失败（含 401）LobeHub 只记日志，不影响停用流程。

### 3.5 B4 `POST /v1/chats/{chat_id}/messages` — 「帮我发条消息」

**什么时候调**：① 回复用户对话（AI 回答、命令回复、准入通知等主动下发都走 B4）。② 带按钮的卡片（`buttons`，**二期能力**，见 §7）—— 一期 LobeHub 不会下发 `buttons`，御风无需实现按钮渲染。

**请求**：

```json
// 普通消息（一期只会发这种）
{ "markup": "html", "text": "<b>任务完成</b>：构建通过，耗时 3m12s" }
```

- `text` ≤4096 字（LobeHub 已截断，不会超；截断不会切在 HTML 标签中间）；`markup` 固定 `"html"`，`<b>` `<i>` `<code>` `<pre>` `<a href>` 要渲染成富文本，不能原样显示。
- `buttons` 为**二期预留**的可选字段，二维数组 = 按钮行（带 `payload` 的点击后回推 A3；带 `url` 的直接开浏览器跳转；`payload` 含 `messenger:` 前缀是 LobeHub 的暗号，别解析别改写照抄回传）。一期请求不会出现该字段（二期能力见 §7）。

**要回**：`{ "message_id": "30001" }` —— **`message_id` 必须回**，之后流式编辑（B5）全靠它定位。2xx 但缺 `message_id` 时 LobeHub 打 warn 并继续（该消息无法再 B5 编辑，流式改写会无 id 可用）。（想多回 `sent_at` 等字段也行，LobeHub 只读 `message_id`。）

**出错**：见 B0.1——`text_invalid_markup` 会触发纯文本重发一次；`recipient_blocked` 不重试；429 等 `retry_after`。

### 3.6 B5 `PATCH /v1/chats/{chat_id}/messages/{message_id}` — 「把那条消息改一下」

**什么时候调**：频率最高的接口。对话时 LobeHub 先 B4 发占位消息，AI 每产生一个 step（流式输出）就**全量改写**一次（打字机效果）；频率跟随 agent 的输出节奏，不是固定每秒 1–2 次。

**请求**：`{ "text": "全量新文本", "markup": "html", "buttons": [[...]] }`（`buttons` 为二期预留，一期不下发；编辑时若带按钮则整体替换）。

**要回**：`204 No Content`。

**关键降级**（决定流程走向，见 B0.1）：`not_modified` 静默忽略；`message_not_found` 放弃编辑改 B4 新发；`text_invalid_markup` 去标记纯文本再 PATCH 一次。

> 编辑频率跟随 agent step（非固定每秒 1–2 次），**别对「编辑」单独限流**，不然打字机会一顿一顿。

### 3.7 B6 `POST /v1/chats/{chat_id}/typing` — 「对方正在输入…」

AI 生成期间周期调用。请求体 `{}`，要回 `204`。客户端没这个概念就直接回 204 什么都不显示。`chat_not_found` LobeHub 直接忽略。

### 3.8 B7 `PUT /v1/bots/me/commands` — 「命令菜单」

LobeHub 启动（或 Messenger 首次加载 bot）时注册内置命令菜单，下发的列表取决于接入形态：

**共享 Messenger（CUST-035，`MessengerRouter/commands.ts`，7 个命令）** —— 也是 `yufeng` 系统 Bot 的菜单：

```json
{
  "commands": [
    { "command": "start", "description": "Bind your account to LobeHub" },
    { "command": "agents", "description": "List agents and switch the active one" },
    { "command": "switch", "description": "Switch the active scope (personal or a workspace)" },
    { "command": "new", "description": "Start a new conversation" },
    { "command": "stop", "description": "Stop the current execution" },
    {
      "command": "feedback",
      "description": "Send feedback directly to the LobeHub team (no AI reply)"
    },
    { "command": "help", "description": "Show usage" }
  ]
}
```

**原生渠道（CUST-034，per-agent bot，`BotMessageRouter/commands.ts`，5 个命令）** —— `/new` `/stop` `/approve` `/feedback` `/whoami`。

`command` 不带 `/`（1–32 字符小写字母数字下划线），`description` 1–256 字；`hidden` 的 `/mode` 不注册。**要回**：`204`。接口失败（如 `command_invalid`）LobeHub **只记日志，不打断启动**；菜单缺失不影响对话（用户手打 `/new` 等命令文字照常走 A2）。共享 Messenger 下 `/agents` 为**文字版**（编号列表 + `/agents <n>` 切换）：`yufeng` binder 未实现 `sendAgentPicker`（一期无按钮卡片），自动走文本 fallback；命令本身仍由 MessengerRouter 统一处理。

### 3.9 B8 `POST /v1/callbacks/{callback_id}/answer` — 「按钮点过了，别转圈了」（二期能力）

一期 LobeHub 不会收到 A3，故不会调 B8；合同保留该接口供二期启用。二期启用后：LobeHub 收到 A3 后**立即**调用（不等处理结果）。请求 `{ "text": "可选的轻提示文案" }`，要回 `204`。`callback_not_found` 记日志不回滚 —— 切换动作在服务端已完成，这只是反馈通道。

> **时效硬约束**：按钮点击后 30 秒内必须完成「御风回推 A3 → LobeHub 调 B8」，不然客户端按钮永远转圈。

## 4. 开工前交接的四件事（C1）

| 事项               | 约定                                                                    | 说明                                                                                      |
| ------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 网关地址           | 御风给域名，LobeHub 配 env `YUFENG_API_BASE_URL=https://<御风网关域名>` | 所有指令请求的基址；不配则 yufeng 渠道无法出站、无法保存凭证                              |
| bot\_id            | 御风侧分配，如 `10001`                                                  | 收件口 URL 路由用；B1 回包必须与配置一致                                                  |
| bot\_token         | 御风侧发的不透明令牌                                                    | 只放 `Authorization: Bearer` 头，**不进任何 URL**；每个智能体一组（bot\_id + bot\_token） |
| 推送口令（secret） | LobeHub 在 B2 下发 43 位 base64url                                      | 御风只存，回推事件时放 `X-Yufeng-Secret-Token` 头原样带回；防外人伪造事件                 |

## 5. 分步集成（C2）

| 步骤                 | 干什么                              | 涉及         | 算过的标准                                                                                                                                                                                                      |
| -------------------- | ----------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 通道打通           | 实现 B1/B2/B3 + A1 收件口           | B1 B2 B3、A1 | 口令存下；无口令 401 / 对口令 200；bot\_id 对得上；B2 幂等                                                                                                                                                      |
| ② 用户准入（按需）   | 转寄用户消息；准入在 LobeHub 侧配置 | A2、B4       | DM 策略=「配对」时未准入用户收到 8 位配对码，管理员 `/approve <码>` 后可用并收到 B4 通知；策略=「开放」时私聊直接可用                                                                                           |
| ③ 对话全链路         | 实现 B4/B5/B6                       | B4 B5 B6     | 通知送达、富文本渲染、流式打字机                                                                                                                                                                                |
| ④ 命令菜单（可选）   | 实现 B7（返回 204 即可）            | B7           | 共享 Messenger 形态注册 `/start` `/agents` `/switch` `/new` `/stop` `/feedback` `/help`（7 个）；原生渠道形态注册 `/new` `/stop` `/approve` `/feedback` `/whoami`（5 个）；`command_invalid` 只记日志不打断启动 |
| ⑤ 按钮与应答（二期） | A3 转寄 + B8（一期不下发按钮）      | A3 B8        | 二期验收：卡片按钮可点、30 秒应答（一期无需实现）                                                                                                                                                               |

①完成即可打通收发；「配对」策略按②准入；③之后全链路聊天；④锦上添花。每步可独立联调。一期不验收按钮/A3/B8（二期 §7）。

## 6. 联调自测清单（C3）

| #   | 你做什么                                       | 算过                                                                                                                                                                              |
| --- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | LobeHub 启动（或触发 B2）                      | 存下 webhook\_url + 口令，回 200；再调一次也成功（幂等）                                                                                                                          |
| 2   | 不带口令头往收件口推一个事件                   | 回 **401**                                                                                                                                                                        |
| 3   | 带对口令再推                                   | 回 **200**                                                                                                                                                                        |
| 4   | 未准入用户发一条消息（DM 策略=「配对」）       | 回复 8 位配对码                                                                                                                                                                   |
| 5   | 管理员发 `/approve <配对码>`                   | 该用户入允许名单并收到 B4 通知；之后正常对话                                                                                                                                      |
| 6   | 用户随便聊一句                                 | 「正在输入」→ 消息流式增长；重复编辑一次流程不断                                                                                                                                  |
| 7   | 用户发 `/whoami`                               | 收到平台用户 ID 回复（内置命令可用，不依赖菜单）                                                                                                                                  |
| 8   | 触发一次 B7 失败（返回 400 `command_invalid`） | LobeHub 日志有记录，启动与对话不受影响                                                                                                                                            |
| 9   | 看命令菜单（可选实现）                         | 共享 Messenger 形态启动时 B7 注册 `/start` `/agents` `/switch` `/new` `/stop` `/feedback` `/help`；原生渠道形态注册 `/new` `/stop` `/approve` `/feedback` `/whoami`；`/` 弹出菜单 |
| 10  | 对一遍 bot\_id                                 | B1 回的 `bot_id` == 渠道配置的 bot\_id                                                                                                                                            |

> 按钮卡片、A3 转寄与 B8 应答是二期能力（§7），一期 LobeHub 不会下发按钮，不在这份自测清单的一期验收项内。

**curl 样例（收件口语义逐条验）**：

```bash
# ① 无口令头 → 期望 401
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/10001' \
  -H 'Content-Type: application/json' \
  -d '{"event_id":"evt_t1","type":"message.created","occurred_at":"2026-12-28T10:15:00+08:00","data":{"message_id":"m1","chat_id":"20001","sender":{"id":"20001","name":"李超"},"text":"ping"}}'

# ② 口令不对 → 期望 401
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/10001' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: wrong-secret' \
  -d '{"event_id":"evt_t2","type":"message.created","occurred_at":"2026-12-28T10:15:01+08:00","data":{"message_id":"m2","chat_id":"20001","sender":{"id":"20001"},"text":"ping"}}'

# ③ 口令正确 → 期望 200（连推两次同一 event_id，第二次也应 200 且被去重忽略）
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/10001' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: <B2 下发的口令>' \
  -d '{"event_id":"evt_t3","type":"message.created","occurred_at":"2026-12-28T10:15:02+08:00","data":{"message_id":"m3","chat_id":"20001","sender":{"id":"20001","name":"李超"},"text":"ping"}}'

# ④ bot_id 未配置 → 期望 404 纯文本 No bot configured for yufeng（换成未配置的 id；加载中偶发可隔 1 秒重试）
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/99999' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: <B2 下发的口令>' \
  -d '{"event_id":"evt_t4","type":"message.created","occurred_at":"2026-12-28T10:15:03+08:00","data":{"message_id":"m4","chat_id":"20001","sender":{"id":"20001"},"text":"ping"}}'

# ⑤ 非法 JSON → 期望 400
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/10001' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: <B2 下发的口令>' \
  -d '{not-json'
```

## 7. 二期再说（一期不用做，不阻塞上线）

| 能力                                    | 说明                                                                                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按钮与回调（B4/B5 `buttons` + A3 + B8） | 一期 LobeHub 不下发按钮、不产生 A3、不调 B8；契约保留字段与事件形状，二期启用（含 `/agents` 切换卡片——一期 `/agents` 已通过共享 Messenger 以**文字版**提供：编号列表 + `/agents <n>` 切换）                                                         |
| 表情回应 / 投票 / 话题群 / 置顶         | LobeHub 侧 `PLATFORM_UNSUPPORTED_MESSAGE_APIS.yufeng`（`platforms/messageCapabilities.ts`，`definition.ts` 引用的唯一真源）把全部 `lobe-message` 渠道 API 列为 unsupported（yufeng 没有 `lobe-message` service），调了会自动跳过 / 降级，不影响一期 |

媒体（图片 / 文件的上传与下发）、历史消息拉取均不在协议面，御风无需预留任何端点。

## 8. LobeHub 侧配置与管理员指南

- **环境变量**：`YUFENG_API_BASE_URL=https://<御风网关域名>`。未配置时渠道无法保存凭证（校验时报「YUFENG\_API\_BASE\_URL is not configured」），出站不可用。
- **建渠道**：渠道配置页选 Yufeng，填 `botId` + `botToken`（密码框）。保存即走 B1 校验（token 存活 + bot\_id 归属一致 + 基址已配）。
- **webhook URL**：原生渠道 `{appUrl}/api/agent/webhooks/yufeng/{botId}`，渠道页直接展示（`showWebhookUrl`），无需手填；共享 Messenger（系统 Bot）由 `getMessengerYufengConfig()` 首次解析凭据时幂等调 B2 注册 `{appUrl}/api/agent/messenger/webhooks/yufeng`（失败 60s 节流重试），无需手填。推送口令由 LobeHub 派生并在 B2 下发，**管理员不用管**。
- **共享 Messenger 凭据**：`system_bot_providers` 新增 `platform='yufeng'` 一行，`applicationId = botId`，`credentials` JSON `{ botToken }`（`getMessengerYufengConfig()` 兼容 `credentials.botId` 兜底）；未配置时 yufeng 平台在 Messenger 中视为未启用（`isMessengerPlatformEnabled('yufeng') === false`）。绑定流：用户 `/start` → B4 下发 `/verify-im?im_type=yufeng&im_user_id=…&random_id=…` → `confirmLink` 后 B4 通知绑定成功。
- **运行状态**：启动 → B2 注册 → connected；失败态（如 `invalid_webhook_url` / 401）在运行状态与日志可见。
- **命令菜单**：共享 Messenger 加载 bot 时经 B7 注册 Messenger 7 命令 `/start` `/agents` `/switch` `/new` `/stop` `/feedback` `/help`；原生渠道启动时注册 `/new` `/stop` `/approve` `/feedback` `/whoami`（失败只记日志，不影响启动）。`/agents` 为文字版编号列表 + `/agents <n>` 切换（yufeng binder 未实现 `sendAgentPicker`）；按钮卡片与 A3/B8 仍是二期能力。
- **与 Telegram 兼容层共存**（CUST-033）：现有 Telegram 管道经 `TELEGRAM_API_BASE_URL` 覆写指向御风兼容网关的路径**原样保留**，可并存；迁移 = 御风实现本 v6 协议 → 建 yufeng 渠道（per-agent 原生渠道 CUST-034 或共享 Messenger 系统 Bot CUST-035）→ 旧 telegram 渠道停用，随时可回退。共享 Messenger 与 per-agent 原生渠道也互不影响，可同时启用。
- **多实例部署注意**：入站去重当前是进程内存窗口（单实例精确，上限 10 万条超限淘汰最旧）；多实例时重复事件仍会被下游按消息 id 幂等吸收，需要精确全局去重再把 `dedup.ts` 换 Redis `SET NX EX`（401 自愈的限频已经是 Redis SET NX EX）。

## 附录：实现文件索引（本目录）

| 文件                          | 职责                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `protocol.ts`                 | 平台 id / 口令头 / 事件 zod schema / B0.1 错误码 / `firstMissingField`（结合原始 JSON 区分缺字段与类型错误）/ thread id（`yufeng:{botId}:{chatId}`）                      |
| `helpers.ts`                  | 口令派生（HMAC-SHA256 (KEY\_VAULTS\_SECRET, botToken) → base64url）+ 恒时比对                                                                                             |
| `dedup.ts`                    | 入站去重：`botId + event_id`，24h TTL，每小时清扫，10 万上限按插入顺序淘汰最旧                                                                                            |
| `api.ts`                      | B1–B8 出站 REST：Bearer、每次尝试独立 8s 超时、瞬时错误/429（body retry_after / Retry-After / 5s 默认）重试一次、标签边界截断、2xx 缺 `message_id` 记 warn                |
| `adapter.ts`                  | 入站 webhook：先口令后读 body、信封校验、去重、先回再干；B4/B5/B6 出站（降级走 fallback）                                                                                 |
| `fallback.ts`                 | B4/B5 降级共享：`text_invalid_markup` 去标记重试、`not_modified` 静默、`message_not_found` 转 B4 新发                                                                     |
| `client.ts`                   | 生命周期：start/reconcileWebhook（B2）/stop（B3）、B1 凭证校验（含缺失 `bot_id`）、命令注册（B7）、messenger（getMessenger 单次 markdown→HTML，无 `formatMarkdown` 覆写） |
| `definition.ts` / `schema.ts` | 平台定义（能力表引用 `PLATFORM_UNSUPPORTED_MESSAGE_APIS.yufeng`）与渠道字段（botId /botToken）                                                                            |
| `markdownToHTML.ts`           | markdown → 御风 HTML 富文本（自包含副本，不依赖 telegram 目录）；`stripYufengHTML` 标签正则对齐 telegram（不误删 `a < b > c`）                                            |

**注册点**（对上游的最小侵入面）：`platforms/index.ts` 3 行（import /export/register）；`platforms/messageCapabilities.ts` 新增 `yufeng: [...CHANNEL_MESSAGE_APIS]` 条目（能力表唯一真源）；`BotMessageRouter/index.test.ts` 新增 2 个 yufeng 400/404 纯文本回执用例；env `YUFENG_API_BASE_URL`；locales `channel.yufeng.*`（en-US + zh-CN）。Telegram 管道行为零变化。

**共享 Messenger 接入（CUST-035）**：新增自包含模块 `apps/server/src/services/messenger/platforms/yufeng/{definition.ts,binder.ts,index.ts}` 与 `apps/server/src/services/messenger/installations/yufeng.ts`（`YUFENG_INSTALLATION_KEY='yufeng:singleton'`）；上游登记点：`packages/app-config/src/messenger.ts`（`MessengerPlatform` + `'yufeng'`、`getMessengerYufengConfig()` + B2 注册）、`messenger/platforms/index.ts`、`messenger/installations/index.ts`、`messenger/index.ts`、`routers/lambda/messenger/{linkToken,links}.ts`、`messenger/outbound.ts`、`messenger/push/index.ts`、`packages/builtin-tool-message/src/{manifest,types}.ts`，前端 `src/features/Messenger/*`（`platforms.ts` / `constants.tsx` / `Verify` / `IntegrationDetail/Yufeng.tsx`）与 `src/services/messenger.ts`。入站复用 `YufengWebhookClient`（`YufengAdapter`）与 `YufengApi`，协议形状未改（仅 `markdownToHTML.ts` 导出 `escapeHTML` 供 binder/outbound 复用）；`/agents` 走 MessengerRouter 的文本 fallback（不实现 `sendAgentPicker`）。

**契约修订规则**：实现中发现 v6 缺口，回写修订 v6 文档并记录，不在实现里私自扩展协议。
