# 设计说明：为什么是「契约 + 守卫」而不是改 core

> English: [DESIGN.md](DESIGN.md)

## 1. 数据流（DSH 0.1.2-alpha.1 的真实顺序；0.2.2-rc.3 行号见下）

```
用户忙时输入
   └─ controller prompt()                              packages/api/session-controller/src/commands.ts:283
        ├─ mode=steer → agent.steer(msg)               core/agent-loop/src/agent.ts:133
        │    └─ inbox.splice('next-step', …)           core/agent/src/inbox.ts:86
        └─ mode=queue → agent.followup(msg)
             └─ inbox.splice('next-turn', …)

step 边界
   ├─ inbox.claim(target, turn)                        inbox.ts:71
   │    = 全部 next-step + (target==='next-turn' ? 1 条 next-turn)
   ├─ systemPrompt.assemble(assembleContextFor(agent)) agent.ts:237   ← 契约 section 在这里展开
   ├─ agent/pre-step waterfall                        agent.ts:238   ← 本插件挂接于此；triage 下若 splice 漏记，在此兜底写快照
   ├─ session.append('user/message', msg)             agent.ts:289   ← claim 到的每条都落盘
   └─ step(assembly, …)

turn 边界
   └─ 若 turnEnds && inbox.nextStep.length === 0 → agent/turn-stopping   agent.ts:302-306
        └─ 本插件：条件满足则 agent.steer(notice) —— 机器重读 inbox，再走一步
```

两条关键不变量：

1. **没有「只进请求、不进日志」的通道。** pre-step 返回的 `messages` 会在 `agent.ts:289` 逐条 `session.append`；`assembly` 与它们分离，但它只是 system prompt。所以「在插话旁边贴一个临时说明」在插件层做不到，只能进持久转录——这正是契约放 system prompt（每次请求动态展开、不落盘）的原因。
2. **pre-step 的 `decision.messages` 是替换整个批次。** 监听器必须 `await next()` 后**追加**，返回自己的数组会把用户消息吞掉（这是水坝式 middleware 的通用坑，与具体插件无关）。

## 2. 为什么不做关系判定

插话与任务的关系（补充约束 / 修正当前步 / 追问 / 新任务 / 改目标）**不是可自动判定的量**：

- 文本上「顺便把 A 也改了」既可能是补充约束，也可能是新任务；
- 一旦判错方向，代价不对称：把「停，方向错了」判成「补充约束」会继续做错事。

所以分层：

| 层 | 谁负责 | 本插件的角色 |
| --- | --- | --- |
| 关系判断 | 模型（契约给出分类清单与默认倾向） | 提供判据，不代替判断 |
| 机械兜底 | 插件（有没有留下未完成的 todo） | 只做这一件事 |
| 用户纠正 | todo 清单 + 下一轮对话 | 提供可见的「还剩下什么」 |

## 3. 为什么守卫放在 turn-stopping

候选扩展点对比：

| 扩展点 | 能做 | 为什么没选 |
| --- | --- | --- |
| `agent/pre-step` 注入 | 把说明和插话同批送进模型 | 落盘为持久 user 消息，污染转录；且每步都要判断，成本高 |
| `systemPrompt.section` | 每次请求动态展开、不落盘 | 选它承载契约；但它是静态规则，无法对「这一回合失败了」作出反应 |
| `agent/turn-stopping` | 回合即将关闭、模型不欠响应时介入 | **选它做兜底**：只有真正「要结束了但活没干完」才付出一次额外模型请求 |
| 改 `surface.ts` | 给插话加渲染层身份 | 违反 2026-07-20 的刻意决策（逐字投影）；需要新 Agent Note + meta renderer |

turn-stopping 的语义是「模型不欠响应」，监听器 `steer()` 会让机器重读 inbox 再走一步（`docs/subsystems/core.md:1054`）。因此它的代价是**一次额外请求**，只在失败路径上付。

## 4. 判据与阈值

- 插话判定：`step > 1` 且批次含 `source.kind === 'user'`。`claim()` 的顺序决定了 step 1 的批次可能是 `[steering, opener]`，无法区分，故放过（已知边界）。
- 任务锚：最近一次 `todo/write` 的 `pending`/`in_progress` 项；`maxStaleTurns` 之外的清单视为过期。todo 投影在 `turn/start` 清空的是 UI/wire 投影，日志仍在（`packages/todo/tool-todo/src/index.ts:140-143`）。
- 不催的情形：末句是提问（`?`/`？` 结尾）、本回合已催、会话配额用尽、信号已 abort。
- notice 的 `source.kind` 是 `plugin:task-anchor`：format v4 拒收 `{kind:'plugin', plugin:'<id>'}`（写得进去、读不回来），生产者必须用自己的 kind。

## 5. 失败模式

| 失败 | 表现 | 处理 |
| --- | --- | --- |
| 没有 todo | 守卫不触发 | 契约里要求「用 todo 记录计划」；这是诚实的能力边界 |
| 模型把「催」当成新任务 | 又多写一段总结 | notice 明确写「finish or state what remains」，并只列未完成项 |
| 与 loop-continue 同 turn 双 steer | 两次额外请求 | 每 turn 一次上限；文档建议二选一 |
| section 重复注册 | `systemPrompt.section` 重名抛错 | 注册走 `ctx.effect`，dispose 时一并撤销 |

## 6. 验证策略

- 48 条单测：22 条策略（截断、过期、提问判定、默认值与旧 `forceStop`/`cancelPatterns`/`amendPatterns` 键被忽略、锚点渲染、锚点里的转录事件号、同回合/跨回合两种锚点措辞、无 todo 只有 `progress` 的锚、多插话 `oldest-first` 渲染、`Open items` 行、取消后不复述、授权后必须回报、`wait`/`auto` 两种收尾措辞、当前回合推导、插话确认 Scope）+ 25 条接线（section 注册、steer 时机、单 turn 去重、abort、自产 notice 不误判、落盘/重读/取消/久置不倒、同回合与跨回合两种渲染、`Open items` 三种形态、孤儿清扫、全新 store 首启只渲染契约且不写 `first-run.json`、同回合 splice 到达即渲染且 pre-step 不重复、同回合第二条插话不覆盖冻结基线、无 todo 快照在 `turn-stopping` 清除且不泄露到下一回合、旧 `forceStop` 配置不能 reject 或重投消息）+ 1 条 store（只删别的会话的陈旧快照）。全部不需要启动 harness。
- 端到端手测脚本见 README「验证」；日志关键字 `task-anchor: steered a reminder`。
- 不写「假装通过」的集成测试：真实 turn-stopping 需要模型产出，成本高且不稳定；改为日志可观察 + 单测覆盖判定。

## 7. 挂起计划：到达即落盘，回合边界结算

旧版（= 0.4.1）只认 `agent/pre-step` 那一刻的 todo 痕迹，而且把「挂起项不在最近 `todo/write` 里」立刻当成取消。2026-12-16 的真实会话（见 §9，会话标识已匿名化）证明这条判据在长会话样本上会静默失效：模型可能完全不写 todo，也可能在插话后的下一步就改写清单。现在改成：

1. **到达即写，首次冻结基线**：`session/event` 收到 `agent/inbox/spliced`（`target === 'next-step'` 且 `inserted` 含 `source.kind === 'user'`）时，若 `activeTurnOf(events) > 0`，立即用当时的日志建快照。splice 发生在上一步工具还在跑的时候，早于下一步的 prompt 组装 ⇒ 认领插话的那一步就已经能渲染 `## Interjection during this turn`。**同一 turn 的后续插话按到达顺序追加到 `interjections: [{seq, text}]` 历史（单值 `interjection` 保留为最新原文的兼容字段，不再丢掉更早的记录），同步更新 `seq` / `at` / `stoppedAt`；不改写首次的 `progress` 与 `items`**——模型回答上一条插话的文字不是被中断的工作。`agent/pre-step` 的 `remember()` 保留为兜底：同 turn 且 seq 不早于该 turn 开始时复用到达快照（claimed batch 已被 splice 记录则跳过，否则按兜底追加一条），否则重建。
2. **不再依赖 todo**：`items` 仍是最近一次 `todo/write` 的未完成项（可以为空数组）；另存 `progress = clip(inflightText(events, turn), 240)`——本 turn 最后一条非空 assistant 文本，没有时退回本 turn 开头的 `user/message` 文本。`items` 与 `progress` 都为空才不建快照。快照形状 `{version: 4, session, turn, seq, at, interjection, interjections, items, progress, stoppedAt}`；v3 文件在 load 时兼容读成只有一条 `interjections` 的 v4（不落盘迁移），v2 及更早按版本忽略，不迁移。
3. **改写不是立即取消**：同 turn 渲染保留到达时的项（只剔除最近清单里显式标成 `completed` 的项），并总是附上 `Work in flight when the message arrived`；跨 turn 才取 `items ∩ 当前未完成项`。若模型把原项改写/删除，快照在同 turn 仍在，到了 `turn-stopping` 再按回合边界结算：

| 结算时的事实 | 结果 |
| --- | --- |
| 挂起项全部被显式标成 `completed` | 立即 `forget`（同 turn 渲染时也过滤） |
| 有 todo 项，但没有任何挂起项仍处于 pending/in_progress | `forget`（改写掉/删掉的部分在回合边界视为取消） |
| 无 todo 快照（`items: []`，只有 `progress`） | 仅作为同回合的锚；被插话的 turn 的 `turn-stopping` 一到就 `forget`，不进入下一回合的 `## Suspended work`（没有开放 todo 就没有跨回合的「仍欠着」凭证） |
| 挂起项仍有未完成项 | 保留，只渲染仍开放的项 |

落到哪：`storeDir`（默认 `DSH_HOME/task-anchor`，再退 `~/.dsh/task-anchor`）下 `suspended-<session>.json`，计划全文仍不落盘；`items` 是「哪些项被挂起、跨回合仍欠着」的唯一副本，`progress` 是 todo 缺席时的同回合最小工作现场。**不按轮数过期**：跨 turn 的开放项一直显示到完成或回合边界结算为空；孤儿文件靠 `storeTtlDays`（默认 7 天）在下次写快照时清扫。`anchorTextFor()` 在非本回合且 `items` 为空时直接 `forget`，所以旧版遗留的无 todo 快照也不会跨回合渲染。

怎么读回来：system prompt 的同一 section 在每次组装时把快照渲染成 `## Suspended work` 或同 turn 的 `## Interjection during this turn`（未完成项 + 到达时的工作现场 + 按到达顺序列出打断它的每条插话及各自的 session event 号），**和契约共用一个 section**。措辞是 advisory 的（「用户说继续就从这里接；用户说取消就重写清单」），不是「必须继续」——否则就是另一种劫持。

**证据不进 prompt，但要可发现**：快照里的 `seq`（挂起那一刻最后一条事件的序号）也渲染出来，附一句「用 `session_event_read` 回读该事件附近的转录」。把已查到的东西塞进 prompt 是**每轮**付费，而压缩动的是上下文、session log 本身是完整的；所以正确做法是给一个入口，不是搬家。契约里因此多一条纪律：重取昂贵（不止一次调用、花了钱或配额、有外部副作用）的中间结论写成文件，todo 指向它；重取便宜的（一次搜索就能拿回来）不落。

### 7.1 没有挂起项时：一行 `Open items:`

只有「被插话打断」的那份计划才有快照。普通的多步任务没有插话，就只能靠 todo 面板——而面板是当轮的工具卡片，回合结束就没了，日志也不是模型每次都能读的东西。所以 section 在**没有快照但有未完成项**时，末尾追加一行 `Open items: <未完成项>; ...and N more`（`maxNoticeItems` 截断，单项 120 字）。有快照时不再追加，避免同一批条目在一段 prompt 里出现两遍。约 20–40 token/请求。

为什么必须从日志推导而不是从本步 payload：prompt 在 `agent/pre-step` **之前**组装（0.3.0-rc.3 仍是 claim → assemble → pre-step），本步的插话在 pre-step 时已经来不及进当前 prompt；所以到达快照挂在更早的 `session/event` 上，依靠 `liveSnapshots`（按 session id）让紧接着的组装直接读到它，而不是等 pre-step 写盘再读。

### 7.2 取消之后：不再复述

「清单里没了且回合边界结算为空」是插件的取消信号：锚点消失、`Open items` 不再列出、守卫不再提醒。这解决的是**状态**，不解决**嘴**——上一版实测里，模型在解释机制时反复把已取消的任务讲了三遍，用户听感就是「还在纠结」。所以契约多一节 `### After a cancellation`：取消之后就安静，不许在后续回复、解释、笔记、报告里复述被取消的任务；用户问原因就答一次，然后继续放下。这不是插件能机械拦的（它读不到我的正文），只能写进契约做软约束——和「advisory」同一层。

### 7.3 孤儿快照：只在写的时候顺手扫

三种「删不掉」的情况里，只有一种是真的：会话崩了或被搁置，那个会话再也不会走到 `turn-stopping`，`suspended-<session>.json` 就成了孤儿（`suspended-unknown.json` 就是这么来的）。另外两种是**设计信号**，不能删：模型忘了改 todo 时锚点一直显示，那本来就是「还欠着」的提醒；`Open items:` 是无状态渲染，没有盘可清。

清扫放在 `remember()` 里——也就是**只在写快照时**跑一次，不设周期任务，不扫每轮。范围卡死三条：只扫 `storeDir` 这一个目录、只认 `suspended-*.json`、永不删当前会话的文件；`DSH_HOME/sessions` 下的会话归档属于 harness 自己的管理，一个字节都不碰。阈值 `storeTtlDays`（默认 7 天，0 关闭）。宁可留一个孤儿，也不误删一份还有人要读的挂起计划。

### 7.4 `wait` 能做什么、不能做什么

`returnPolicy: wait` 只改一个分支：`agent/turn-stopping` 里提前 `return`，不发 steer。其余全部照旧——插话照样落盘、`## Suspended work` 照样渲染、`Open items:` 照样出现、todo 照样是唯一状态。

**做不到**（只开 `wait` 时）：中止一个正在跑的回合。`agent/turn-stopping` 是回合「已经决定收尾」时才派发的事件，`agent.steer()` 只能往回合里追加一步，两者都不具备「打断」语义。所以 `wait` 模式下能请求停下的只有契约文字（`### Waiting for the user`），效果取决于模型是否照做。

2026-11-15 实测：只开 `wait` 时守卫确实没催，但回合也没有停 —— 模型自己接着把挂起计划做完了。这不是配置没生效，而是「不催」与「让它停」是两件事。

需要「软停」的场景仍然推荐：`wait` + 契约 + 在插话里明确写「先别做 X，等我」。插件不提供「必定停」的机械开关（见 §7.5）。

### 7.5 `forceStop` 已整套移除（2026-12-16，v0.5.0）

0.4.x 曾提供实验性开关 `forceStop`（`off` / `always` / `triage`）及关键词表 `cancelPatterns` / `amendPatterns`：在 `agent/pre-step` 把已 claim 的消息 `append` 回 `next-turn` 并返回 `reject`，让回合在模型读到插话之前结束。它的代价是宿主播「任务结束」提示音、被拒回合没有 assistant 收尾语，并且会把补充、修正、追问都当作「另一件事」硬停 —— 模型根本没机会按插话性质分别处理。

2026-12-16 用户决定不保留这个可选能力，v0.5.0 删除整套实现与三个配置项；旧配置里即使出现这些键，`normalizeConfig` 也直接忽略。插件不搬动、删除或重投用户插话，不 `reject`、不直接结束回合、不做关键词分类，分流全由模型在读到同回合锚后按契约处理。`returnPolicy: auto` 下守卫仍通过公共 `agent.steer()` 追加一条自己的 `plugin:task-anchor` notice；这是独立于硬停的软提醒，不是对用户消息的改写。历史机制与 2026-11-15 的 live 证据保留在 `CHANGELOG.zh-CN.md` 的 0.4.0 段和 `docs/STATUS.zh-CN.md` 的历史证据里。

### 7.6 同回合插话锚：到达即写、同一步可见、软分流（2026-12-16 修订）

目标不是「让插件判断」，而是**让模型在认领插话的那一步就看到：打断它的是哪句话、到达时在做什么、自己现在该怎么分流**。旧实现有三个断点，全部在真实日志里出现过（§9）：

- 旧 `remember()` 只在 `agent/pre-step` 写快照，而 prompt 在那之前组装 ⇒ 锚永远晚一步，模型已经带着旧指令开始下一步工具批；
- `openTodos()` 为空就 `return null` ⇒ 不写 todo 的长会话样本里插件完全静默；
- 锚按 `items ∩ openTodos()` 存亡 ⇒ 模型在插话后下一步把 todo 重排成新清单，锚立即被 `forget`。

现在的机制：

- **同一步可见**：`session/event` 收到 user 的 next-step splice 时用 `liveSnapshots` 记快照，紧接着的 `systemPrompt.assemble` 就渲染；不需要改 DSH core，也不污染转录。
- **无 todo 也有锚**：`items` 可以为空，`progress` 从日志取（见 §7）。`anchorTextFor()` 在 `items` 与 `progress` 皆空时才返回空串；到达快照的 `seq` 就是 splice 事件号，`session_event_read` 可以回到插话前的工作现场。
- **基线冻结、历史追加**：同 turn 的第二次及以后插话把 `{seq, text}` 追加到 `interjections` 历史，并把兼容字段 `interjection` / `seq` / `at` 指向最新一条，保留首次的 `progress` 与 `items`；单条仍渲染 `Message that interrupted it: "…" (session event #seq)`，多条渲染 `Messages that interrupted it, oldest first:` 的逐条列表（每条带自己的事件号）。契约与同回合锚增补多插话仲裁：后到的明确指令覆盖有冲突的较早指令；修正/约束更新受影响的项；独立请求按到达或依赖处理、不得静默丢掉旧的欠项；只有明确取消/停止才跳过对应项，取消时连带丢弃依赖它的过期工作；有效请求处理完就恢复原任务。判断插话性质仍是模型的事，程序只做原文呈现，不做结构化分类。
- **同回合两种标题，跨回合只认开放项**：`activeTurnOf(events)` 返回真正还开着的 turn（遇到 `turn/end` 即 0，不再像 `currentTurnOf` 那样在回合结束后继续返回旧 turn）。相等 ⇒ `## Interjection during this turn`，`items` 可以为空、只要有 `progress`；不等 ⇒ `## Suspended work`，必须仍有开放挂起项（`items` 非空），否则立即 `forget`。
- **补充/修正要有一句可见确认，且只在同回合锚在场时使用**：契约与同回合锚都明确写：若插话是补充信息或修正，先用一句短可见回复确认（例如「已收到补充信息：…」），再就地更新受影响的项并继续；取消才重写清单去掉项；只有真正替换当前工作的独立新任务才在本回合停下、一句话说明挂起点、先回答新问题。这样「按性质分别处理」仍是模型语义判断，不需要把它压成程序可读的分类信号。契约开头另加 Scope：**只有同一步还带着同回合插话块（列出被打断的工作与插话原文的那个块）时，才可套用插话确认格式；开启新回合的普通用户消息按正常语气直接回答，不得以「已收到补充信息：…」开头**——这是对 2026-12-16 live 中模型把上一回合插话的确认格式误用到新回合正常回复的修复。Scope 不写出同回合插话块的字面标题，避免在无锚的新回合把该标题误当成已出现的锚（也是既有测试与探针的判据）。
- **默认继续，只有明确需要打断或继续会出问题才停**：契约与同回合锚新增两类读法——① 插话与正在执行的指令重复或近乎复述：不重开任务、不结束回合，先简短告诉用户「你这条指令重复了，我继续处理当前任务。」，然后继续原任务；② 顺带提问或与当前工作无关的闲聊：先回答它，再在同一回合回到被搁置的工作，**不能仅因为问题与当前任务无关就结束回合**。另一件新任务或换了话题也默认先处理它、再在同一回合继续原任务；**只有两种情况下才主动停下当前工作：插话明确要求打断（停止、等待、取消或改目标），或者继续原工作会与新消息冲突／造成坏结果（做错对象、不安全或白费的改动、指令矛盾）**。只有这两种情况才在本回合停下、一句话说明挂起或放弃什么以及为什么、把项留到下一轮并先答新问题。原来同回合锚只有「补充/修正、取消、另一件事」三种读法，把顺带提问、与当前工作无关的闲聊都归成 separate work → stop this turn now，导致答完临时问题就停回合；现在重写为上述默认继续原则，并让契约和锚的分类一致。

仍然不改写 inbox 中的用户消息、不 reject、不重投；`forceStop` 及其关键词配置已整套移除（§7.5）。`returnPolicy: auto` 下唯一由插件主动追加到会话的内容是经 `agent.steer()` 发送的自身 notice，`wait` 或 `guard: false` 时不追加。风险是软约束的固有代价：模型读到了提示仍可以无视——用户已明确否决把它改成结构化性质信号或 `tools/pre-execute` 强制门槛，后续若需要再单独立项讨论。

实现位置：`lib/policy.js` 的 `activeTurnOf` / `inflightText` / `completedTodoContents` / `buildAnchorText` / `buildContractText`，`lib/index.js` 的 `liveSnapshots`、到达监听、`buildSnapshot()`、`remember()`、`anchorTextFor()` 与 `turn-stopping` 的回合结算。

### 7.7 首次运行提示已整套移除（2026-12-16，v0.5.1）

0.4.1 引入过一次性 `## First run` 提示：插件没有客户端界面（`inject = ['systemPrompt']`），于是首次对着某个 `storeDir` 启动时写 `<storeDir>/first-run.json`，并让模型用一段话向用户介绍会改变行为的开关，其中还包括当时的实验性 `forceStop`。

0.5.0 移除硬停后，这项提示只剩 `returnPolicy` / `onInterject` / `storeTtlDays` 的默认值播报：它们已在 README 配置表写清，且每个用户的实际值可由 profile 配置直接查看；提示却会在每个全新 store 的首次启动把一次性说明塞进 prompt、要求模型额外说一段，长期没有与它相称的收益。版本号读取本身只是为这段提示服务，不是宿主机制。

用户决定在 0.5.1 整套移除：删除 `buildFirstRunText()`、`first-run.json` 常量与读写函数、`apply()` 中的首次检测，以及只为提示存在的 `package.json` manifest import 与 `version` 导出。全新 store 的第一次启动也只渲染正常契约，不向模型索要播报，不写标记或空目录；`saveSnapshot()` 第一次真正保存快照时才 `mkdirSync(..., { recursive: true })`。旧版本遗留的 `first-run.json` 不再被读取或清扫，留着无害。版本号仍只以 `package.json` 为唯一来源，供 npm 与 CHANGELOG 使用，运行时代码不再硬编码也不需要读取它。

### 7.8 与 todo 的分层耦合（2026-12-16）

去掉首次运行提示后，插件和 todo 的关系也需要说准确：**它不与 todo 工具或 todo 功能强绑定，但也没有完全脱离 todo。**

- **同回合到达锚不依赖 todo**：快照始终保存 `progress` 与 `interjections`，`items` 可以为空。模型一条 todo 都没写时，被插话的当步仍能渲染 `## Interjection during this turn`，这是 0.5.0 的核心修复，不需要调用 todo 工具，也不要求 host 暴露额外接口。
- **跨回合挂起与收尾守卫仍依赖开放 todo**：`progress`-only 快照只覆盖当回合，`turn-stopping` 时即清除；只有含仍开放 `items` 的快照才在下一回合渲染 `## Suspended work`。`Open items:` 与 `turn-stopping` 的默认 `steer` 提醒同样从 session log 最近的 `todo/write` 事件派生；没有近期开放 todo，就不会有这两者。
- **读取的是宿主日志事件，不是 todo 面板，也不拦截 todo 工具**：代码只读 `session.snapshotEvents()` 里的 `todo/write`（以及会话事件里的可见进度文本），不注册 todo 工具、不写清单、不改变状态。契约文字仍要求模型在收到改变计划的插话时如实维护清单，因为这份清单是跨回合“还欠什么”的唯一权威记录。

保留这个半耦合是有意的取舍：同回合锚必须对“不写 todo 的会话”也有效，否则会退回旧机制失效的第一条原因；跨回合若另建一份插件自己的任务账本，就要与用户可见 todo 面板及 `todo/write` 同步、裁决冲突和清理，增加第二套状态与漂移面。现状把“当步不丢锚”做成独立能力，把“跨回合仍欠着”交给宿主已有的 todo 日志。若未来要把跨回合挂起、`Open items` 与收尾守卫也彻底解耦，应单独立项设计可持续的工作状态来源与退役规则，不应把这当成已兑现的特性。

## 8. 一次真实的静默失败（0.2.2-rc.3）
守卫上线后在真实插话里没有 steer，日志里也没有 `steered a reminder`。根因不是事件名，而是插件读了 `agent.session.events`：

- `dsh-session/src/index.ts:555` 的 `Session` 只有 `private log`，没有 `events`；公开读法是 `snapshotEvents()`（`:759-768`）。
- 于是 `openTodos(undefined)` 在 `events.length` 抛错，被 turn-stopping 的 `catch` 吞成一行 debug 日志 ⇒ 守卫静默不催。
- 次生问题：真实 `assistant/message` 的 data 形状是 `{turn, step, message, usage, stream}`，消息体在 `data.message`，旧实现读 `event.data` ⇒ `content` 取不到 ⇒ `skipWhenAsking` 永远失效。

教训：**在 turn-stopping 里 catch 一切，会把「代码错了」和「条件不满足」变成同一种表现**。现在两处都留了可 grep 的 debug 文案（`guard skipped` / `anchor skipped` / `observation skipped`）。

## 9. 2026-12-16 回归：长会话样本下为什么插件静默

用户在加载本插件的情况下仍感到「插话后闷头干活」。当天会话日志的取证结论不是 DSH 事件 API 断了（0.3.0-rc.3 的 `agent/pre-step`、`agent/turn-stopping`、`agent/inbox/spliced` 与 `session/event` 都还在），而是旧机制的三条前提同时不成立：

1. **模型不再维护 todo**：`会话样本 A` 全程没有 `todo/write`，三条真实插话（#393 / #427 / #633）一个锚都没触发——`remember()` 返回 null。`会话样本 B` 同样零 `todo/write`，真实插话 #230 / #274 / #280 也无锚。
2. **todo 一改写锚就消失**：`会话样本 C`（rc.2 实跑）在 turn 8 step 7 收到插话 #1426；旧代码要等 step 9 pre-step 才写快照，而模型在 step 9 把 todo 从 5 条改成 2 条新项（#1442），step 10 组装时交集为空 ⇒ `forget()`。prompt 里从此没有锚，模型一路做到 150+ step 才吐第一段文字。
3. **锚晚一步**：即使在有 todo 的情况下，prompt 在 pre-step 之前组装，认领插话的那一步看不到锚；同回合提示只在之后步骤出现，而那时模型往往已经发出了下一批工具调用。

另外，0.3.0-rc.3 的真实流水里 splice 发生在上一 step 工具仍在执行时（例 `会话样本 C`：#1421 splice → #1423 step end → #1424 claim remove → #1425 step start → #1426 user/message）。因此 `session/event` 监听 `agent/inbox/spliced` 能在 prompt 组装之前拿到完整插话，而无需等到 pre-step。当前工作树的三项改动（到达快照、`progress` 兜底/回合边界结算、补充先确认）即针对上述 1–3；用真实日志重放验证：`会话样本 C` 的 #1421 之后紧接着的 step 8 即渲染 `## Interjection during this turn`（含 5 条原项与进度），`会话样本 B` 的 #230 / #274 与 `会话样本 A` 的 #386 / #421 / #623 在无 todo 时也各自在下一步渲染同回合锚。**这仍是 replay，不是 live 验证**；需要重启 DSH 加载 `lib/**` 后在真实长会话插话里确认模型是否按新契约先确认再继续。
