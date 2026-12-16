# AGENTS.md — dsh-task-anchor

> English: [AGENTS.md](AGENTS.md)

DSH 插件仓。作用域：让模型在中途收到用户消息时先判断它与当前任务的关系，并在回合「本该结束但还有未完成计划」时机械兜底一次。

## 硬约束（写错就加载不起来 / 恢复不了会话）

- 插件 id = `lib/index.js` 的 `export const name` = `task-anchor`；包名 = `dsh-task-anchor`；`cordis.patch.yml` 里 `id` 与 `name` 必须分别等于这两者。
- 注入给模型的 notice 只能用自有 source kind `plugin:task-anchor`。写成 `{kind:'plugin', plugin:'task-anchor'}` 能写进日志但读不回来，恢复会话报 `SessionFormatError`。
- 零依赖 ESM（Node >= 22.15）。不要 import DSH 内部包：运行时解析不到，插件要能在纯 node 下被 `node --check` / 测试直接跑。
- 版本号只有一处：`package.json`。`lib/index.js` 用 `import manifest from '../package.json' with { type: 'json' }` 读它，不要再在代码里写死版本字符串（首次运行提示与它就靠这条保持一致）。

## 命令

- 测试：`node --test` —— 51 条，纯 fake ctx，不启动 DSH。
- 语法：`node --check lib/index.js; node --check lib/policy.js; node --check lib/store.js`

## 生效方式

挂载方式见 `README.md` 的 Install 段（profile `dependencies` 用 `link:` + `dsh.profile.bundles` 里列包名）。本仓当前以 link 方式接在一个 desktop profile 上。

- 改 `lib/**`：重启 DSH 进程生效。
- 改 profile 的 `package.json`：还要在 `<DSH_HOME>/profiles/desktop` 跑 `pnpm install`。
- 改 `cordis.patch.yml` 的 config：重启生效；临时改行为也可以直接改 config 再重启。

## 边界

- 不改 DSH core。要改「插话在模型眼里与普通消息同形」这个语义，先写 `.agents/notes` 的 Agent Note（该不变量出自 `2026-07-20-unwrap-injected-content-envelopes.md`）。
- 不要给本仓建 `.codegraph/` 索引：本仓小、结构稳定，索引噪音大于收益。
- 维护环境是 Windows + PowerShell 7；命令示例一律用 pwsh 语法。删除只按显式清单，不用通配。

## 文档双语

- 维护者与用户文档成对维护：英文是默认文件，中文用 `.zh-CN.md` 后缀。适用：`README`、`RELEASING`、`CHANGELOG`、`docs/DESIGN`、`docs/STATUS`、`AGENTS`。
- 改行为、配置、命令、测试条数或发布状态时，同一提交更新同一对文件；不要让两种语言长期漂移。
- `LICENSE` 与 `NOTICE` 是法律原文，不做翻译；代码注释不要求双语。
- 提交到公开仓的文档不写私人会话 ID、本机绝对路径或真实聊天原文；证据保留事件号、时序、状态形状与结论。

## 现状

进度、验证证据、未验证项与下一步：见 [docs/STATUS.zh-CN.md](docs/STATUS.zh-CN.md)。设计取舍：见 [docs/DESIGN.zh-CN.md](docs/DESIGN.zh-CN.md)。
