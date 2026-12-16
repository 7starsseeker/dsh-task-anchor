# dsh-task-anchor

> English: [README.md](README.md)

任务执行中被打断时，别让原任务悄悄消失。

[![selftest](https://github.com/7starsseeker/dsh-task-anchor/actions/workflows/selftest.yml/badge.svg)](https://github.com/7starsseeker/dsh-task-anchor/actions/workflows/selftest.yml)
[![npm](https://img.shields.io/npm/v/dsh-task-anchor.svg)](https://www.npmjs.com/package/dsh-task-anchor)
[![npm downloads](https://img.shields.io/npm/dm/dsh-task-anchor.svg)](https://www.npmjs.com/package/dsh-task-anchor)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.15-brightgreen.svg)](package.json)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-1F3A8A.svg)](https://github.com/7starsseeker)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/7starsseeker/dsh-task-anchor/)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

一个零依赖的 DeepSeek Harness 宿主插件：**用一份 system prompt 契约和一份可跨回合存活的挂起锚，让中途插话不把原任务悄悄挤掉；当回合带着未完成的 todo 收尾或转交排队消息时，默认再把一条提醒 `steer` 回当前回合。** 它不替用户决定是否打断，也不机械结束回合。

不加 core patch、不 fork、不改会话投影。

---

## 它解决的失效

DSH 里插话有两条投递路径，两条都可能把原任务丢掉：

| 路径 | 机制 | 失效点 |
| --- | --- | --- |
| steer（忙时 Enter） | 消息进 `inbox` 的 `next-step`，下一个 step 边界被 claim，作为普通 `user/message` 进入模型上下文 | 插话与开场 prompt **同形同权**（`packages/core/session/src/surface.ts` 逐字投影，是 2026-07-20 的刻意设计）；系统提示里没有任何关于中途消息的指令，模型很容易把「最新一条 user 消息」当成唯一任务 |
| queue（排队） | 消息进 `next-turn`，当前回合正常结束、下一回合才投递 | 原回合在 todo 未完成时结束，**没有任何人检查它留下了什么**；下一回合被新消息占据 |

两条路径的共同点：**todo 清单在 `turn/start` 时被投影清空**（`packages/todo/tool-todo/src/index.ts`），模型下一轮不再被提醒「还有活没干」。

**先把范围说清楚。** 它**缓解**漂移，不能消除。插话仍然占据它落到的那个 step，模型也仍然可能在下一个边界之前就转向——契约是建议性的，守卫只在回合已经收尾时才可能触发。真正改变的是「计划能扛过这次转向」：计划被写下来、被重新渲染，默认配置下带着未完成 todo 的回合收尾会再收到一次提醒。它仍可能被跳过（关守卫、`returnPolicy: wait`、末句是提问、次数用完）；要把缺口本身补上——让中途消息先排队，并给它一个与开场 prompt 不同的身份——那是宿主（DSH 核心）的决定，不是插件该替它做的。

## 它做的事

1. **契约（system prompt section，`task-anchor:contract`）**
   每次请求注入一段规则（`buildContractText()` 生成，约 6.2K 字符，具体 token 取决于 tokenizer）：中途 user 消息是「新输入」，不是「任务的替代品」；先判断它属于补充约束 / 修正当前步 / 追问 / 新任务 / 改目标或中止，再决定动作。同一段还写着：被挂起的计划怎么记账、什么中间结论值得落盘、用户回答你问过的问题是**决定**而不是情报、被取消的任务之后不再复述。永不静默丢弃未完成的工作。

2. **插话锚（`session/event` → `agent/inbox/spliced` → 一个 JSON 文件）**
   开启 `onInterject: triage` 时，中途 user 消息被排进下一步（且当时有回合正在运行）就立即写快照，所以认领这条插话的 step 已经能渲染 `## Interjection during this turn`；`agent/pre-step` 只作兜底（用于没有 `spliced` 事件、直接交付 claimed batch 的路径）。v4 快照存未完成 todo `items`（可以为空）、`progress`（本回合最后一条非空可见 assistant 文本，截 240 字，没有则退回开场 user 文本）以及按到达顺序排列的 `interjections: [{seq, text}]` 历史。因此没有 todo 的回合也有锚；改写 todo 不会立即删锚（同回合只过滤显式标成 `completed` 的项，到 `turn-stopping` 才结算）。无 todo 的快照只覆盖被插话的这一回合；带开放 todo 项的挂起快照跨回合继续以 `## Suspended work` 渲染，直到没有任何挂起项仍开放。没有快照但有待办时，段末只追加一行 `Open items: …`——todo 面板只是当轮表面，日志不是。

3. **守卫（`agent/turn-stopping`）**
   默认 `guard: true`、`returnPolicy: auto`。满足全部条件时，用 `agent.steer()` 把一条 notice 塞回当前回合：
   - 本回合在 `agent/pre-step` 观察到 `step > 1` 的中途 user 消息，**或** `triggerQueued` 为真且 `inbox.nextTurn` 里有排队消息；
   - 最近一次 `todo/write`（不超过 `maxStaleTurns` 个回合）里还有 `pending` / `in_progress` 项；
   - 本回合最后一句不是提问（`skipWhenAsking: true` 时跳过，避免打断「停下来问用户」）；
   - 回合未被中止，本回合没催过，会话内没超过 `maxNudgesPerSession`。

   这时模型多走一步：干完，或写明「剩下 X，因为 Y」。notice 以插件自己的 source kind `plugin:task-anchor` 交给公共的 `agent.steer()`；这是插件唯一会主动追加到会话里的内容。

4. **观察与兜底记录（`agent/pre-step`）**
   插件始终把 `next()` 返回的 decision **原样返回**，不改写批次、不 `reject`、不重投。它只在观察到中途 user 消息时记 debug 日志；`triage` 下若 splice 事件缺失，则在这里写或追加快照；`guard` 开启时把本回合记为待检查的 `steeringTurns`。它不是「只读钩子」，但不改变消息投递。

5. **回合边界维护（`agent/turn-stopping`）**
   无论 `guard` 是否开启、`returnPolicy` 是 `auto` 还是 `wait`，只要还在记录，回合收尾都会给本回合快照记下 `stoppedAt`（最后一段可见 assistant 文本），并按最新 todo 清单结算：没有仍开放的挂起项（含本来就没有 todo 的 progress-only 快照）就删除快照；仍有开放项则保留，下一回合继续作为 `## Suspended work`。

快照会顺手清扫：写新快照时删掉**其它会话**里超过 `storeTtlDays` 天的 `suspended-*.json`。插件从不触碰 DSH 自己的会话归档。

## 安装（挂进一个 profile）

```powershell
# 1) 把本目录登记成 profile 依赖与 bundle
#    编辑 <DSH_HOME>/profiles/desktop/package.json：
#    dependencies 加  "dsh-task-anchor": "link:<本仓路径>"
#    dsh.profile.bundles 加 "dsh-task-anchor"
# 2) 建立链接
cd <DSH_HOME>/profiles/desktop
pnpm install
# 3) 重启 DSH（宿主插件在启动时加载，热重载不覆盖 profile bundle）
```

也可以把 `dependencies` 的值换成 npm 上的已发布版本，再执行 `pnpm install`；npm 包与 GitHub tag 同步，本地未发布的改动请用 `link:` 验证。

`<DSH_HOME>` 指包含 `profiles/` 的那一层目录（DSH 存放 profile 数据的位置）。

验证加载：

```powershell
Get-Item <DSH_HOME>/profiles/desktop/node_modules/dsh-task-anchor |
  Select-Object Name, LinkType, Target
```

## 配置

写在 `cordis.patch.yml` 的 `config:` 下，全部可省略：

| 键 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 总开关；`false` 时不注册任何东西 |
| `contract` | `true` | 是否渲染契约、锚与 `Open items`；关闭后系统提示里不再有这些段（`triage` 仍会按插话写快照文件，守卫独立工作） |
| `guard` | `true` | 是否启用 turn-stopping 守卫；关闭后仍做 `stoppedAt` 与快照结算 |
| `onInterject` | `triage` | `triage` = 插话到达时写/更新快照并渲染锚；`off` = 不记录、不渲染锚与 `Open items`，契约和守卫仍独立工作 |
| `returnPolicy` | `auto` | `auto` = 满足条件时 `steer` 提醒；`wait` = 保留落盘与锚，但不 `steer`。单靠 `wait` **不能中止正在跑的回合**，见 DESIGN §7.4 |
| `triggerQueued` | `true` | 守卫是否也把「下回合已有排队消息」算作触发条件 |
| `skipWhenAsking` | `true` | 守卫在回合末句是提问时跳过 |
| `maxNudgesPerSession` | `6` | 守卫每会话最多催几次；`0` = 只观察 |
| `maxNoticeItems` | `5` | 守卫 notice、`Open items:` 与锚的 todo 项列表最多列几项（`progress` 与插话历史另计） |
| `maxStaleTurns` | `3` | todo 清单跨多少回合后视为过期（只影响守卫） |
| `storeDir` | `<DSH_HOME>/task-anchor` | `suspended-<session>.json` 存放目录；回落到 `~/.dsh/task-anchor` |
| `storeTtlDays` | `7` | 写快照时顺手清理其它会话超过 N 天的快照；`0` 关闭 |

旧的实验性配置 `forceStop` / `cancelPatterns` / `amendPatterns` 已在 0.5.0 移除。旧配置里仍带着这些键也能加载，但键会被忽略：本插件不会 reject step、不会改 inbox，也不会重投消息。

首次运行提示和 `first-run.json` 已在 0.5.1 移除：全新 store 的第一次启动也只渲染契约，不向模型索要一次性播报，不写标记文件。store 目录只在第一次保存快照时按需创建。

## 边界（明确不做的事）

- **不替模型分类，也不强制分流**：插件不调用模型、不做关键词判定。插话的关系判断由契约和模型负责；程序只生成提示文字，并按 todo 日志做机械守卫。
- **step 1 的批次不计为守卫触发**：`claim()` 在第一步会同时取走 `next-step` 与 `next-turn`，无法仅凭 step 区分「插话」与「开场」，所以 `agent/pre-step` 不把 step 1 视为中途插话。若此前已有打开回合且收到 `spliced`，同回合锚仍可能由 splice 路径记录。
- **守卫要有近期开放 todo 才催**：完全没写过 todo 的回合不会被守卫催；但如果最近 `maxStaleTurns` 回合内留下过 `pending` / `in_progress` 项，即使本回合没重写清单，收尾仍可能被催。没有 todo 的被插话回合仍可拿到基于 `progress` 的同回合锚。
- **不延迟、不替换、不重投插话**：不修改 `pre-step` 的 decision，不搬动或删除 inbox 消息，不返回 `reject`，不直接结束回合。停止与否仍由模型按契约与锚判断；唯一的额外写入是默认 `auto` 下 `agent.steer()` 追加的插件 notice（`guard: false` 或 `wait` 时不写）。
- **不动 `surface.ts` 的逐字投影**：模型侧的「插话」身份仍然是平的；要渲染层标记必须走 meta renderer + 新 Agent Note。

## 与同类插件的关系

- `dsh-loop-continue`、`dsh-early-stop-guard` 也在 `agent/turn-stopping` 上 `agent.steer()`。本插件每回合最多催一次，但两个插件同时装时同一回合可能各催一次；建议按需二选一。
- `dsh-todo-float-ball` 只做 UI 展示（「被插话打断后丢失的安排」），不注入模型；与本插件互补。

## 验证

```powershell
cd <本仓路径>
node --test     # 48 条单测：策略判定 + apply() 接线 + store 清扫，不需要启动 DSH
```

端到端手测（重启后）：

1. 让 agent 做一个多步任务（写不写 todo 都行）；
2. 某一步还在跑时插一句追问或补充；
3. 观察紧接着的下一步 system prompt 是否已经带上 `## Interjection during this turn`，以及模型是否先确认/处理插话并继续原任务；若当时有开放 todo，再看回合收尾前是否出现 `[task-anchor]` notice。

日志关键字：`task-anchor: steered a reminder`（info）、`task-anchor: mid-turn user message observed`（debug）。

已确认（2026-11-15）：重启后会话 system prompt 里出现契约段 `## Mid-turn user messages` ⇒ 插件加载与 section 注入正常；插话时落盘 `suspended-<session>.json` 并渲染 `## Suspended work`；回合收尾出现 `[task-anchor]` notice。当时的 v0.4.1 在改写清单删去挂起项后会删除快照；v0.5 改为到回合边界结算。

早期宿主复检（2026-11-19 的 DSH 0.2.2-rc.5、2026-12-16 的 0.3.0-rc.3）确认了本插件站立的宿主面：`ctx.systemPrompt.section()`、`agent/pre-step` 瀑布与 `next()` 决策、`agent/turn-stopping`，以及 `Agent` / `Session` 的 inbox、`steer()`、`snapshotEvents()`、`deriveMessages()`。当前单测数是 48/48（`node --test`）；0.5.0 同回合锚的 live 证据记在 [docs/STATUS.zh-CN.md](docs/STATUS.zh-CN.md)。0.5.1 移除首次运行提示后的行为目前由离线单测验证。

`returnPolicy: wait` 也实测过一次：守卫如预期保持安静，**但回合没有停** —— 模型自己接着做挂起的那份计划了。这是能力边界：`wait` 只拿掉「催」这个动作，剩下的只有契约措辞能请求它停。主路径是上面那条同回合提示：模型在插话落地的那一步就看到「挂起的是什么、刚来的是什么」，由它自己决定。

实验性的 `forceStop` 开关（`off` / `always` / `triage`）及其关键词表（`cancelPatterns`、`amendPatterns`）已在 0.5.0 整套移除。在模型读到插话前就结束回合，等于插件替用户做决定，还会把补充或修正变成被打断的回合。旧配置键会被忽略；插件不 reject step、不改 inbox、不重投消息。

## 现状

进度、证据、未验证项与下一步：见 [docs/STATUS.zh-CN.md](docs/STATUS.zh-CN.md)。设计取舍：见 [docs/DESIGN.zh-CN.md](docs/DESIGN.zh-CN.md)。

## 卸载

从 profile 的 `dependencies` 与 `dsh.profile.bundles` 里删掉两行，`pnpm install`，重启。
