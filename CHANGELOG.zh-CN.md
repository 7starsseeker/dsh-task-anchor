# 更新日志

只记**两次公开发布之间**的净变化。开发过程中没发布过的中间版本不列。

## 0.5.1 — 2026-12-16

**移除——首次运行提示**

- 删除一次性的 `## First run` 提示段、`first-run.json` 标记及其读写函数，以及 `apply()` 中的首次检测。全新 store 的第一次启动现在只渲染正常契约，不要求模型播报，也不写标记或空目录；store 目录由第一次真正保存快照时按需创建。
- 删除 `buildFirstRunText()`，以及只为该提示存在的 `package.json` manifest import 与 `version` 导出。`package.json` 仍是 npm 与 CHANGELOG 的唯一版本来源；运行时代码既不读取也不硬编码它。旧版本遗留的 `first-run.json` 会被忽略，不再读取或清扫。
- **测试**：由 51 条降为 48 条（`node --test`）：删除两条提示文案策略测试、两条首次运行接线测试（含旧运行时版本一致性检查），新增一条接线测试断言全新 store 只渲染正常契约且不创建 store 目录。目前由离线单测验证，尚未在 DSH 下 live 运行。配置键无变更。
- **文档校正**：契约原样约 6.2K 字符且每请求常驻，实际 token 随分词器变化；早期发布说明里的“约 320 tokens/请求”偏低。README、`docs/STATUS.zh-CN.md` 与 `cordis.patch.yml` 注释的体积说明已同步。0.5.0 的措辞也收紧为：插件不改写或重投消息，但不是零写入——会落快照，也可通过 `agent.steer()` 追加自身提醒。

## 0.5.0 — 2026-12-16

**同一步可见的插话锚**

- 用户插话进入下一步队列（`agent/inbox/spliced`）时就写快照，所以认领插话的那一步已经能渲染 `## Interjection during this turn`。`agent/pre-step` 保留为兜底，不会重复追加 splice 钩子已记录的一批 claimed 消息。
- 锚不再依赖 todo 清单。快照 v4 存未完成 todo `items`（可为空）和 `progress`（本回合最后一条非空 assistant 文本，没有时退回开场用户文本，截 240 字）。改写或删除 todo 不再立即忘掉锚：同回合渲染保留到达时的基线，只剔除显式 `completed` 的项；结算推迟到 `turn-stopping`。无 todo 的快照只覆盖被插话的这一回合；仍有开放 todo 项的快照跨回合继续显示为 `## Suspended work`。
- 快照形状为 `{version: 4, session, turn, seq, at, interjection, interjections, items, progress, stoppedAt}`。v3 文件读成只含一条插话的 v4；v2 及更早版本忽略。

**提示契约**

- 插话确认格式（如 `已收到补充信息：…`）只在同一步含有同回合插话块时使用；开启新回合的普通消息正常直接回答。
- 补充并修正分流规则：重复指令先简短提示「你这条指令重复了，我继续处理当前任务」再继续；新增约束或修正先确认、更新受影响的项再继续；提问或闲聊先回答，再在同一回合回到原任务。默认继续；只有明确要求打断／取消／改目标，或继续会与新消息冲突、造成不安全或白费的改动时才提前停下。
- 同回合锚列出到达时的工作、打断它的插话原文及 session 事件号（可用 `session_event_read` 回读），以及适用的处理读法。

**同一回合的多条插话**

- `interjections: [{seq, text}]` 按到达顺序保留每条插话；`interjection` 仍是最新原文的兼容字段，首次的 `progress`/`items` 基线保持冻结。
- 契约与锚补上仲裁规则：后到的冲突指令覆盖较早的指令；修正或约束更新目标项；独立请求不会因新消息到达而被丢掉；取消会连带丢弃依赖它的过期工作；处理完所有仍有效的请求后，除非最新指令已停止或替换原任务，否则恢复被搁置的工作。
- 单条插话沿用 `Message that interrupted it: "…" (session event #seq)`；多条渲染为 `Messages that interrupted it, oldest first:`，每条一行并带各自事件号。

**移除——硬停**：实验性开关 `forceStop`（`off` / `always` / `triage`）及其关键词表 `cancelPatterns` / `amendPatterns` 已整套删除。在模型读到插话前就硬停回合，等于插件替用户做决定，还会把补充或修正变成被打断的回合，因此不保留为可选功能。旧配置键仍可传入但会被忽略。插件不再改写或重投用户消息：不做插话性质的结构化分类，也不上 `tools/pre-execute` 强制门槛；`returnPolicy: auto` 下守卫只通过 `agent.steer()` 追加自身提示。既有键的默认值不变（`onInterject: triage`、`returnPolicy: auto`），未新增配置键。

**测试**：51 条（`node --test`），覆盖同回合 splice 锚、无 todo 快照的回合结算、多条插话有序历史，以及旧 `forceStop` 配置被忽略。离线探针验证 splice 路径、无 todo 快照、回合边界结算与多条插话有序历史；真实 DSH 会话验证同回合锚与多插话有序列表。

## 0.4.1 — 2026-11-15

**首次运行提示**

- 第一次对着某个 store 启动时，契约段后追加 `## First run`：列出会改变行为的开关（`returnPolicy`、`forceStop`、`onInterject`、`storeTtlDays`）及其当前值，要求模型用一小段话转述并问用户要不要改。`first-run.json` 记录「已提示过」；store 不可写只意味着下次启动再来一遍。

**测试**

- 快照断言改为只数 `suspended-*.json`（store 里现在还有首次运行标记）。新增两条接线测试：同一 store 只提示一次、说明里的版本号必须等于 `package.json`；另两条策略测试覆盖提示文案。

## 0.4.0 — 2026-11-15

**同回合插话提示**（主路径）

- 插话发生在**当前正在跑的回合**时，那份快照不再渲染成 `## Suspended work`，而是 `## Interjection during this turn`：列出被挂起的条目、插话原文、三个读法（取消 → 重写清单；补充 → 就地改项；另一件事 → 本回合就停、一句话说明挂起了什么、回答用户刚问的），要求模型在**这一回合内**自己判断。插件不打断、不重投消息；下一回合开始后同一份快照回到 `## Suspended work` 的提醒措辞。

**强行拦停**（`forceStop`，默认 `off`，实验性）

- `forceStop: always` 时，中途消息不再只是「记下来」：`agent/pre-step` 把这一批消息放回 `next-turn` 并返回 `reject`，回合在那个边界就结束（`turn/end` 记为 `blocked`），不会为这条插话再花一次模型调用；消息由下一回合开头交付。代价是宿主把它当成「回合结束」并播放提示音，所以这不是推荐路径。
- `forceStop: triage` 时先看文本：像取消（`cancelPatterns`）或像补充修改（`amendPatterns`）的插话**不停回合**，留给人/模型按契约改写 todo；只有像「另一件事」的插话才停。这是关键词启发式，不是语义判断——标记表可覆盖。
- 放回是**先落盘再结束**（写进 inbox 的持久化 splice），唤醒推到 `setImmediate` —— 因为驱动还在跑时发出的 wake 会被吞掉。若 agent 一直没回到 idle，消息就留在队列里，等下一个边界再交付。
- 默认关：结束一个正在跑的回合比「把它记下来」强硬得多，这个决定留给用户。

**配置**：新增 `forceStop`（`off`/`always`/`triage`）、`cancelPatterns`、`amendPatterns`。**测试**：48 条。

**文档**：两份 README 都加了「实验性：硬停（`forceStop`）」一节 —— 机制、六条限制（停的是回合不是计划、没有 assistant 收尾语、宿主提示音、`triage` 只是关键词、唤醒推迟到 idle、默认 `off` + `auto`），以及为什么它默认关。

## 0.2.3 — 2026-11-15

**发布方式**

- `.github/workflows/publish.yml`：推 `v*` tag 即由 GitHub Actions 通过 **trusted publishing（OIDC）** 发布到 npm —— 不需要长期令牌，也不需要在仓库里配 secret。先跑测试；公开仓 + 公开包会自动生成 provenance。
- `RELEASING.md` / `RELEASING.zh-CN.md` 写明 tag 驱动的流程、新建 trusted publisher 配置的 2 天验证窗口，以及手动兜底。

**文档**

- 两份 README 底部加官方 *powered by dsh* 徽章；商城徽章撤掉，等收录之后再放回来。

## 0.2.2 — 2026-11-15 — 首次公开发布

**提示契约**（`task-anchor:contract`，system prompt section，约 320 tokens/请求，`contract: false` 可整段关掉）

- 中途 user 消息是「新输入」，不是「任务的替代品」：补充约束 / 修正当前步 / 追问 / 独立新任务 / 改目标或中止。
- 被挂起的计划怎么记账（取消 = 重写清单去掉它；补充 = 改写该项；挂起 = 保留它并把新活加进清单），以及被取消的任务之后不再复述。
- 用户回答你问过的问题是**决定**而不是情报：把动作写进 todo，跑完、在回复里写清「跑了什么、回了什么」才算完。
- 两个任务同时来：执行是串行的；什么时候该增量交付；什么条件下把一个任务交给 subagent（三条判据同时成立）；排序规则（用户指定 > 依赖 > 短优先 > 接近完成）。
- 收尾规则随 `returnPolicy` 变：`auto` 明说会有提醒把回合拉回来；`wait` 要求处理完插话就停，并声明挂起计划原封不动、等用户开口。
- 重取昂贵的中间结论写成文件、todo 指向它；一次搜索就能重取的不落。

**挂起计划**

- 插话到达且清单里还有未完成项时，把未完成项写一次到 `suspended-<session>.json`。
- 之后每次组装 prompt 渲染 `## Suspended work`：还剩哪些、打断它的是哪句话、停在哪、以及当时的会话事件号（`session_event_read` 可回读）。
- 项从清单里消失（做完或取消）即消失；全部消失时删文件。不按轮数过期，所以安静一段后说「继续」仍能接上。
- 没有快照但有待办时，段末只追加一行 `Open items: …`——todo 面板是当轮表面，日志不是。

**守卫**

- `agent/turn-stopping` 上：本回合收到插话（或下回合已有排队消息）且最近的 `todo/write` 还有未完成项时，`agent.steer()` 把一条 notice 递回本回合，让模型干完或写明「剩下什么、为什么」。
- 每回合最多一次、每会话最多 `maxNudgesPerSession` 次；本回合以提问结尾时跳过（`skipWhenAsking`）。

**配置**：`enabled`、`contract`、`guard`、`onInterject`、`returnPolicy`、`triggerQueued`、`skipWhenAsking`、`maxNudgesPerSession`、`maxNoticeItems`、`maxStaleTurns`、`storeDir`、`storeTtlDays`。全部可省略。

**维护**：写快照时顺手清理其它会话超过 `storeTtlDays` 天的 `suspended-*.json`；DSH 自己的会话归档从不触碰。

**测试**：37 条（`node --test`，不需要启动 harness）。零运行时依赖。
