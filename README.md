# dsh-task-anchor

> 中文版：[README.zh-CN.md](README.zh-CN.md)

When a task is interrupted mid-flight, don't let the original task disappear.

[![selftest](https://github.com/7starsseeker/dsh-task-anchor/actions/workflows/selftest.yml/badge.svg)](https://github.com/7starsseeker/dsh-task-anchor/actions/workflows/selftest.yml)
[![npm](https://img.shields.io/npm/v/dsh-task-anchor.svg)](https://www.npmjs.com/package/dsh-task-anchor)
[![npm downloads](https://img.shields.io/npm/dm/dsh-task-anchor.svg)](https://www.npmjs.com/package/dsh-task-anchor)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.15-brightgreen.svg)](package.json)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-1F3A8A.svg)](https://github.com/7starsseeker)
[![Awesome DSH Plugin](https://awesome-dsh-plugin.com/badge.svg)](https://awesome-dsh-plugin.com/p/7starsseeker/dsh-task-anchor/)
[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

A zero-dependency DeepSeek Harness host plugin. **When a turn receives a mid-turn user message and ends with unfinished todos, it steers one notice back into that turn** so the model either finishes the work or states plainly what remains.

No core patch, no fork, no change to the session projection.

---

## The failure it addresses

A mid-turn message reaches DSH through one of two paths, and both can drop the running task:

| Path | Mechanism | Where it fails |
| --- | --- | --- |
| steer (Enter while busy) | The message joins `inbox`'s `next-step`; the next step boundary claims it and appends it as an ordinary `user/message` | The interjection reaches the model with the **same shape and weight as the opening prompt** (`packages/core/session/src/surface.ts` projects it verbatim — a deliberate 2026-07-20 decision), and the system prompt says nothing about mid-turn messages. The model readily treats the newest user message as the only task |
| queue | The message joins `next-turn`; the current turn ends normally and the message opens the next one | The turn ends with todos unfinished and **nothing checks what it left behind**; the next turn belongs to the new message |

Common root: the todo projection is cleared at `turn/start` (`packages/todo/tool-todo/src/index.ts`), so the next turn is never reminded that work is still open.

**Scope, stated plainly.** This softens the drift; it does not remove it. The interrupting message still takes the step it lands on, and the model can still pivot before the next boundary — the contract is advisory and the guard fires only once the turn is already closing. What changes is that the plan survives the pivot: it is written down, re-rendered, and the turn cannot close silently with it unfinished. Closing the gap itself — deciding that a mid-turn message should wait, and giving it a different identity in the transcript — is a harness decision, not a plugin one.

## What it does

1. **Contract** (`task-anchor:contract`, a system-prompt section, ~320 tokens per request): a mid-turn user message is new input, not automatically a replacement for the task in progress. Classify it first — added constraint / correction of the current step / question / separate new task / explicit change or cancellation — then act. The same section says how to record a suspended plan, when a finding is expensive enough to persist, that an answer to your own question is a decision rather than a fact, and that work the user cancelled is not re-narrated afterwards. Never silently abandon unfinished work.

2. **Interjection anchor** (`session/event` → `agent/inbox/spliced` → one JSON file): when a mid-turn user message is queued for the next step, the snapshot is written immediately, so the step that claims the interjection already renders `## Interjection during this turn`. `agent/pre-step` remains as a fallback for hosts/paths that deliver a claimed batch without the `spliced` event. A snapshot (v4) stores unfinished todo `items` (which may be empty), `progress` (the turn's latest visible assistant text, clipped to 240 characters, falling back to the opening user text), and an ordered `interjections: [{seq, text}]` history. A turn with no todo list is therefore still anchored; rewriting the todo list does not drop the anchor immediately (same-turn rendering filters only items explicitly marked `completed`, and settlement happens at `turn-stopping`). Todo-less snapshots cover only the interrupted turn; snapshots with open todo items continue across turns as `## Suspended work` and are deleted once no suspended item remains open. With no snapshot but open work, the section ends with a single `Open items: …` line, because the todo panel is a per-turn surface and the log is not.

3. **Guard** (`agent/turn-stopping`): when all of the following hold, `agent.steer()` returns one notice to the turn:
   - this turn observed a mid-turn user message (`step > 1` and the batch contains a `source.kind === 'user'` message), **or** `inbox.nextTurn` already holds a queued message;
   - the latest `todo/write` (within `maxStaleTurns` turns) still has `pending` / `in_progress` items;
   - the turn's final sentence is not a question (`skipWhenAsking`);
   - this turn was not nudged yet and the session is under `maxNudgesPerSession`.

   The model takes one more step: finish, or say what remains and why.

4. **Observation** (`agent/pre-step`): read-only bookkeeping of which turns received an interjection; visible in debug logs.

5. **First run** (`first-run.json`): the first start against a store adds a `## First run` section that names the switches (`returnPolicy`, `onInterject`, `storeTtlDays`), their current values, and asks the model to state them and ask whether to change anything. The version in that note is read from `package.json`, so it cannot go stale. A marker file keeps it to one run; if the store is unwritable the note simply reappears next start.

Snapshots are swept opportunistically: writing one deletes *other* sessions' `suspended-*.json` older than `storeTtlDays`. The plugin never touches DSH's own session archive.

## Install (local profile)

```powershell
# 1) register the directory as a profile dependency and bundle.
#    Edit <DSH_HOME>/profiles/desktop/package.json:
#    dependencies        -> "dsh-task-anchor": "link:<path-to-this-repo>"
#    dsh.profile.bundles -> "dsh-task-anchor"
# 2) link it
cd <DSH_HOME>/profiles/desktop
pnpm install
# 3) restart DSH (host plugins load at boot; profile bundles are not hot-reloaded)
```

`<DSH_HOME>` is the directory that contains `profiles/` (wherever your DSH install keeps its profile data).

Verify that the profile resolves the plugin:

```powershell
Get-Item <DSH_HOME>/profiles/desktop/node_modules/dsh-task-anchor |
  Select-Object Name, LinkType, Target
```

## Config

Under `config:` in `cordis.patch.yml`; every key is optional.

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch; `false` registers nothing |
| `contract` | `true` | Inject the prompt contract (~320 tokens/request); also gates the anchor block |
| `guard` | `true` | Enable the turn-stopping guard |
| `onInterject` | `triage` | On a mid-turn message, persist the suspended plan (`triage`) or only keep the guard (`off`) |
| `returnPolicy` | `auto` | Nudge the turn (`auto`) or record only until the user speaks again (`wait`). `wait` disables the nudge; on its own it **cannot abort a running turn** — see DESIGN §7.4 |
| `triggerQueued` | `true` | Also act when a queued message is waiting for the next turn |
| `skipWhenAsking` | `true` | Skip when the turn ended with a question |
| `maxNudgesPerSession` | `6` | Nudges per session; `0` = observe only |
| `maxNoticeItems` | `5` | Items listed in the notice / the `Open items:` line |
| `maxStaleTurns` | `3` | Turns after which a todo list is stale (guard only) |
| `storeDir` | `<DSH_HOME>/task-anchor` | Where `suspended-<session>.json` lives; falls back to `~/.dsh/task-anchor` |
| `storeTtlDays` | `7` | Age after which another session's stale snapshot is swept while writing; `0` disables |

The former experimental `forceStop` / `cancelPatterns` / `amendPatterns` keys were removed in 0.5.0. Older configs that still contain them are accepted but those keys are ignored: this plugin never rejects a step, edits the inbox, or reposts a message.

## Boundaries

- **No relation classification.** The plugin calls no model and does not decide which kind of interjection arrived; the contract and the model own that judgement. The plugin only enforces the mechanical part: was open work left behind?
- **Step-1 interjections are not detected.** `claim()` takes `next-step` and `next-turn` together at step 1, so "steering" and "opener" cannot be told apart by step alone. Documented known gap.
- **Turns without a todo list are never nudged.** No declared plan, no open item to account for; such turns still get the same-turn anchor via `progress`, but no turn-stopping notice.
- **It never delays, rejects, or reposts an interjection.** The plugin is pure prompt text: it does not edit the inbox, return `reject` from `agent/pre-step`, or end a turn mechanically. Holding a message would silence a legitimate "stop, wrong direction", and rejecting the step before the model reads the interjection would turn a supplement or correction into an interrupted turn. Stopping *because of* an interjection stays the model's judgement, guided by the contract and same-turn anchor.
- **It does not touch `surface.ts`.** The model-side identity of a steering message stays flat; adding a render-layer marker requires a meta renderer and a new Agent Note.

## Relation to neighbouring plugins

- `dsh-loop-continue` and `dsh-early-stop-guard` also `agent.steer()` from `agent/turn-stopping`. This plugin nudges at most once per turn, but two plugins can each nudge in the same turn; pick one.
- `dsh-todo-float-ball` only displays "plans lost to an interruption"; it does not inject anything. Complementary.

## Verify

```powershell
cd <path-to-this-repo>
node --test     # 51 tests: policy decisions + apply() wiring, no harness needed
```

Manual end-to-end after a restart: start a multi-step task (with or without a todo list), inject a question or supplement while a step is running, then check that the very next step's system prompt contains `## Interjection during this turn` (and that the model acknowledges/applies it and continues the parked task). With open todos, also check that a `[task-anchor]` notice appears before the turn closes.

Log keys: `task-anchor: steered a reminder` (info), `task-anchor: mid-turn user message observed` (debug).

Confirmed 2026-11-15 on DSH 0.2.2-rc.3: after a restart the session system prompt contains the contract section, an unrelated mid-turn question produced a `suspended-<session>.json` plus the `## Suspended work` block, and the turn closed with an `[task-anchor]` notice. At that time (v0.4.1), rewriting the todo list without the suspended items deleted the file; v0.5 settles at the turn boundary instead.

Earlier host checks (2026-11-19 on DSH 0.2.2-rc.5 and 2026-12-16 on 0.3.0-rc.3) confirmed the host surfaces: `ctx.systemPrompt.section()`, the `agent/pre-step` waterfall and `next()` decision, `agent/turn-stopping`, and `Agent` / `Session` inbox, `steer()`, `snapshotEvents()` and `deriveMessages()` members. Current test count is 51/51 (`node --test`); current live evidence for the 0.5.0 same-turn anchor is recorded in [docs/STATUS.md](docs/STATUS.md).

`returnPolicy: wait` was also tried: the guard stayed quiet as intended, **but the turn did not stop** — the model kept working on the suspended plan on its own. That is the honest boundary: `wait` removes the nudge, and the only thing left to ask for a stop is the contract text. The main path is the same-turn block described above: the model sees what is parked and what just arrived, in the turn where it happened, and it is the one that decides.

The experimental `forceStop` switch (`off` / `always` / `triage`) and its keyword patterns (`cancelPatterns`, `amendPatterns`) were removed in 0.5.0. Ending a turn before the model could read the interjection made the plugin decide for the user and turned supplements or corrections into interrupted turns. Legacy keys are ignored; the plugin never rejects a step, edits the inbox, or reposts a message.

## Status

Progress, evidence, open items, next steps: [docs/STATUS.md](docs/STATUS.md). Design rationale: [docs/DESIGN.md](docs/DESIGN.md).

## Uninstall

Remove the two lines from the profile's `dependencies` and `dsh.profile.bundles`, run `pnpm install`, and restart DSH.
