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

A zero-dependency DeepSeek Harness host plugin. **A system-prompt contract and a suspended-work anchor that survives compaction keep a mid-turn user message from quietly displacing the task in progress; by default, a turn that ends with unfinished todos or hands over to a queued message also receives one reminder steered back into it.** The plugin does not decide for the user whether to interrupt, and it never ends the turn mechanically.

No core patch, no fork, no change to the session projection.

---

## The failure it addresses

A mid-turn message reaches DSH through one of two paths, and both can drop the running task:

| Path | Mechanism | Where it fails |
| --- | --- | --- |
| steer (Enter while busy) | The message joins `inbox`'s `next-step`; the next step boundary claims it and appends it as an ordinary `user/message` | The interjection reaches the model with the **same shape and weight as the opening prompt** (`packages/core/session/src/surface.ts` projects it verbatim — a deliberate 2026-07-20 decision), and the system prompt says nothing about mid-turn messages. The model readily treats the newest user message as the only task |
| queue | The message joins `next-turn`; the current turn ends normally and the message opens the next one | The turn ends with todos unfinished and **nothing checks what it left behind**; the next turn belongs to the new message |

Common cause: the todo projection is cleared at `turn/start` (`packages/todo/tool-todo/src/index.ts`), so the next turn is never reminded that work is still open.

**Scope, stated plainly.** This softens the drift; it does not remove it. The interrupting message still takes the step it lands on, and the model can still pivot before the next boundary — the contract is advisory, and the guard can only fire once the turn is closing. What changes is that the plan survives the pivot: it is written down, re-rendered, and under the default configuration a turn closing with unfinished todos gets one more reminder. It can still be skipped (guard off, `returnPolicy: wait`, a final question, or the nudge cap). Closing the gap itself — deciding that a mid-turn message should wait, and giving it a different identity in the transcript — is a harness decision, not a plugin one.

## What it does

1. **Contract** (`task-anchor:contract`, a system-prompt section): a mid-turn user message is new input, not automatically a replacement for the task in progress. Classify it first — added constraint / correction of the current step / question / separate new task / explicit change or cancellation — then act. The same section (built by `buildContractText()`, about 6.2K characters; actual tokens depend on the tokenizer) says how to record a suspended plan, when a finding is expensive enough to persist, that an answer to your own question is a decision rather than a fact, and that work the user cancelled is not re-narrated afterwards. Never silently abandon unfinished work.

2. **Interjection anchor** (`session/event` → `agent/inbox/spliced` → one JSON file): with `onInterject: triage`, a mid-turn user message queued for the next step while a turn is open writes the snapshot immediately, so the step that claims the interjection already renders `## Interjection during this turn`. `agent/pre-step` remains as fallback for hosts/paths that deliver a claimed batch without the `spliced` event. A snapshot (v4) stores unfinished todo `items` (which may be empty), `progress` (the turn's latest visible assistant text, clipped to 240 characters, falling back to the opening user text), and an ordered `interjections: [{seq, text}]` history. A turn with no todo list is therefore still anchored; rewriting the todo list does not drop the anchor immediately (same-turn rendering filters only items explicitly marked `completed`, and settlement happens at `turn-stopping`). Todo-less snapshots cover only the interrupted turn; snapshots with open todo items continue across turns as `## Suspended work` and are deleted once no suspended item remains open. With no snapshot but open work, the section ends with a single `Open items: …` line, because the todo panel is a per-turn surface and the log is not.

3. **Guard** (`agent/turn-stopping`): enabled by default with `guard: true`, `returnPolicy: auto`. When all of the following hold, `agent.steer()` returns one notice to the turn:
   - this turn saw a mid-turn user message at `agent/pre-step` (`step > 1` and the batch contains a `source.kind === 'user'` message), **or** `triggerQueued` is true and `inbox.nextTurn` holds a queued message;
   - the latest `todo/write` (within `maxStaleTurns` turns) still has `pending` / `in_progress` items;
   - the turn's final sentence is not a question (`skipWhenAsking: true` skips it, to avoid interrupting a deliberate stop to ask the user);
   - the turn was not aborted, it has not been nudged yet, and the session is under `maxNudgesPerSession`.

   The model takes one more step: finish, or say what remains and why. The notice uses the plugin's own source kind `plugin:task-anchor` and the public `agent.steer()`; it is the only content the plugin actively appends to the conversation.

4. **Observation and fallback recording** (`agent/pre-step`): the handler always returns the `next()` decision verbatim — it never rewrites the batch, rejects, or reposts. It only logs at debug level when it sees a mid-turn user message; under `triage` it writes or appends the snapshot there if the splice event is missing; with `guard` on, it marks the turn in `steeringTurns` for review. It is not a read-only hook, but it changes no message delivery.

5. **Turn-boundary maintenance** (`agent/turn-stopping`): whether or not `guard` is on and whether `returnPolicy` is `auto` or `wait`, while recording is active the closing handler writes `stoppedAt` (the last visible assistant text) on this turn's snapshot and settles it against the latest todo list. With no suspended item still open (including a progress-only snapshot that had no todos), the file is deleted; with open items left it is kept and rendered as `## Suspended work` in the next turn.

Snapshots are swept opportunistically: writing one deletes *other* sessions' `suspended-*.json` older than `storeTtlDays`. The plugin never touches DSH's own session archive.

## Install (into a profile)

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

You can also replace the `dependencies` value with a published npm version and run `pnpm install`; npm releases match GitHub tags, so use `link:` to test unpublished local changes.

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
| `contract` | `true` | Render the contract, anchors, and `Open items`; when off those prompt sections disappear (`triage` still writes snapshot files on interjections, and the guard works independently) |
| `guard` | `true` | Enable the turn-stopping guard; when off, `stoppedAt` and snapshot settlement still run |
| `onInterject` | `triage` | `triage` records/updates a snapshot on arrival and renders the anchor; `off` records no anchor and renders neither anchor nor `Open items`; the contract and guard still work independently |
| `returnPolicy` | `auto` | `auto` steers the reminder when the conditions hold; `wait` keeps recording and anchors but does not steer. On its own `wait` **cannot abort a running turn** — see DESIGN §7.4 |
| `triggerQueued` | `true` | Whether the guard also treats a queued message for the next turn as a trigger |
| `skipWhenAsking` | `true` | The guard skips a turn whose final sentence is a question |
| `maxNudgesPerSession` | `6` | Guard nudges per session; `0` = observe only |
| `maxNoticeItems` | `5` | Maximum todo items listed in the guard notice, `Open items:` line, and anchor (`progress` and interjection history are separate) |
| `maxStaleTurns` | `3` | Turns after which a todo list is stale (guard only) |
| `storeDir` | `<DSH_HOME>/task-anchor` | Where `suspended-<session>.json` lives; falls back to `~/.dsh/task-anchor` |
| `storeTtlDays` | `7` | Age after which another session's stale snapshot is swept while writing; `0` disables |

The former experimental `forceStop` / `cancelPatterns` / `amendPatterns` keys were removed in 0.5.0. Older configs that still contain them are accepted but those keys are ignored: this plugin never rejects a step, edits the inbox, or reposts a message.

The first-run note and `first-run.json` were removed in 0.5.1: a fresh store's first start renders only the contract, asks the model for no one-off announcement, and writes no marker file. The store directory is created on demand when the first snapshot is saved.

## Boundaries

- **No relation classification and no forced routing.** The plugin calls no model and applies no keyword rules. The contract and the model own the relation judgement; the code only renders prompt text and keeps the mechanical todo guard.
- **Step-1 batches do not trigger the guard.** `claim()` takes `next-step` and `next-turn` together at step 1, so `agent/pre-step` cannot tell a steered message from the opener by step alone and does not treat step 1 as a mid-turn interjection. If a turn was already open and `spliced` fired, the same-turn anchor may still have been recorded by the splice path.
- **The guard needs recently open todos.** A turn that never wrote a todo list is never nudged; but if a `todo/write` within the last `maxStaleTurns` turns left `pending` / `in_progress` items, the closing guard may still fire even if this turn did not rewrite the list. A todo-less interrupted turn can still get its progress-based same-turn anchor.
- **It never delays, replaces, or reposts an interjection.** It does not alter the `pre-step` decision, move or delete inbox messages, return `reject`, or end a turn directly. Whether to stop is still the model's call from the contract and anchor; the only extra conversation write is the plugin notice added via `agent.steer()` under the default `auto` policy (not under `guard: false` or `wait`).
- **It does not touch `surface.ts`.** The model-side identity of a steering message stays flat; adding a render-layer marker requires a meta renderer and a new Agent Note.

## Relation to neighbouring plugins

- `dsh-loop-continue` and `dsh-early-stop-guard` also `agent.steer()` from `agent/turn-stopping`. This plugin nudges at most once per turn, but two plugins can each nudge in the same turn; pick one.
- `dsh-todo-float-ball` only displays "plans lost to an interruption"; it does not inject anything. Complementary.

## Verify

```powershell
cd <path-to-this-repo>
node --test     # 48 tests: policy decisions + apply() wiring + store sweeping, no harness needed
```

Manual end-to-end after a restart: start a multi-step task (with or without a todo list), inject a question or supplement while a step is running, then check that the very next step's system prompt contains `## Interjection during this turn` (and that the model acknowledges/applies it and continues the parked task). With open todos, also check that a `[task-anchor]` notice appears before the turn closes.

Log keys: `task-anchor: steered a reminder` (info), `task-anchor: mid-turn user message observed` (debug).

Confirmed 2026-11-15 on DSH 0.2.2-rc.3: after a restart the session system prompt contains the contract section, an unrelated mid-turn question produced a `suspended-<session>.json` plus the `## Suspended work` block, and the turn closed with an `[task-anchor]` notice. At that time (v0.4.1), rewriting the todo list without the suspended items deleted the file; v0.5 settles at the turn boundary instead.

Earlier host checks (2026-11-19 on DSH 0.2.2-rc.5 and 2026-12-16 on 0.3.0-rc.3) confirmed the host surfaces: `ctx.systemPrompt.section()`, the `agent/pre-step` waterfall and `next()` decision, `agent/turn-stopping`, and `Agent` / `Session` inbox, `steer()`, `snapshotEvents()` and `deriveMessages()` members. Current test count is 48/48 (`node --test`); current live evidence for the 0.5.0 same-turn anchor is recorded in [docs/STATUS.md](docs/STATUS.md). The 0.5.1 removal of the first-run note is currently verified by offline unit tests.

`returnPolicy: wait` was also tried: the guard stayed quiet as intended, **but the turn did not stop** — the model kept working on the suspended plan on its own. That is the honest boundary: `wait` removes the nudge, and the only thing left to ask for a stop is the contract text. The main path is the same-turn block described above: the model sees what is parked and what just arrived, in the turn where it happened, and it is the one that decides.

The experimental `forceStop` switch (`off` / `always` / `triage`) and its keyword patterns (`cancelPatterns`, `amendPatterns`) were removed in 0.5.0. Ending a turn before the model could read the interjection made the plugin decide for the user and turned supplements or corrections into interrupted turns. Legacy keys are ignored; the plugin never rejects a step, edits the inbox, or reposts a message.

## Status

Progress, evidence, open items, next steps: [docs/STATUS.md](docs/STATUS.md). Design rationale: [docs/DESIGN.md](docs/DESIGN.md).

## Uninstall

Remove the two lines from the profile's `dependencies` and `dsh.profile.bundles`, run `pnpm install`, and restart DSH.
