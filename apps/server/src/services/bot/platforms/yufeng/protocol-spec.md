# 御风 IM 原生协议规范（v6）— LobeHub 侧实现快照

> **契约权威**：《御风 IM ←→ LobeHub 接口集成文档 v6（御风原生协议 + 集成指南）》（agent 文档）。本文件是**代码侧快照**，描述 LobeHub 已实现的语义；两者不一致时以 v6 为准，并回写修订本文。
>
> 适用对象：① 御风 IM 网关团队 —— 实现本文第二、三部分即完成接入；② LobeHub 维护者 —— 本目录的协议事实源。
>
> 实现位置：`apps/server/src/services/bot/platforms/yufeng/`（本目录，自包含）。登记于 `CUSTOMIZATIONS.md` §CUST-034。

## 1. 概述

双向各一条通道，其余全是 LobeHub 自己的事：

- **入站**（御风 → LobeHub，§2）：用户事件 POST 到收件口 `POST /api/agent/webhooks/yufeng/<bot_id>`，统一事件信封（1 个口令头 + 2 种事件）。
- **出站**（LobeHub → 御风，§3）：REST 指令 B1–B8，`Authorization: Bearer <bot_token>`，成败只看 HTTP 状态码。

LobeHub 是纯 webhook 模式，**不会来轮询**御风。一期无媒体上传 / 文件下发（§7）。

| 谁       | 职责                                                                     |
| -------- | ------------------------------------------------------------------------ |
| 御风网关 | 把用户消息 / 按钮点击转寄给收件口（A2/A3）；实现 8 个 REST 接口（B1–B8） |
| LobeHub  | 提供收件口并校验口令、去重、401 自愈；生成回复、维护绑定、调用 B1–B8     |

## 2. 入站：御风 → LobeHub

### 2.1 A1 收件口

**地址**：`POST {LobeHub域名}/api/agent/webhooks/yufeng/<bot_id>`

- 完整地址不用御风自己拼：LobeHub 启动时通过 B2 `PUT /v1/bots/me/webhook` 下发，存下 `webhook_url` 用它即可。
- `<bot_id>` 不可省略：推到不带 bot\_id 的 `/api/agent/webhooks/yufeng` 会被拒（400）。

**请求头**

| 头                      | 必填 | 值                                                                |
| ----------------------- | ---- | ----------------------------------------------------------------- |
| `Content-Type`          | 是   | `application/json`                                                |
| `X-Yufeng-Secret-Token` | 是   | B2 下发的推送口令，原样带回（头名大小写不敏感，**值大小写敏感**） |

**口令**：43 位 base64url，由 LobeHub 在 B2 下发（御风只存不用想）。LobeHub 侧派生方式：`HMAC-SHA256(KEY_VAULTS_SECRET, bot_token)` → base64url（`helpers.ts`），收件口做**恒时比对**（timing-safe），对不上直接 401，事件一个字节都不处理。

**body 上限**：256 KB。超限按 400 `invalid_json` 拒绝（流式读取边收边计量，不整体缓冲）。

**状态码与错误信封**（失败一律返回统一 JSON 信封；成功 200 回空 body）：

```json
{ "error": { "code": "<机器可读错误码>", "message": "<人话原因>" } }
```

| 状态          | `error.code`                                        | 场景                                             | 御风该干嘛                                    |
| ------------- | --------------------------------------------------- | ------------------------------------------------ | --------------------------------------------- |
| **200**       | —（空 body）                                        | 收下了；处理是异步的，响应不代表处理结果         | 记下 `event_id`，推下一个                     |
| **400**       | `invalid_json` / `missing_field` / `missing_bot_id` | body 不是合法 JSON／必填字段缺失／URL 缺 bot\_id | 别原样重推，先检查序列化                      |
| **401**       | `unauthorized`                                      | 口令缺失或不对                                   | **别拿旧口令傻重试**，见下方「401 自愈」      |
| **404**       | `bot_not_found`                                     | URL 里的 bot\_id 未配置                          | 回推地址与 LobeHub 侧配置不一致，找管理员核对 |
| **405**       | `method_not_allowed`                                | 非 POST                                          | —                                             |
| **503 / 5xx** | `not_ready` / `internal`                            | 未就绪（如刚启动身份未解析）/ 内部错误           | 重试，1 秒起步，最多 3 次                     |

**三条内置规则**：

1. **去重**：幂等键是 `bot_id + event_id`，24 小时 TTL 窗口（当前实现为进程内存窗口；多实例部署需全局去重时切 Redis `SET NX EX`，v6 允许两种实现）。同一个 `event_id` 推两次，第二次也回 200 但被忽略。御风不用自己做去重窗口，断线重连后从没推成功的接着推。
2. **401 自愈**：LobeHub 收到 401 会自动重新调一次 B2（多实例间 SET NX EX 限频，一个冷却窗最多一次），把当前口令重新下发。御风的正确恢复动作：等几秒 → 收到新的 B2 调用就更新存下的口令 → 用新口令按原 `event_id` 补推；**不要丢弃用户消息**，队列积压超限才允许丢最旧并记日志。重试纪律：同事件最多重试 3 次（1s → 2s → 4s），仍 401 停手告警人工核对。
3. **先回再干**：200 的意思是「收到了」不是「办完了」。回复用户走 B4/B5 异步送达，别在回推连接里等任何内容。

**时效约束**：推按钮点击（A3）时，从用户点击到 LobeHub 调 B8 应答必须 **30 秒内**完成 —— 按钮事件要即时推、别攒批。普通消息无此约束。

### 2.2 A2 事件一：用户消息（type = `message.created`）

**什么时候推**：御风用户给 bot 发了任何消息 —— 绑定口令 `/start <token>`、斜杠命令 `/agents`、普通聊天。**只管转寄，不用理解内容**。

```json
{
  "data": {
    "message_id": "30002",
    "chat_id": "20001",
    "sender": { "id": "20001", "name": "李超", "username": "lichao" },
    "text": "/start e3b0c442...",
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

### 2.3 A3 事件二：按钮点击（type = `callback.pressed`）

**什么时候推**：用户点了 B4/B5 消息上的按钮。**30 秒内推到**（原因见 B8）。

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
- **8 秒内响应**：LobeHub 设 8 秒超时；瞬时网络错误（超时 / 连接重置 / 拒连 /socket hang up）自动重试一次；429 等 `retry_after` 秒（封顶 30 秒）后再试一次。
- **成败只看 HTTP 状态码**：2xx = 成功（200 带 JSON / 204 无 body，不读 body 内容）；非 2xx 解析统一错误信封 `{ "error": { "code", "message", "retry_after"? } }`。
- **`error.code` 是机器可读的降级依据**，取值必须精确等于 B0.1 表中的码，`message` 随意。

**B0.1 错误码表（全集，8 个接口共用）**

| `error.code`          | HTTP | 场景                           | LobeHub 实现                                                 |
| --------------------- | ---- | ------------------------------ | ------------------------------------------------------------ |
| `invalid_token`       | 401  | bot\_token 不认识或已失效      | 凭证校验失败 / 启动报错；入站侧触发 401 自愈                 |
| `invalid_webhook_url` | 400  | B2 的 webhook\_url 不合法      | 启动报错（运行状态 failed，日志可见）                        |
| `text_empty`          | 400  | 消息正文为空                   | 该条放弃记日志（LobeHub 侧空文本直接跳过发送，正常不会触发） |
| `chat_not_found`      | 400  | 会话 ID 不认识                 | 该条失败；一直这样说明绑定失效。B6 typing 对它直接忽略       |
| `text_invalid_markup` | 400  | 富文本标记解析失败             | **自动去掉标记用纯文本重发一次**（B4/B5 都会降级）           |
| `recipient_blocked`   | 403  | 用户屏蔽了 bot                 | 记日志，不重试                                               |
| `rate_limited`        | 429  | 御风限流                       | 等 `error.retry_after` 秒（封顶 30s）后重试一次              |
| `not_modified`        | 400  | B5 新旧内容一致                | **静默忽略，一切正常**—— 流式收尾常见，是正常路径不是故障    |
| `message_not_found`   | 400  | 要编辑的消息不存在 / 太旧      | **自动降级**：放弃编辑，改用 B4 新发一条                     |
| `callback_not_found`  | 400  | B8 的 callback\_id 无效 / 过期 | 记日志，不回滚 —— 切换动作在服务端已完成                     |
| `command_invalid`     | 400  | B7 命令名 / 描述超限           | 记日志 —— 菜单缺失，对话不受影响                             |

### 3.2 B1 `GET /v1/bots/me` — 「你是谁？」

**什么时候调**：管理员保存渠道凭证时、每次 LobeHub 启动时。

**要回**：

```json
{ "bot_id": "10001", "name": "御风小助手", "username": "yufeng_assistant" }
```

`bot_id` **必须等于渠道配置里的 bot\_id**（即收件口 URL 末尾那段），对不上 LobeHub 判定凭证无效（提示 Bot ID mismatch）。token 无效 → 401 + `invalid_token`。

### 3.3 B2 `PUT /v1/bots/me/webhook` — 「以后用户事件发这个地址」

**什么时候调**：LobeHub 每次启动调一次；发生 A1「401 自愈」时再调（口令以最后一次为准）。

**请求**：

```json
{
  "events": ["message.created", "callback.pressed"],
  "secret_token": "xK9dMq2L...共43位base64url",
  "webhook_url": "https://<LobeHub域名>/api/agent/webhooks/yufeng/10001"
}
```

**要回**：回显生效配置即可，`200 + {}` 也行（LobeHub 不挑）。**幂等**：同一 bot\_token 重复调用以最后一次为准，都要返回成功。

**出错**：url 不合法 → 400 + `invalid_webhook_url`，启动报错。

### 3.4 B3 `DELETE /v1/bots/me/webhook` — 「不用再推了」

**什么时候调**：管理员停用 / 删除渠道时。**要回**：`204 No Content`。失败（含 401）LobeHub 只记日志，不影响停用流程。

### 3.5 B4 `POST /v1/chats/{chat_id}/messages` — 「帮我发条消息」

**什么时候调**：① 推送通知；② 回复用户对话；③ 发带按钮的卡片（`/agents` 选智能体、绑定页链接）。

**请求**：

```json
// ①② 普通消息
{ "text": "<b>任务完成</b>：构建通过，耗时 3m12s", "markup": "html" }

// ③ 带按钮的卡片
{
  "text": "请选择要对话的智能体：",
  "markup": "html",
  "buttons": [[
    { "label": "✅ 收件箱", "payload": "messenger:switch:agt_1" },
    { "label": "编码助手", "payload": "messenger:switch:agt_2" },
    { "label": "打开绑定页", "url": "https://<LobeHub域名>/verify-im?token=..." }
  ]]
}
```

- `text` ≤4096 字（LobeHub 已截断，不会超）；`markup` 固定 `"html"`，`<b>` `<i>` `<code>` `<pre>` `<a href>` 要渲染成富文本，不能原样显示。
- `buttons` 可选，二维数组 = 按钮行。带 `payload` 的点击后回推 A3；带 `url` 的直接开浏览器跳转。`payload` 的值（含 `messenger:` 前缀）是 LobeHub 的暗号，**别解析别改写，照抄回传**。

**要回**：`{ "message_id": "30001" }` —— **`message_id` 必须回**，之后流式编辑（B5）全靠它定位。（想多回 `sent_at` 等字段也行，LobeHub 只读 `message_id`。）

**出错**：见 B0.1——`text_invalid_markup` 会触发纯文本重发一次；`recipient_blocked` 不重试；429 等 `retry_after`。

### 3.6 B5 `PATCH /v1/chats/{chat_id}/messages/{message_id}` — 「把那条消息改一下」

**什么时候调**：频率最高的接口。对话时 LobeHub 先 B4 发占位消息，AI 每生成一段就**全量改写**一次（打字机效果）；`/agents` 切换后还会用它重绘按钮卡片。

**请求**：`{ "text": "全量新文本", "markup": "html", "buttons": [[...]] }`（`buttons` 可选，编辑也可能带按钮，整体替换）。

**要回**：`204 No Content`。

**关键降级**（决定流程走向，见 B0.1）：`not_modified` 静默忽略；`message_not_found` 放弃编辑改 B4 新发；`text_invalid_markup` 去标记纯文本再 PATCH 一次。

> 流式期间这条消息每秒会被改 1–2 次，**别对「编辑」单独限流**，不然打字机会一顿一顿。

### 3.7 B6 `POST /v1/chats/{chat_id}/typing` — 「对方正在输入…」

AI 生成期间周期调用。请求体 `{}`，要回 `204`。客户端没这个概念就直接回 204 什么都不显示。`chat_not_found` LobeHub 直接忽略。

### 3.8 B7 `PUT /v1/bots/me/commands` — 「命令菜单」

启动时注册 `/agents`（列出并切换智能体）、`/switch`、`/help`。

```json
{ "commands": [{ "command": "agents", "description": "列出并切换智能体" }] }
```

`command` 不带 `/`（1–32 字符小写字母数字下划线），`description` 1–256 字。**要回**：`204`。就算不做菜单也要回成功 —— 接口失败会打断 LobeHub 的启动注册流程；`command_invalid` 记日志，用户手动敲 `/agents` 文字永远可用（走 A2）。

### 3.9 B8 `POST /v1/callbacks/{callback_id}/answer` — 「按钮点过了，别转圈了」

LobeHub 收到 A3 后**立即**调用（不等处理结果）。请求 `{ "text": "可选的轻提示文案" }`，要回 `204`。`callback_not_found` 记日志不回滚 —— 切换动作在服务端已完成，这只是反馈通道。

> **时效硬约束**：按钮点击后 30 秒内必须完成「御风回推 A3 → LobeHub 调 B8」，不然客户端按钮永远转圈。

## 4. 开工前交接的四件事（C1）

| 事项               | 约定                                                                    | 说明                                                                                      |
| ------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 网关地址           | 御风给域名，LobeHub 配 env `YUFENG_API_BASE_URL=https://<御风网关域名>` | 所有指令请求的基址；不配则 yufeng 渠道无法出站、无法保存凭证                              |
| bot\_id            | 御风侧分配，如 `10001`                                                  | 收件口 URL 路由用；B1 回包必须与配置一致                                                  |
| bot\_token         | 御风侧发的不透明令牌                                                    | 只放 `Authorization: Bearer` 头，**不进任何 URL**；每个智能体一组（bot\_id + bot\_token） |
| 推送口令（secret） | LobeHub 在 B2 下发 43 位 base64url                                      | 御风只存，回推事件时放 `X-Yufeng-Secret-Token` 头原样带回；防外人伪造事件                 |

## 5. 分步集成（C2）

| 步骤         | 干什么                    | 涉及         | 算过的标准                                                 |
| ------------ | ------------------------- | ------------ | ---------------------------------------------------------- |
| ① 通道打通   | 实现 B1/B2/B3 + A1 收件口 | B1 B2 B3、A1 | 口令存下；无口令 401 / 对口令 200；bot\_id 对得上；B2 幂等 |
| ② 绑定用户   | 转寄 `/start <token>`     | A2           | 绑定建立，`/verify-im` 页显示已绑定                        |
| ③ 对话全链路 | 实现 B4/B5/B6             | B4 B5 B6     | 通知送达、富文本渲染、流式打字机                           |
| ④ 按钮与菜单 | A3 转寄 + B7/B8           | A3 B7 B8     | 卡片按钮可点、30 秒应答、`/` 弹菜单（可选）                |

步骤②之后就能收通知，③之后才能聊天，④锦上添花。每步可独立联调。

## 6. 联调自测清单（C3）

| #   | 你做什么                     | 算过                                                     |
| --- | ---------------------------- | -------------------------------------------------------- |
| 1   | LobeHub 启动（或触发 B2）    | 存下 webhook\_url + 口令，回 200；再调一次也成功（幂等） |
| 2   | 不带口令头往收件口推一个事件 | 回 **401**                                               |
| 3   | 带对口令再推                 | 回 **200**                                               |
| 4   | 用户发 `/start <绑定token>`  | 绑定建立，`/verify-im` 显示已绑定                        |
| 5   | 触发一条通知                 | 御风里收到消息，富文本正常渲染                           |
| 6   | 用户随便聊一句               | 「正在输入」→ 消息流式增长；重复编辑一次流程不断         |
| 7   | 用户发 `/agents`             | 收到带按钮的卡片，按钮能点                               |
| 8   | 30 秒内点「切换智能体」      | 按钮不转圈（B8 及时），切换生效，卡片重绘 ✅ 位置变了    |
| 9   | 看命令菜单                   | `/` 弹出命令（可选实现）                                 |
| 10  | 对一遍 bot\_id               | B1 回的 `bot_id` == 渠道配置的 bot\_id                   |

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

# ④ bot_id 未配置 → 期望 404（换成一个未配置的 id）
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/99999' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: <B2 下发的口令>' \
  -d '{"event_id":"evt_t4","type":"message.created","occurred_at":"2026-12-28T10:15:03+08:00","data":{"message_id":"m4","chat_id":"20001","sender":{"id":"20001"},"text":"ping"}}'

# ⑤ 非法 JSON → 期望 400
curl -i -X POST 'https://<LobeHub域名>/api/agent/webhooks/yufeng/10001' \
  -H 'Content-Type: application/json' -H 'X-Yufeng-Secret-Token: <B2 下发的口令>' \
  -d '{not-json'
```

## 7. 二期再说（一期不用做，不阻塞上线）

| 能力                            | 说明                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| 媒体上传                        | 预留形状 `POST /v1/chats/{chat_id}/files`（multipart）                                            |
| 文件下发                        | 智能体发文件给用户                                                                                |
| 表情回应 / 投票 / 话题群 / 置顶 | LobeHub 侧已把这些消息 API 列为 unsupported（`definition.ts`），调了会自动跳过 / 降级，不影响一期 |

## 8. LobeHub 侧配置与管理员指南

- **环境变量**：`YUFENG_API_BASE_URL=https://<御风网关域名>`。未配置时渠道无法保存凭证（校验时报「YUFENG\_API\_BASE\_URL is not configured」），出站不可用。
- **建渠道**：渠道配置页选 Yufeng，填 `botId` + `botToken`（密码框）。保存即走 B1 校验（token 存活 + bot\_id 归属一致 + 基址已配）。
- **webhook URL**：`{appUrl}/api/agent/webhooks/yufeng/{botId}`，渠道页直接展示（`showWebhookUrl`），无需手填；推送口令由 LobeHub 派生并在 B2 下发，**管理员不用管**。
- **运行状态**：启动 → B2 注册 → connected；失败态（如 `invalid_webhook_url` / 401）在运行状态与日志可见。
- **命令菜单**：启动时注册 `/agents` `/switch` `/help`（B7）。
- **与 Telegram 兼容层共存**（CUST-033）：现有 Telegram 管道经 `TELEGRAM_API_BASE_URL` 覆写指向御风兼容网关的路径**原样保留**，两渠道可并存；迁移 = 御风实现本 v6 协议 → 建 yufeng 渠道 → 旧 telegram 渠道停用，随时可回退。
- **多实例部署注意**：入站去重当前是进程内存窗口（单实例精确）；多实例时重复事件仍会被下游按消息 id 幂等吸收，需要精确全局去重再把 `dedup.ts` 换 Redis `SET NX EX`（401 自愈的限频已经是 Redis SET NX EX）。

## 附录：实现文件索引（本目录）

| 文件                          | 职责                                                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `protocol.ts`                 | 平台 id / 口令头 / 事件 zod schema / B0.1 错误码 /thread id（`yufeng:{botId}:{chatId}`）  |
| `helpers.ts`                  | 口令派生（HMAC-SHA256 (KEY\_VAULTS\_SECRET, botToken) → base64url）+ 恒时比对             |
| `dedup.ts`                    | 入站去重：`botId + event_id`，24h TTL，每小时清扫                                         |
| `api.ts`                      | B1–B8 出站 REST：Bearer、8s 超时、瞬时错误重试一次、429 retry\_after、错误信封解析        |
| `adapter.ts`                  | 入站 webhook：口令校验、信封校验、去重、先回再干；B4/B5/B6 出站 + 降级链                  |
| `client.ts`                   | 生命周期：start/reconcileWebhook（B2）/stop（B3）、B1 凭证校验、命令注册（B7）、messenger |
| `definition.ts` / `schema.ts` | 平台定义与渠道字段（botId /botToken）                                                     |
| `markdownToHTML.ts`           | markdown → 御风 HTML 富文本（自包含副本，不依赖 telegram 目录）                           |

**注册点**（对上游的最小侵入面）：`platforms/index.ts` 仅 3 行（import /export/register）；env `YUFENG_API_BASE_URL`；locales `channel.yufeng.*`（en-US + zh-CN）。Telegram 管道行为零变化。

**契约修订规则**：实现中发现 v6 缺口，回写修订 v6 文档并记录，不在实现里私自扩展协议。
