# STATUS — dsh-task-anchor

> English: [STATUS.md](STATUS.md)

更新：2026-12-17 00:08。这是交接快照，不是设计文档（设计见 [DESIGN.zh-CN.md](DESIGN.zh-CN.md)）。

## v0.5.1 已发布（2026-12-16）

- **发布前复核**：独立复核未发现阻断性的代码、生命周期、契约或隐私缺陷，指出的三处文档不一致均已修正。最终离线检查：`node --check` 逐份检查 `lib/index.js`、`lib/policy.js`、`lib/store.js` 全部通过；`node --test` → **tests 48 / pass 48 / fail 0**；`git diff --check` 退出码 0。`npm pack --dry-run --json` 确认只含 13 个预期文件（不含测试或文档）。公开文档检查未发现私聊原文、会话 UUID、本机路径或用户名，也无 `0.6.0` 旧引用残留。
- **本次发布的变化**：删除 `buildFirstRunText()`、`first-run.json` 常量与读写函数、`apply()` 中的首次运行检测，以及仅为首启提示存在的运行时 `package.json` manifest 导入与版本导出。全新 store 第一次启动只渲染正常契约，不写标记也不建空目录；store 目录由第一次保存快照时按需创建。旧版遗留的 `first-run.json` 被忽略。运行时既不读取也不硬编码版本号。策略规则、配置键与依赖均未变化。
- **发布结果**：`release: v0.5.1` 提交 `4625d72`（完整 `4625d72662fccf8e5c84ff2fd960aefd7a047f82`）已推送到 `master`；tag `v0.5.1` 已推送并指向同一提交。GitHub Actions 自测 [49840266600](https://github.com/7starsseeker/dsh-task-anchor/actions/runs/49840266600)（`test (22.15)` 与 `test (24)`）成功；发布工作流 [49840286396](https://github.com/7starsseeker/dsh-task-anchor/actions/runs/49840286396) 成功，48/48 测试通过，以 npm trusted publishing 发布并带 provenance（[透明日志](https://search.sigstore.dev/?logIndex=4438326593)）。npm 注册表确认 `dsh-task-anchor@0.5.1` 已可见且 `dist-tags.latest = 0.5.1`；tarball 为 `https://registry.npmjs.org/dsh-task-anchor/-/dsh-task-anchor-0.5.1.tgz`，完整性 `sha512-/fXG0rBT5UHt/TMgbDnijCHTAzrJMYjhvoVfiVX2a2TbYGfppQUTLNkS/v9PRR5noG0Fvz8GV5Rx5NJqdabUHQ==`，shasum `efc97ccdca8e73f06c08acb4a7db4ba8f59dd2c3`（两者均与发布前 dry-run 一致）。[npm provenance 证明](https://registry.npmjs.org/-/npm/v1/attestations/dsh-task-anchor@0.5.1) 已存在，predicate 为 `https://slsa.dev/provenance/v1`。[GitHub Release](https://github.com/7starsseeker/dsh-task-anchor/releases/tag/v0.5.1) 创建于 2026-12-16T16:07:24Z（非草稿、非预发布），说明包含 0.5.1 净变更与最终 `node --test` 的原始输出。
- **已发布 tarball 冒烟**：在全新临时目录中从注册表安装 `dsh-task-anchor@0.5.1` 成功，无运行时依赖。公开导出恰为 `apply`、`inject`、`name`（无 `version`）；`apply()` 在 fake Cordis 上下文上注册了 1 个契约段与 `session/event`、`agent/pre-step`、`agent/turn-stopping` 钩子。在全新 `DSH_HOME` 下，段文本与源码 `buildContractText()` 完全相等（6,254 字符），不含首次运行字样，store 目录未创建。安装包顶层为预期的 11 项（不含测试或文档）；临时目录已删除。
- **未做 live 验证**：未为 v0.5.1 另起隔离的 scratch DSH 重启。当前运行中的 DSH 进程在重启前仍加载改动前的 v0.5.0 代码。运行时行为由离线 fake-host 测试与 Node 22.15 / 24 CI 覆盖，尚未做改动后的 live 插话验证。
- **操作决定**：用户已授权本次发布。本回执另随一次文档提交落盘；`v0.5.1` tag 与 npm 制品仍是发布提交 `4625d72`。

## v0.5.0 已发布（2026-12-16）

- **发布前检查**：`node --check` 三份源码全部通过，`node --test` 51/51 通过，`npm pack --dry-run --json` 确认发布包只含 13 个预期文件（不含 `docs/`、`tests/`）。公开文档已做两轮隐私审查：不保留私聊原文、会话 UUID、本机路径或用户名；保留的只有事件号、时序、状态形状与结论；内部会话代号已匿名化。[假设] Git 历史中的旧版文档不在本次改写范围内，发布新提交不会抹去历史对象。
- **发布结果**：`release: v0.5.0` 提交 `94a763d` 已推送到 `master`，`v0.5.0` tag 指向同一提交并已推送。GitHub Actions 自测 [49835533136](https://github.com/7starsseeker/dsh-task-anchor/actions/runs/49835533136)（Node 22.15 / 24）成功；发布工作流 [49835545603](https://github.com/7starsseeker/dsh-task-anchor/actions/runs/49835545603)（`node --test` + npm trusted publishing，带 provenance）成功。npm 注册表确认 `dsh-task-anchor@0.5.0` 已可见且 `dist-tags.latest = 0.5.0`，tarball 为 `https://registry.npmjs.org/dsh-task-anchor/-/dsh-task-anchor-0.5.0.tgz`，完整性 `sha512-24FfH3fgMDBvZ8gNJXrYN923EiYqyp9onVRDZYshT7fk9MZ9vwxREFT+hMEaDG7ulcObcaPtjAo7TwF347QVXA==`（与发布前 dry-run 一致）。[GitHub Release](https://github.com/7starsseeker/dsh-task-anchor/releases/tag/v0.5.0) 已创建（2026-12-16T15:42:15Z，非草稿、非预发布），说明包含 0.5.0 净变更与本次 `node --test` 原始输出。另在临时目录执行 `npm install ... dsh-task-anchor@0.5.0` 成功：安装版本 0.5.0，无运行时依赖，导入 `lib/policy.js` 得到 20 个导出、`lib/index.js` 的 `name` 为 `task-anchor`、`apply` 为函数；临时目录已删除。未另起隔离的 scratch DSH profile 重跑完整 live。
- **操作决定**：用户已授权发布 v0.5.0；测试、断言、README、CI 配置不在本次发版改动范围内。发布后的本节回执另随一次文档提交落盘，`v0.5.0` tag 与 npm 制品仍是 `94a763d` 对应的发布提交。

## v0.5.0 live 验证交接（2026-12-16 23:28，历史记录）

- **当时版本**：`package.json` = `0.5.0`（已 +0.1）；v0.5.0 净改动已随 tag `v0.5.0` 发布，回执见上一节。
- **已完成**：
  1. 按用户决定**整套移除 `forceStop`**（含 `cancelPatterns` / `amendPatterns` 及实现、配置模板、文档）；旧配置键被静默忽略，插件纯 prompt 文本提示，不碰 inbox、不 reject、不重投消息。
  2. 主机制保留：`session/event` 的 `agent/inbox/spliced` 到达即落 v4 快照（`items` 可为空 + `progress` + 有序 `interjections`）；首次插话冻结工作现场，同回合锚先于模型可见回答出现；补充/修正先回一句可见确认再继续；多条插话按 `oldest-first` 列出。
  3. 测试套件已同步到当前适配：`node --test` → **tests 51 / pass 51 / fail 0**（删除旧硬停用例，新增覆盖同回合 splice 锚、无 todo 快照回合结算、多插话有序历史、旧 `forceStop` 配置无效）；`node --check lib/index.js` / `lib/policy.js` / `lib/store.js` 全部 exit 0；`git diff --check` 无输出。
  4. 文档已同步：README / README.zh-CN / DESIGN / STATUS / 两份 CHANGELOG / AGENTS / RELEASING.zh-CN。
- **最新状态（v0.5.0 live 插话复验已完成）**：用户 23:24 重启 DSH 后，新会话（工作区本仓）在 23:26–23:27 由用户真实插话四次，验证了纯提示主路径（以下保留结构、事件号与时序，私人消息与模型原文均已脱敏）：
  - **首回合普通开场**：23:25:55 `turn 1 step 1` 的 system message `#7` 含本插件契约与 Scope 段、`interj=false`、`susp=false`（无同回合锚/挂起锚）→ 插件已加载的是带 Scope 的新版。
  - **第一次插话（提问式旁支）**：`#58`（23:26:14）`agent/inbox/spliced target=next-step` 插入第一条提问类旁支插话（正文已脱敏）；当次直接读盘：`suspended-<session>.json`（446 B，mtime 23:26:14）为 **version 4**、`turn: 1, seq: 58, items: [], progress: "<开场进度正文，已脱敏>", interjections: [{seq: 58, text: "<第一条插话原文，已脱敏>"}], stoppedAt: ""`。下一步 `#71`（23:26:18，turn 1 step 6）system prompt 即含 `## Interjection during this turn`（`interj=true`），`Work in flight when the message arrived` 引用的正是冻结的 `progress`；模型 `#75`（23:26:22）先可见回应插话并继续核对。
  - **同回合第二条（显式等待）**：`#93`（23:26:31）splice 插入第二条等待类插话（正文已脱敏）；`#99`（23:26:32，turn 1 step 8）system prompt 的锚列出 `Messages that interrupted it, oldest first:` → `- "<第一条插话原文>" (session event #58)`、`- "<第二条插话原文>" (session event #93)`，而 `Work in flight when the message arrived` **仍是开场基线**（首次冻结未被覆盖）。模型随即停下工具调用，`#103`（23:26:35）可见正文说明先停下等用户招呼（原文已脱敏）并只报告已核对内容。`#105`（23:26:36）`turn/end reason={"kind":"completed"}`，**无 `blocked`**；回合结束后读盘 `DSH_HOME/task-anchor` 只剩 `first-run.json`，无 todo 快照在回合边界被清除。两条插话的 rpcId 各只出现 1 次 `agent/inbox/spliced`、1 次 `user/message`（无重投）；本次只根据真实 DSH 会话日志核对，未测提示音。
  - **下一回合普通消息不套确认格式**：23:26:45 用户发出新回合普通消息（正文已脱敏）→ `turn 2 step 1` 的 `#110` system prompt `interj=false`；模型直接面向新回合给出可见回复（正文已脱敏），没有套用插话确认格式。
  - **同回合第三条（澄清/补充）**：turn 2 step 1 已有可见正文后，`#124`（23:26:53）splice 插入一条澄清/补充类插话（正文已脱敏）；随后读盘（482 B，mtime 23:26:53）为 **version 4**、`turn: 2, seq: 124, items: [], progress: "<新回合开场进度正文，已脱敏>", interjections: [{seq: 124, text: "<第三条插话原文，已脱敏>"}]`——`progress` 冻结在插话前那条可见正文。下一步 `#142`（turn 2 step 3）system prompt `interj=true`，锚里的 `Work in flight` 即该 `progress`、`Message that interrupted it` 为 #124。模型在调用工具前先输出一句可见确认（开头为确认措辞，而非示例的「已收到补充信息」，正文已脱敏），表示已明白前两条是用户在测试插件，并会先核对磁盘状态再继续落盘记录 → 满足「补充/修正先可见确认再继续」。
  - **同回合第四条的落盘双条目（旁支提问）**：`#173`（23:27:38）splice 插入第四条旁支提问类插话（正文已脱敏）；当时直接读盘 `suspended-<session>.json`（539 B，mtime 23:27:38，version 4）为 `turn: 2, seq: 173, items: []`、`interjections: [{seq: 124, text: "<第三条插话原文，已脱敏>"}, {seq: 173, text: "<第四条插话原文，已脱敏>"}]`——**两条按到达顺序追加写进同一份磁盘文件**；`progress` 仍是 `"<新回合开场进度正文，已脱敏>"`，未被 #124 或 #173 覆盖。随后 `#178`（turn 2 step 7）system prompt `interj=true`，`Messages that interrupted it, oldest first:` 列出 `#124`、`#173`，`Work in flight` 仍是该首次冻结基线。模型先可见回应旁支提问，再在同一回合继续回读/更新记录、不结束挂起任务。
  - **观察边界**：同回合多条插话的磁盘快照双条目、有序追加、首次基线不变已在 turn 2 直接读到文件实证（turn 1 的等待类插话时刻文件因回合结束被清除，由 `#99` 锚直接观察）。跨回合带开放 todo 的 `## Suspended work`、`returnPolicy: wait` 在 v0.5.0 下本次未重新 live 构造（由单测/离线探针覆盖）。
- **复验时的离线核对**：`node --test` → tests 51 / pass 51 / fail 0；`node --check lib/index.js|lib/policy.js|lib/store.js` 全部 exit 0。临时取证脚本位于本机未入库的临时目录（路径与文件名不公开）。本轮未改代码与测试。
- **新会话下一步**：
  1. v0.5.0 已提交、打 tag 并发布，回执见顶部「v0.5.0 已发布」。
  2. 剩余可选/未 live 项见下方「未验证」（阈值调参、契约体积、可选 UI 标注、上游化；带开放 todo 的跨回合 `## Suspended work` 待构造）。

## v0.5.0 的一句话状态（历史记录，已被顶部 v0.5.1 工作区改动取代）

**以下为 v0.5.0 当时的历史快照；“51 条”与“完全纯提示”等旧措辞不再代表当前状态，以顶部 v0.5.1 记录为准。** 当时工作树已按 2026-12-16 的回归修订（`package.json` 已升为 v0.5.0，已随 v0.5.0 提交并发布；两份 CHANGELOG 已补 0.5.0 净变化）：**`forceStop` 及其关键词配置 `cancelPatterns` / `amendPatterns` 已按用户决定整套移除**，旧配置键被忽略；插件现在完全纯提示，不碰 inbox、不 reject、不重投消息。测试套件已同步到当前适配（删除旧硬停用例，新增同回合 splice 锚、无 todo 快照回合结算、多插话有序历史、旧 `forceStop` 配置无效覆盖）：**51 条单测全部通过（`node --test` → tests 51 / pass 51 / fail 0）**。一次匿名长会话样本里旧机制失效的三条原因（模型不写 todo、todo 一改写就删锚、锚在 pre-step 才写所以晚一步）已在 DESIGN §9 取证。新机制：监听 `session/event` 的 `agent/inbox/spliced` 在插话入队时立即建快照，认领插话的那一步 prompt 即可见 `## Interjection during this turn`；快照为 version 4，除 `items`（可为空）外存 `progress`（当前回合最后可见 assistant 文本或开场用户文本）与有序 `interjections` 历史，无 todo 也能锚；同回合改写 todo 不再立即删锚，改为回合边界结算；契约与同回合锚要求「补充/修正先用一句可见回复确认（如「已收到补充信息：…」）再继续」，且该格式只适用于同一步带同回合插话块的场合。按用户决定不做性质结构化分类，也不上 `tools/pre-execute` 强制门槛——分流仍是模型语义判断；`forceStop` 已整套移除。历史 live 证据：2026-12-16 重启后的 live 会话验证了同回合锚在无 todo 时到达即渲染、同回合多条插话按 `oldest-first` 有序列出且 `progress` 保持首次基线；测试套件按当前行为同步后 51/51 通过。**离线探针 `PROBE OK`；22:43 重启的 live 验证了同回合锚与契约送达，并暴露两条后续问题：**①同回合后一次插话曾覆盖 `progress`（把上一条回答当成被中断的工作）→ 改为首次到达冻结基线、后续只更新消息指针；②只有 `progress` 没有 todo 的快照曾多留一个回合、下回合误报 `## Suspended work` → 改为 turn-stopping 立即 `forget`，跨回合只认仍有开放项的 todo 快照**。两处均已在源码修复；22:53:37 再次重启后 live 复验：turn 8 连续两次真实插话均被下一步的 prompt 以同回合锚认领，最新消息指针刷新、`progress` 保持开场基线，旧遗留无 todo 快照不再跨回合出现；「模型已输出可见正文后再次插话仍冻结首次 progress」这一点 live 当次尚未构造到（第二次插话时还没有可见正文），由离线探针覆盖。③2026-12-16 23:00 前 live 又暴露一条：新回合里回答普通用户消息（原文已脱敏）时，模型仍套用了上一回合插话的「已收到补充信息：…」格式。根因是契约每请求都在、却未限定作用范围，不是锚误注入（该回合 prompt 无同回合插话块）。已在 `buildContractText` 开头加 Scope 段：只有同一步同时带有同回合插话块时才用插话确认格式，开启新回合的普通消息按正常语气直接回答，不得以该格式开头；为不破坏「无锚步骤不含该块标题」的既有断言，Scope 不写出该块的字面标题。docs/DESIGN.zh-CN.md 同步。④2026-12-16 23:01 重启后 live 确认：23:02:12 本会话 turn 12 step 1 的 system prompt（#1339，len 4517）已带 Scope 段且无同回合锚；随后 23:02:17 用户以与开场指令相同的文本再次插话（不同 rpcId，#1346），插件在无 todo 情况下落盘 v3 快照（turn 12 seq 1346 items=[] progress 取开场指令），step 2 的 prompt（#1355）即渲染同回合锚并列出该插话；23:02:37 再插入一条与开场指令内容近似的真实插话（#1378，原文已脱敏）后锚指针继续刷新，回合未被硬打断。本轮首次可见回复前已连续有真实插话，因此「新回合普通回复不带确认格式」与「插话后先口头确认」的 live 行为尚未在这一轮单独验证。⑤23:04 live：用户先提出补充规则（原文已脱敏）：插话与之前指令基本相同时，先反馈类似『你指令重复了』再继续；紧接着又插入一条无关旁支提问（原文已脱敏），模型按当时同回合锚的「separate work — stop this turn now」在答完问题后结束了回合，没有继续原任务，用户随后指出旁支提问之后没有继续原任务（原文已脱敏）。根因是同回合锚只有三种读法，把顺带提问与真正替换任务的独立新工作混为一类，且契约缺「重复指令」一类。已改 `lib/policy.js` 的 `buildContractText` 与 `buildAnchorText` 同回合锚（纯提示文本，仍不做程序化语义分类）：新增「重复/近乎复述当前指令 → 简短反馈『你这条指令重复了，我继续处理当前任务。』后继续，不重开不结束回合」与「顺带提问/无关闲聊 → 先回答，再在同一回合回到原任务，不能仅因无关而结束回合」；把 stop-this-turn 收窄为「真正替换当前工作去向的独立新任务」；契约的分类同步补齐。⑥23:06 用户进一步明确原则：**默认继续；只有插话明确要求打断（停止、等待、取消、改目标），或继续原工作会与新消息冲突／造成坏结果（错对象、不安全或白费的改动、指令矛盾）时才主动停下当前工作**；仅仅是另一件新任务或换了话题，也先处理问到的内容、再在同一回合继续原任务。已按此再改 `buildContractText` 与 `buildAnchorText` 同回合锚：删除「新任务=停下」的分支，把「停下来」限定在上述两种情形，并说明只有停下来时才说一句挂起什么与为什么。⑦同回合再接续收到多条插话时，单句 `interjection` 会被后一条覆盖，导致最早那条从锚里消失、多条指令的先后与仲裁没有原文可依。已将快照升到 v4：`interjections: [{seq, text}]` 按到达顺序追加不改写冻结的 `progress`/`items`；契约与同回合锚补多插话仲裁（后到明确指令覆盖冲突旧指令，修正/约束更新受影响项，独立请求不丢旧欠项，取消连同过期依赖一起丢弃，处理完恢复原任务）；单条锚保留旧文案，多条渲染 `Messages that interrupted it, oldest first:` 逐条带事件号；pre-step 兜底对已由 splice 记录的 claimed batch 去重；磁盘 v3 旧快照兼容读成 v4 单条不落盘迁移。仍保持纯文本提示、默认继续、不做程序化语义分类。离线验证：`node --test` 52 pass、语法检查 exit 0、多插话探针 `MULTI PROBE OK`。23:15 重启后 live 已验证：本会话 prompt 含 v4 契约的多插话仲裁段；同一回合连续三条真实插话（事件 #1854、#1869、#1883，原文均已脱敏）在同回合锚里按 `Messages that interrupted it, oldest first:` 顺序全部列出并各带事件号，store 落盘 v4 `interjections` 数组完整保留三条且 `progress` 仍为首次到达时冻结的进度正文（原文已脱敏），未被覆盖；模型先回答顺带提问、再在本回合继续版本与 changelog 工作，未结束回合。**

## 要解决的问题（出处）

执行指令途中用户插话，agent 往往立刻转去做插话内容并输出，原任务做一半丢掉，或注意力被带偏。上游调研笔记没有随仓发布（做这个插件时在 DSH 的 notes 目录里留过一份，含会话实证；公开版不复述其中的会话细节）。

根因是三件事叠加，其中两件在 DSH core、本插件只能绕：

1. `packages/core/session/src/surface.ts:83-114` 把 `user/message` 逐字投影 —— 插话与开场 prompt 在模型眼里同形同权，没有「这是中途插入」的标记。
2. `packages/core/system-prompt/src/index.ts` 里 grep `steer|interrupt|mid-turn` 零命中 —— 模型从未被告知执行中收到新消息该怎么处理。
3. 没有跨步骤的任务锚：`todo` 投影在 `turn/start` 清空；compaction 的 `## Next Step` 又明确要求「对齐最近一次请求」，而插话恰好就是最近一次请求。

第 3 条由本插件补：插话时把「被挂起的计划」落盘一次，之后每次组装 prompt 都把它渲染回来。

## 本插件的机制

| 机制 | 挂点 | 作用 | 是否落盘 |
| --- | --- | --- | --- |
| 契约段 | `ctx.systemPrompt.section(...)`，order 540，每请求重新渲染 | 告诉模型：插话是新输入、不自动等于替换当前任务；五类关系 + 三类记账（取消/补充/挂起）+ 取消之后不再复述 + 用户回答你问过的问题（「可以」「go ahead」、选择、批准）是决定、要建 todo 并在回复里写清「跑了什么、回了什么」+ 双任务时何时拆 subagent、按什么顺序做 + 证据何时该落盘（重取昂贵的中间结论写成文件，todo 指向它）。没有挂起项时，末尾追加一行 `Open items: …`（todo 面板只在当轮可见，日志不是） | 否（system prompt，不污染转录） |
| 挂起锚 | 同一 section，`## Interjection during this turn` / `## Suspended work` | 插话入队（`agent/inbox/spliced`，next-step，user）时立即写 `suspended-<session>.json`（v4）：当时未完成 todo `items`（可为空）+ `progress`（当前回合最后 assistant 文本，否则开场用户文本，截 240 字）+ 插话原始队列 `interjections: [{seq, text}]`（`interjection` 保留为最新原文兼容字段）+ 最新事件号；pre-step 仅兜底（claimed batch 已被 splice 记录则跳过，否则追加）。**首次插话冻结 `progress`/`items` 基线；同回合后续插话按到达顺序追加历史并更新 `seq`/`at`/`stoppedAt`**；磁盘 v3 快照在 load 时兼容读成单条 v4（不落盘迁移），v2 及更早忽略。同回合渲染保留到达项（只剔除显式 completed）并附冻结的工作现场；跨回合取「挂起项 ∩ 当前未完成项」。单条仍渲染 `Message that interrupted it: "…" (session event #seq)`，多条渲染 `Messages that interrupted it, oldest first:` 逐条列表。显式全完成立即清；有 todo 但回合结束时已无开放挂起项则清；无 todo 快照在被插话回合的 turn-stopping 立即清，不跨回合 | 是（每会话一份小 JSON） |
| 守卫 | `agent/turn-stopping` | 回合本该结束、但本回合收过插话（或下轮已有排队）且还有未完成 todo 时，`agent.steer()` 一条 `[task-anchor]` notice 把剩余计划递回去，代价是一次额外请求；`returnPolicy: wait` 时只记不催 | 是（一条持久 user 消息，kind `plugin:task-anchor`） |
| 同回合插话提示 | 同一 section，`## Interjection during this turn` | `activeTurnOf(events) === snapshot.turn` 时（真正还开着的 turn；遇 `turn/end` 为 0）渲染：到达时的项/工作现场 + 按到达顺序的插话原文队列（每条带事件号）+ 分流读法——补充或修正先回一句可见确认（例「已收到补充信息：…」）再就地更新继续；取消才重写清单；顺带提问/闲聊先答再回到原任务；默认继续，只有明确要求打断或继续原工作会冲突/造成坏结果时才在本回合停下并说明挂起点。多条插话按契约仲裁：后到明确指令覆盖冲突旧指令、修正约束更新受影响项、独立请求不得静默丢掉旧欠项、取消连带丢弃依赖它的过期工作、有效请求处理完恢复原任务。不打断、不重投消息 | 否（复用挂起快照） |

不做的事（有意）：不判定插话与任务的关系（模型判）、不延迟/不拒绝/不重投插话、不改 core 的逐字投影、不做 UI 标注、不替模型拆 subagent、不提供任何机械停回合开关。

## 已有证据（真实输出）

- 单测：`node --test` → `tests 51` / `pass 51` / `fail 0`（2026-12-16 移除 `forceStop` 后重跑；测试套件已同步：删除旧硬停用例，新增同回合 splice 锚、无 todo 快照回合结算、多插话有序历史、旧 `forceStop` 配置无效覆盖）。
- 语法：`node --check lib/index.js`、`lib/policy.js`、`lib/store.js` 全部 exit 0。
- **2026-12-16 修订的离线证据**：本机未入库的假 harness 探针（路径不公开）→ `PROBE OK`：无 todo 会话在 splice 后、pre-step 前即渲染同回合锚；落盘 v3 `items: []` + `progress`；同回合 todo 改写后锚保留；**同回合第二次插话只更新 `interjection`/`seq`，`progress` 仍为首次到达时的进度正文（原文已脱敏）；pre-step 复用到达基线；turn-stopping 立即清除无 todo 快照且下一回合不显示 `## Suspended work`；磁盘上旧进程遗留的无 todo 快照在后续回合首次渲染即被 forget；有开放 todo 项的挂起快照跨回合仍显示 `## Suspended work`，补齐并全部 completed 后结算清除；空闲 splice 不写快照**。离线重放探针（读取真实会话 v4 日志，脚本未入库）：`会话样本 C` #1421 后 step 8 起即带锚；`会话样本 B` #230 / #274 与 `会话样本 A` #386 / #421 / #623 这些无 todo 的真实插话也各自在下一步渲染同回合锚。均为离线重放，**不是 live**。
- **2026-12-16 多插话修订的离线证据**：`node --check lib/index.js` / `lib/policy.js` / `lib/store.js` 全部 exit 0；当时 `node --test` → `tests 52` / `pass 52` / `fail 0`（移除 `forceStop` 并同步测试后为 51/51）；本机未入库的多插话探针 → `MULTI PROBE OK`：契约含多插话仲裁节；同回合先后两条 splice 渲染为 `Messages that interrupted it, oldest first:` 两条带各自事件号、`interjection` 为最新、`items`/`progress` 冻结不变、落盘 v4；pre-step claimed batch 已记录时不重复追加，未走 splice 的兜底路径能追加；后续回合渲染 `## Suspended work` 且仍列有序历史；无 splice 主机连续 pre-step 追加两条；磁盘 v3 旧快照 load 兼容为 v4 单条并渲染。**live 证据（23:15 重启后）**：同一回合三条真实插话 #1854 / #1869 / #1883 同时出现在本步同回合锚的有序列表中，落盘 `suspended-<session>.json` 为 v4，`interjections` 三条齐全、`interjection` 为最新 #1883、`seq: 1883`、`progress: "<首次进度正文，已脱敏>"` 保持首次基线；模型回答了顺带提问并继续原任务。
- profile 集成校验（headless 脚本）：`resolved: <本仓路径>` / `name matches: true` / `patch exists: true` / `entry: {"id":"task-anchor","name":"dsh-task-anchor"}` / `exported name matches id: true` / `bundle listed in profile: true`。
- 符号链接：`node_modules/dsh-task-anchor` → 本仓目录（SymbolicLink）。
- **live**：DSH 重启后，会话 system prompt 中出现本插件注入的 `## Mid-turn user messages` 段 ⇒ 插件已加载、契约生效（GUI 端口每次重启不同，不记录）。
- **live（2026-12-16 22:43 重启后的匿名长会话样本，v3 新机制）**：
  - 第一次真实插话（旁支提问，正文已脱敏）：#869 `agent/inbox/spliced`（next-step）→ #875 step 6 开始 → #876 step 6 的 system prompt 即含 `## Interjection during this turn`（interj=true），比旧机制提前一步；#880 模型先输出可见确认（原文已脱敏），随后回答旁支问题并回归任务，距插话约 10.5s（旧机制对照样本 14m24s）。到达时 store 落盘 v3：`seq: 869, items: [], progress: "<首次进度正文，已脱敏>"`（无 todo 也写）。
  - 同回合第二次真实插话（询问插件测试目标，正文已脱敏）：#904 到达，日志再次出现到达快照；问题一：`progress` 被覆盖成上一条旁支回答的正文（原文已脱敏），`seq` 变 904。问题二：下一回合的 prompt 出现 `## Suspended work`，`Work in flight` 是旁支回答、`Where it stopped` 是上一轮总结，其实无未完成 todo。修复：首次到达冻结基线、同回合后续只更新指针；turn-stopping 清无 todo 快照（见上）。
- **live（2026-12-16 22:53:37 重启加载修复版后的会话，turn 8）**：
  - 进程创建时间 22:53:37；turn 8 step 1 的 system prompt #1135 已无 `## Suspended work`；22:55:10 查看 store 时只剩 `first-run.json`——上一进程遗留的 turn 5 无 todo 快照（`progress` 为此前一条简短答复的正文，原文已脱敏）已被新代码清理，不再多留一个回合。
  - #1150 22:55:12.228 `agent/inbox/spliced`（next-step）插入第一条澄清/追问类插话（正文已脱敏），当时 step 2 正在运行；claim #1158 22:55:15.192 → step 3 #1159 22:55:15.330 → system prompt #1160 已带 `## Interjection during this turn`，`Work in flight when the message arrived` 与 `Message that interrupted it` 分别引用冻结的进度正文和第一条插话（原文均已脱敏）。
  - 模型在 step 3 仍先调了一次工具（#1165 无可见正文）。#1163 22:55:16.270 第二次插话（追问插话效果，正文已脱敏）到达 → claim #1169 22:55:20.679 → step 4 #1170 → system prompt #1171 的锚 `Message that interrupted it` 已刷新为第二条插话，`Work in flight` 仍是冻结的首次进度正文；同时 store 快照为 v3：`turn: 8, seq: 1163, interjection: "<第二条插话原文，已脱敏>", items: [], progress: "<首次进度正文，已脱敏>"`。
  - #1175 22:55:28.367 模型首个可见正文为合并后的可见确认（原文已脱敏；确认会核对之前的问题在重启后是否仍存在，并结合实时插话日志说明效果），距第一次插话约 16.1s、距第二次插话约 12.1s，随后 step 5 才继续工具调用。说明：第一次插话后的那一步没有立即输出确认文字，第二条插话刷新后有合并确认；「先确认」仍是契约软约束，不是硬门槛。
- **live（2026-11-15 18:29–18:30，v0.2.0 修复后的第一次正向结果）**：一条旁支提问类真实插话（正文已脱敏）到达后，`<storeDir>/suspended-<session>.json` 落盘（662 B，version 2，items = 当时 5 条调查 todo），同一回合 prompt 出现 `## Suspended work`；回合收尾时收到 `[task-anchor]` notice 并继续运行（`agent.steer` 路径）。
- **真实日志集成**（脚本驱动 `apply()`，喂一次真实长会话的 1413 条事件 + 真实插话事件）：`## Suspended work` 正确列出 5 条真实 todo、插话原文；把清单改写成不含这些项后，段落消失且 `suspended-*.json` 被删。这不是 live 会话（插件尚未重启加载新代码），但走的是真实事件形状。
- **live 反证（2026-11-15 17:48 会话）**：真实插话后 turn 2 正常结束，session log 里没有任何 `source.kind === "plugin:task-anchor"` 事件、也没有第 4 个 step ⇒ 守卫没触发。解压日志定位到 `Session` 没有 `events` 成员，`openTodos(undefined)` 抛错被 catch 吞掉。修复见 `lib/index.js` 的 `snapshotEvents()` 与 `lib/policy.js` 的 `data.message`。
- **live（2026-11-15 18:44–18:49，取消路径）**：一条取消旧任务并切换方向的真实插话（正文已脱敏）到达时 pre-step 写盘（items = 当时 pending 的旧任务项）；模型按契约重写清单去掉该项，下一轮 `turn-stopping` 交集为空 ⇒ `suspended-<session>.json` 被删、`## Suspended work` 消失。复查 store 目录只剩一个旧版遗留文件（`suspended-unknown.json`，157 B，旧代码还没拿到 session id 时写的），按精确路径手工删除后目录为 0 文件 ⇒ 删除是**按 session id 精确删**，不是清目录。

- **live 失败样本（历史；2026-11-15 20:23，当时 `forceStop: off` + `returnPolicy: wait`）**：一条与当前工作无关的旁支提问类真实插话（正文已脱敏）到达时，system prompt 正确渲染了 `## Interjection during this turn`（5 条待办 + 插话原文 + 三个读法），说明同回合提示这条主路径**送达正常**；模型答完那句无关提问后**自行继续执行**了下一步与插件无关的工具扫描（内容已脱敏）。契约 `### Waiting for the user` 要求的是「handle → report → stop」，模型把它误读成「提问 → 继续」。⇒ 同回合提示提供的是**信息**，不是机械保证；`forceStop: off` 时不构成任何硬约束，停不停完全落在模型判断上，本次判断错误。用户随后提出异议（正文已脱敏），同一回合 prompt 的 `## Suspended work` 正常回填了停止点（快照 turn 54 / seq 5644，文件 2249 B）。
- **live（历史；2026-11-15 20:12，当时的 `forceStop: always`）**：一条旁支提问类插话（正文已脱敏）到达后，session log 顺序为 `agent/inbox/spliced target=next-turn inserted=[该消息]`（seq 4961）→ `turn/end turn=51 reason={"kind":"blocked"}`（4962）→ `turn/start turn=52`（4965）→ `user/message` 同文本（4968）。⇒ 停回合、原样交付、不丢消息三件事都成立。
- **live 待查（历史；当时的 turn 51）→ 已结案，不是 bug**：那次 turn 51 结束前后 `<storeDir>` 里没有留下快照，所以下一回合 prompt 显示的是 `Open items:` 而不是 `## Suspended work`。查 session log 的 `todo/write` 序列：seq 2138（上一轮调查的 5 条，**全部 completed**）之后、直到 seq 4971 才有下一条写入，而插话落在 seq 4960、停回合在 4962；也就是说**插话那一刻 `openTodos` 为空**，`remember()` 按设计 `return null`（没有未完成项就不写空快照）；那 5 条与插件无关的旧待办是在 turn 52（4965 起）才写进去的。⇒ 「目录为空」与设计一致，不是写丢或被 `forget` 删掉。

## 未验证（下一个会话从这里开始）

1. **v0.5.1 尚未 live 复验**：移除首次运行提示及其零依赖接线目前由离线单测与语法检查覆盖；重启 DSH 后还需用全新 `storeDir` 起一个新会话，确认首条 system prompt 只含正常契约、没有 `## First run` 段，store 未因启动被创建空目录或标记（只有真正保存快照时才建目录）。v0.5.0 的 live 插话证据见顶部历史交接，不等于 v0.5.1 的 live 证据。
2. **v0.5.1 下尚未 live 构造的路径**：跨回合带开放 todo 的 `## Suspended work`（交集/完成结算）与 `returnPolicy: wait`；目前由单测/离线探针覆盖，下次自然场景出现时顺手取证。
3. 阈值调参：`maxNudgesPerSession=6`、`maxStaleTurns=3`、`maxNoticeItems=5` 都是拍的，需要真实使用后校准。
4. 契约体积：`buildContractText()` 原样约 6.2K 字符，实际 token 数取决于主机 tokenizer，且每请求常驻；再有未完成项时多一行 `Open items:`。可考虑「会话内出现过插话后才 sticky 出现」。
5. 可选 UI 侧标注：让用户看见哪条是插话、哪条是插件 notice；以及让 todo 面板常驻（需改 DSH 前端，超出本仓范围）。
6. 可选上游化：把「中途消息关系契约」做成 DSH 自带 prompt section，需要写 Agent Note 并查 supersession。

## 已知边界（别当 bug 修）

- **step 1 漏判**：`inbox.claim()` 先取全部 `next-step` 再取 1 条 `next-turn`，所以第 1 步的批次是 `[steering..., opener]`，`detectInterjection` 要求 `step > 1`，此时段进来的插话会被记成普通消息。代价是偶发漏一次兜底，不是误触。
- **依赖 todo（分层，不是处处都靠）**：同回合到达锚只靠 `progress`，模型完全不写 todo 也能渲染；但跨回合的 `## Suspended work` 只保留含开放 `items` 的挂起快照（`progress`-only 快照在 `turn-stopping` 清除），`Open items:` 与 `turn-stopping` 守卫也从最近 `todo/write` 派生：没有近期开放 todo 时，这两者都不会出现，只剩契约与当回合锚的软约束。插件不拦截 todo 工具、不写清单；回合同步与跨回合挂起的分层取舍见 DESIGN §7.8。
- **守卫只能救「自己停下」**：插话被理解成新任务、然后一路做下去的情况，靠契约段软约束，机械层拦不住。
- **`wait` 不能中止回合**：它只是不发 steer，`agent.steer()` 只能追加一步、`agent/turn-stopping` 在收尾时才派发。主路径是同回合把进度与插话一起摆给模型、由模型决定（DESIGN §7.6）；插件已不提供任何机械停回合开关（`forceStop` 等于 0.5.0 整套移除）。
- **锚点在回合边界结算，不在每次 todo 改写时**：同回合内改写/删除挂起项仍保留原项与 `progress`，到 `turn-stopping` 时若没有任何挂起项仍开放就清（显式全 `completed` 更早清）。跨回合按「挂起项 ∩ 当前未完成项」，不按轮数过期；**无 todo（只有 `progress`）的快照只在本回合作锚，`turn-stopping` 立即清，且跨回合 `anchorTextFor` 对空 `items` 也会 `forget`，不再多留一个 turn**。同回合后续插话不改变首次冻结的 `progress`/`items`，只把最新插话原文与事件号指向新消息。软锚无法强行制止持续的工具批；插件不提供机械停回合开关（`forceStop` 已移除）。
- **`contract: false` 会连锚点一起关掉**：两者共用一个 section（这样稳态 token 成本为 0，也不必维护第二个注册）。
- **todo 面板是「当轮」表面**：回合结束后面板可能不再显示，但 session log 里的 `todo/write` 还在。`Open items:` 那一行就是给「面板看不见、日志还在」这种情况兜底的；它不按 `maxStaleTurns` 过期——清单本身就是用户可见的事实，除非模型重写清单，否则一直算欠着。
- **落盘目录**：`DSH_HOME/task-anchor`；`DSH_HOME` 由宿主进程环境提供，核心包不暴露 home 服务的查询接口。
- **孤儿快照按年龄清**：会话崩掉或被搁置时，没人再来删它的 `suspended-*.json`；写新快照时会顺手删掉「不属于当前会话且超过 `storeTtlDays`（默认 7 天）」的那些。只扫本目录、只认 `suspended-*.json`，不碰 `DSH_HOME/sessions` 的会话归档，也不删当前会话的文件。模型忘了改 todo 导致的「锚点一直显示」不属于孤儿，那是「还欠着」的信号，不自动清。
- **与同类插件叠加**：`dsh-loop-continue`、`dsh-early-stop-guard` 也挂 `agent/turn-stopping` 并 `steer`。本插件每 turn 最多一次，但两个插件可能各催一次。

## 关键位置

- `lib/index.js`：`export const name = 'task-anchor'`；`NOTICE_SOURCE_KIND`；`SECTION_ORDER = 540`；`noticeMessage()`；`apply()`；`snapshotFor/forget/remember/anchorTextFor`；`agent/pre-step` 观察 + 落盘；`agent/turn-stopping` 维护锚点 + 守卫。
- `lib/policy.js`：`isUserMessage` / `textOf` / `interjectionText` / `detectInterjection` / `assistantText` / `lastAssistantText` / `openTodos` / `buildContractText` / `buildAnchorText` / `buildOpenItemsText` / `buildNoticeText` / `normalizeConfig`（纯函数，全部单测覆盖）。
- `lib/store.js`：`resolveStoreDir` / `snapshotFileName` / `saveSnapshot` / `loadSnapshot` / `removeSnapshot` / `pruneSnapshots`（零依赖，只有 fs）。
- `cordis.patch.yml`：全量默认配置（`onInterject` / `returnPolicy` / `storeDir` 等）+ id/name 约定说明。

## 回滚

- DSH 快照：`20261115-175909-e4e8`（守卫修复前）与更早的 `20261115-172955-ac20`（首版）。
- 手动停用：`cordis.patch.yml` 里 `enabled: false`，或只关 `guard: false` / `onInterject: off` / `contract: false`，重启 DSH。
- 完全卸载：profile `package.json` 删 `dsh-task-anchor` 两行（dependencies + `dsh.profile.bundles`），再 `pnpm install`。
