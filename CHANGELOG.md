# Changelog

Net changes between **public releases**. Internal iterations that never shipped are not listed.

## 0.5.1 — 2026-12-16

**Removed — first-run notice**

- Removed the one-time `## First run` prompt section, the `first-run.json` marker and its read/write helpers, and the first-run check in `apply()`. A fresh store's first start now renders only the normal contract, asks the model for no announcement, and writes no marker or empty directory; the store directory is created on demand by the first snapshot save.
- Deleted `buildFirstRunText()` and the `package.json` manifest import and `version` export that existed only for the notice. `package.json` remains the sole version source for npm and the CHANGELOG; runtime code neither reads nor hard-codes it. A legacy `first-run.json` is ignored, not read or swept.
- **Tests**: 48 (`node --test`), down from 51: removed two notice-wording policy tests and two first-run wiring tests (including the old runtime-version check), and added one wiring test asserting that a fresh store renders exactly the normal contract and creates no store directory. Verified by offline unit tests; not yet run live under DSH. No config keys changed.
- **Docs correction**: the contract is about 6.2K characters as written per request (actual tokens depend on the tokenizer). Earlier release notes' “~320 tokens/request” was too low; the size figures in the README, `docs/STATUS.md`, and the `cordis.patch.yml` comment now reflect this. Also tightened 0.5.0 wording: the plugin does not rewrite or redeliver messages, but it is not write-free—it writes snapshots and can append its own notice via `agent.steer()`.

## 0.5.0 — 2026-12-16

**Same-step interjection anchor**

- On a user interjection queued for the next step (`agent/inbox/spliced`), the snapshot is written when the message arrives, so the step that claims it already renders `## Interjection during this turn`. `agent/pre-step` remains as fallback and does not duplicate a claimed batch the splice hook already recorded.
- An anchor no longer depends on a todo list. Snapshot v4 stores unfinished todo `items` (may be empty) and `progress`, the turn's latest non-empty assistant text (falling back to the turn opener, clipped to 240 chars). Rewriting or removing todos no longer forgets the anchor immediately: same-turn rendering keeps the arrival baseline and only drops explicit `completed` items; settlement happens at `turn-stopping`. Todo-less snapshots cover only the interrupted turn; snapshots with open todo items continue as `## Suspended work`.
- Snapshot shape is `{version: 4, session, turn, seq, at, interjection, interjections, items, progress, stoppedAt}`. v3 files are read as a one-entry v4 record; v2 and older are ignored.

**Prompt contract**

- The interjection acknowledgement wording (e.g. `已收到补充信息：…`) applies only when the same step contains the same-turn interjection block; a normal message opening a new turn gets a normal direct reply.
- Handling of supplementary and corrective messages: for a duplicate instruction, briefly say it repeats the instruction already in progress and continue; for an added constraint or correction, acknowledge it first, update the affected items, then continue; for a question or aside, answer it first and return to the original task in the same turn. Default is to continue; stop early only on an explicit interrupt/cancel/change of goal, or when continuing would conflict with the new message or cause an unsafe or wasted change.
- The same-turn anchor lists the work in flight, the interrupting message(s) with their session event numbers (for `session_event_read`), and the applicable readings.

**Multiple interjections in one turn**

- `interjections: [{seq, text}]` keeps every interjection in arrival order; `interjection` remains the latest-message compatibility field, and the first `progress`/`items` baseline stays frozen.
- Contract and anchor add arbitration: a later conflicting instruction overrides an earlier one; corrections and constraints update their target item; independent requests are not dropped when a newer one arrives; cancellation also drops stale dependent work; after all still-valid requests are handled, resume the parked task unless the latest instruction stopped or replaced it.
- One interjection keeps `Message that interrupted it: "…" (session event #seq)`. Several render `Messages that interrupted it, oldest first:` with one line per message and its own event number.

**Removed — hard stop**: the experimental `forceStop` switch (`off` / `always` / `triage`) and its keyword lists `cancelPatterns` / `amendPatterns` were removed outright. Hard-stopping a turn before the model could read the interjection made the plugin decide for the user and turned supplements or corrections into interrupted turns, so keeping it as an optional feature was rejected. Legacy config keys are accepted but ignored. The plugin no longer rewrites or reposts user messages: there is no structured classification of interjection intent and no `tools/pre-execute` gate, and under `returnPolicy: auto` the guard only appends its own notice through `agent.steer()`. Defaults for the existing keys are unchanged (`onInterject: triage`, `returnPolicy: auto`); no config keys were added.

**Tests**: 51 (`node --test`), covering the same-turn splice anchor, todo-less snapshot settlement, ordered multi-interjection history, and legacy `forceStop` configuration being ignored. Offline probes verify the splice path, todo-less snapshots, turn-boundary settlement, and ordered multi-interjection history; live DSH sessions verify same-turn anchors and ordered multi-interjection lists.

## 0.4.1 — 2026-11-15

**First-run note**

- The first start against a store appends a `## First run` section: the switches that change behaviour (`returnPolicy`, `forceStop`, `onInterject`, `storeTtlDays`), their current values, and an instruction to state them in one short paragraph and ask whether to change anything. `first-run.json` records that the note was shown; an unwritable store only means it appears again on the next start.

**Tests**

- Snapshot assertions look only at `suspended-*.json`, because the store now also holds the first-run marker. Two new wiring tests pin the note to one run per store and keep the stated version equal to `package.json`; two policy tests cover the note's wording.

## 0.4.0 — 2026-11-15

**Interjection, in the turn it lands** (the main path)

- A snapshot written for a message that arrived in the turn currently running now renders as `## Interjection during this turn` instead of `## Suspended work`. It lists the parked items, the message itself, and the three readings — cancellation (rewrite the list), amendment (edit the item), separate work (stop this turn, say what is parked, answer what was asked) — and asks the model to decide in that turn. The plugin does not interrupt; the same snapshot renders as `## Suspended work` once the next turn starts.

**Hard stop** (`forceStop: off` by default, experimental)

- With `forceStop: always`, a mid-turn message no longer merely gets recorded: the `agent/pre-step` handler parks the claimed message into `next-turn`, returns `reject`, and the turn ends at that boundary (`turn/end` reason `blocked`) instead of spending a model call on the interruption. The parked message opens the next turn. The host treats that as an ended turn and plays its end-of-task cue — which is why this is not the recommended path.
- With `forceStop: triage`, the text is read first: an interjection that looks like a cancellation (`cancelPatterns`) or an amendment (`amendPatterns`) leaves the turn running so the plan can be rewritten; only text that reads as separate work stops it. This is a keyword heuristic, not a judgement — the lists are configurable.
- The parked copy is written to the durable inbox before the turn closes; the wake for the next turn is deferred to `setImmediate`, because a wake raised while the loop is still running is swallowed. If the agent never goes idle, the message stays pending and is delivered at the next boundary.
- Off by default — ending a running turn is a stronger decision than writing the interruption down.

**Config**: `forceStop` (`off`/`always`/`triage`), `cancelPatterns`, `amendPatterns`. **Tests**: 48.

**Docs**: both READMEs carry an *Experimental: the hard stop* section — mechanism, the six limits (turn not plan, no closing line, host cue, keyword-only `triage`, wake deferred to idle, config defaults), and why it stays off by default alongside `returnPolicy: auto`.

## 0.2.3 — 2026-11-15

**Publishing**

- `.github/workflows/publish.yml`: pushing a `v*` tag now publishes to npm from GitHub Actions via **trusted publishing (OIDC)** — no long-lived token and no repository secret. Tests run first; provenance is generated automatically for a public repository and a public package.
- `RELEASING.md` / `RELEASING.zh-CN.md` describe the tag-driven flow, the 2-day validation window of a new trusted-publisher configuration, and the manual fallback.

**Docs**

- READMEs carry the official *powered by dsh* badge at the bottom; the plugin-store badge is removed until the listing exists.

## 0.2.2 — 2026-11-15 — first public release

**Prompt contract** (`task-anchor:contract`, system-prompt section, ~320 tokens per request, `contract: false` removes it)

- A mid-turn user message is a new input, not automatically a replacement for the task in progress: added constraint / correction / question / separate task / change or cancellation.
- How to record a suspended plan (cancel = rewrite the list without it, amend = edit the item, suspend = keep it and add the new work), and that a cancelled task is not re-narrated afterwards.
- An answer to a question you asked is a decision, not a fact: name the action in a todo, run it, and only consider it done once the reply says what ran and what came back.
- Two tasks at once: execution is serial; when to deliver incrementally; the three conditions that justify handing one task to a subagent; ordering (user-specified > dependency > shorter first > closer to done).
- The closing rule depends on `returnPolicy`: `auto` states that a reminder will be steered back in, `wait` asks for a stop after the interrupting message and says the suspended plan stays untouched until asked.
- Findings that are expensive to obtain again get written to a file and referenced from a todo; cheap lookups do not.

**Suspended plan**

- On a mid-turn message with open todos, the open items are written once to `suspended-<session>.json`.
- Every later prompt assembly renders `## Suspended work`: the items still open, the message that interrupted, where the turn stopped, and the session event number that holds the transcript (`session_event_read`).
- Items that leave the todo list (done or cancelled) disappear; when none remain the file is deleted. The block does not age out by turn count, so "continue" still works after a quiet stretch.
- With no snapshot but open work, the section ends with one `Open items: …` line — the todo panel is per-turn, the log is not.

**Guard**

- On `agent/turn-stopping`, when this turn received a mid-turn user message (or a queued message is waiting) and a recent `todo/write` still has unfinished items, `agent.steer()` sends one notice back into the turn. The model finishes, or states plainly what remains and why.
- At most once per turn and `maxNudgesPerSession` per session; skipped when the turn ended with a question (`skipWhenAsking`).

**Config**: `enabled`, `contract`, `guard`, `onInterject`, `returnPolicy`, `triggerQueued`, `skipWhenAsking`, `maxNudgesPerSession`, `maxNoticeItems`, `maxStaleTurns`, `storeDir`, `storeTtlDays`. Every key is optional.

**Maintenance**: writing a snapshot sweeps other sessions' `suspended-*.json` older than `storeTtlDays`; DSH's session archive is never touched.

**Tests**: 37 (`node --test`, no harness needed). Zero runtime dependencies.
