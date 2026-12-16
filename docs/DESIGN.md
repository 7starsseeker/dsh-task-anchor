# Design notes: why "contract + guard" rather than changing core

> 中文版：[DESIGN.zh-CN.md](DESIGN.zh-CN.md)

## 1. Data flow (the actual order in DSH 0.1.2-alpha.1; line numbers below are from 0.2.2-rc.3)

```
User input while busy
   └─ controller prompt()                              packages/api/session-controller/src/commands.ts:283
        ├─ mode=steer → agent.steer(msg)               core/agent-loop/src/agent.ts:133
        │    └─ inbox.splice('next-step', …)           core/agent/src/inbox.ts:86
        └─ mode=queue → agent.followup(msg)
             └─ inbox.splice('next-turn', …)

step boundary
   ├─ inbox.claim(target, turn)                        inbox.ts:71
   │    = all next-step + (target==='next-turn' ? 1 next-turn)
   ├─ systemPrompt.assemble(assembleContextFor(agent)) agent.ts:237   ← the contract section is expanded here
   ├─ agent/pre-step waterfall                        agent.ts:238   ← this plugin observes; under triage it writes a fallback snapshot if splice missed it
   ├─ session.append('user/message', msg)             agent.ts:289   ← every claimed message is persisted
   └─ step(assembly, …)

turn boundary
   └─ if turnEnds && inbox.nextStep.length === 0 → agent/turn-stopping   agent.ts:302-306
        └─ this plugin: if the conditions hold, agent.steer(notice) — the machine re-reads inbox and takes another step
```

Two key invariants:

1. **There is no channel that enters the request without entering the log.** The `messages` returned by pre-step are appended one by one via `session.append` at `agent.ts:289`; `assembly` is separate from them, but it is only the system prompt. So attaching a temporary note next to an interjection is impossible at the plugin layer: it could only go into the persistent transcript — which is exactly why the contract lives in the system prompt (expanded dynamically on every request, never persisted).
2. **The pre-step `decision.messages` replaces the whole batch.** A listener must **append** after `await next()`; returning its own array swallows the user messages (the common pitfall of dam-style middleware, independent of the particular plugin).

## 2. Why we do not classify the relationship

The relationship between an interjection and the task (added constraint / correction of the current step / follow-up question / new task / changed goal) **cannot be determined automatically**:

- On its face, "also change A while you're at it" may be an added constraint or a new task;
- Once the direction is misjudged, the cost is asymmetric: classifying "stop, wrong direction" as an "added constraint" keeps the model doing the wrong thing.

So the responsibilities are layered:

| Layer | Owner | This plugin's role |
| --- | --- | --- |
| Relationship judgement | The model (the contract supplies a taxonomy and default leanings) | Supplies criteria; does not replace judgement |
| Mechanical backstop | The plugin (were unfinished todos left behind?) | Does only this |
| User correction | The todo list + the next turn of the conversation | Makes "what remains" visible |

## 3. Why the guard sits at turn-stopping

Comparison of candidate extension points:

| Extension point | What it can do | Why it was not chosen |
| --- | --- | --- |
| `agent/pre-step` injection | Deliver the note and the interjection to the model in the same batch | Persisted as a durable user message, polluting the transcript; also requires a decision on every step, which is costly |
| `systemPrompt.section` | Expanded dynamically on each request, not persisted | Chosen to carry the contract; but it is a static rule and cannot react to "this turn failed" |
| `agent/turn-stopping` | Intervenes when the turn is about to close and the model owes no response | **Chosen as the backstop**: pays one extra model request only when it is genuinely the case that "the turn is ending but the work is not done" |
| Modify `surface.ts` | Give interjections a render-layer identity | Violates the deliberate 2026-07-20 decision (verbatim projection); requires a new Agent Note + meta renderer |

The semantics of turn-stopping are "the model owes no response", so a listener's `steer()` makes the machine re-read the inbox and take another step (`docs/subsystems/core.md:1054`). Its cost is therefore **one extra request**, paid only on the failure path.

## 4. Criteria and thresholds

- Interjection detection: `step > 1` and the batch contains a message with `source.kind === 'user'`. The order used by `claim()` means the step-1 batch may be `[steering, opener]`; the two cannot be told apart, so this case is let through (a known boundary).
- Task anchor: the `pending`/`in_progress` items of the latest `todo/write`; a list older than `maxStaleTurns` is treated as stale. What the todo projection clears at `turn/start` is the UI/wire projection; the log entries remain (`packages/todo/tool-todo/src/index.ts:140-143`).
- Cases where no nudge is sent: the final sentence is a question (ends with `?` or `？`), this turn was already nudged, the session quota is exhausted, or the signal is already aborted.
- The notice's `source.kind` is `plugin:task-anchor`: format v4 rejects `{kind:'plugin', plugin:'<id>'}` (it can be written but not read back), so a producer must use its own kind.

## 5. Failure modes

| Failure | Symptom | Handling |
| --- | --- | --- |
| No todo list | The guard does not fire | The contract requires "recording the plan in a todo list"; this is an honest capability boundary |
| The model treats the nudge as a new task | Writes yet another summary | The notice explicitly says "finish or state what remains" and lists only unfinished items |
| Double steer in the same turn with loop-continue | Two extra requests | At most one per turn here; the documentation recommends choosing one of the two |
| Duplicate section registration | `systemPrompt.section` throws on a duplicate name | Registration goes through `ctx.effect`, so it is also revoked on dispose |

## 6. Verification strategy

- 48 unit tests: 22 policy tests (clipping, staleness, question detection, defaults and ignoring the legacy `forceStop`/`cancelPatterns`/`amendPatterns` keys, anchor rendering, transcript event numbers in the anchor, both same-turn and cross-turn anchor wordings, an anchor with no todos and only `progress`, `oldest-first` rendering for multiple interjections, the `Open items` line, no re-narration after cancellation, reporting back after approval, the two turn-closing wordings for `wait`/`auto`, current-turn derivation, and the interjection-acknowledgement Scope) + 25 wiring tests (section registration, steer timing, single-turn deduplication, abort, its own notice not misdetected, persistence / re-reading / cancellation / surviving quiet turns, same-turn and cross-turn rendering, the three forms of `Open items`, orphan sweeping, a fresh store rendering only the contract and writing no `first-run.json`, a same-turn splice rendering on arrival without duplication by pre-step, a second same-turn interjection not overwriting the frozen baseline, a todo-less snapshot cleared at `turn-stopping` and not leaking into the next turn, and legacy `forceStop` config unable to reject or re-post messages) + 1 store test (only stale snapshots of other sessions are deleted). None of them require starting the harness.
- See README "Verify" for the manual end-to-end script; log key: `task-anchor: steered a reminder`.
- No integration tests that "pretend to pass": real turn-stopping requires model output, which is expensive and unstable; instead, the decision is observable in logs and covered by unit tests.

## 7. Suspended plans: written on arrival, settled at the turn boundary

The old version (= 0.4.1) recognized only the todo traces present at the moment of `agent/pre-step`, and treated "a suspended item is not in the latest `todo/write`" as an immediate cancellation. Real sessions from 2026-12-16 (see §9; session identifiers have been anonymized) showed that this criterion fails silently on long-session samples: the model may never write a todo list at all, or may rewrite the list in the very next step after an interjection. The new behavior is as follows:

1. **Written on arrival; the baseline is frozen at first arrival**: when `session/event` receives `agent/inbox/spliced` (`target === 'next-step'` and `inserted` contains `source.kind === 'user'`), if `activeTurnOf(events) > 0`, a snapshot is built immediately from the log as it stands. The splice occurs while the previous step's tools are still running, before the next step's prompt assembly ⇒ the step that claims the interjection can already render `## Interjection during this turn`. **Subsequent interjections in the same turn are appended in arrival order to the `interjections: [{seq, text}]` history (the single-value `interjection` stays as a compatibility field holding the latest raw text, and earlier records are no longer dropped), with `seq` / `at` / `stoppedAt` updated in sync; the first `progress` and `items` are not rewritten** — the model's text answering the previous interjection is not the interrupted work. `remember()` at `agent/pre-step` stays as a fallback: if it is the same turn and seq is not earlier than that turn's start, reuse the arrival snapshot (skip if the claimed batch was already recorded by the splice; otherwise append one via the fallback); otherwise rebuild.
2. **No longer dependent on todos**: `items` is still the unfinished items from the latest `todo/write` (it may be an empty array); separately store `progress = clip(inflightText(events, turn), 240)` — the last non-empty assistant text in this turn, falling back to the `user/message` text that opens this turn when there is none. A snapshot is skipped only when both `items` and `progress` are empty. Snapshot shape: `{version: 4, session, turn, seq, at, interjection, interjections, items, progress, stoppedAt}`; v3 files are read compatibly at load time as v4 with a single `interjections` entry (no on-disk migration); v2 and earlier are ignored by version and not migrated.
3. **Rewriting is not immediate cancellation**: same-turn rendering keeps the items as they were on arrival (filtering out only items explicitly marked `completed` in the latest list) and always includes `Work in flight when the message arrived`; only across turns does it take `items ∩ current unfinished items`. If the model rewrites or deletes the original items, the snapshot remains for the same turn and is settled at the turn boundary when `turn-stopping` fires:

| Fact at settlement | Result |
| --- | --- |
| All suspended items are explicitly marked `completed` | `forget` immediately (also filtered during same-turn rendering) |
| There are todo items, but no suspended item is still pending/in_progress | `forget` (the rewritten/deleted portion counts as cancelled at the turn boundary) |
| A todo-less snapshot (`items: []`, only `progress`) | Serves only as a same-turn anchor; `forget` as soon as `turn-stopping` arrives for the turn that received the interjection, and do not carry it into the next turn's `## Suspended work` (with no open todos there is no cross-turn proof that something is still owed) |
| A suspended item is still unfinished | Keep it, and render only the items that are still open |

Where it is written: `suspended-<session>.json` under `storeDir` (default `DSH_HOME/task-anchor`, falling back to `~/.dsh/task-anchor`); the full plan text is still never persisted. `items` is the only copy of "which items are suspended and still owed across turns", and `progress` is the minimal same-turn record of work in flight when todos are absent. **It does not expire by turn count**: open items across turns stay visible until completed or until settlement at the turn boundary is empty; orphan files are swept via `storeTtlDays` (default 7 days) the next time a snapshot is written. `anchorTextFor()` calls `forget` directly when it is not this turn and `items` is empty, so todo-less snapshots left behind by the old version do not render across turns either.

How it is read back: at every assembly, the same system-prompt section renders the snapshot as `## Suspended work` or, in the same turn, `## Interjection during this turn` (unfinished items + the work in flight at arrival + every interjection that interrupted it in arrival order, each with its own session event number), **sharing one section with the contract**. The wording is advisory ("if the user says continue, pick up from here; if the user says cancel, rewrite the list"), not "you must continue" — otherwise it would be another kind of hijacking.

**Evidence does not go into the prompt, but must be discoverable**: the snapshot's `seq` (the sequence number of the last event at the moment of suspension) is also rendered, with a note to "use `session_event_read` to read back the transcript around that event". Stuffing what has already been found into the prompt costs **every turn**, whereas compaction changes the context and the session log itself remains complete; so the right approach is to provide an entry point, not to relocate the material. The contract therefore gains one more rule: intermediate conclusions that are expensive to retrieve again (more than one call, money or quota spent, external side effects) are written to a file, with the todo pointing at it; cheap ones (recoverable with a single search) are not persisted.

### 7.1 When there are no suspended items: one `Open items:` line

Only a plan that was "interrupted by an interjection" gets a snapshot. A normal multi-step task without an interjection has only the todo panel to rely on — and the panel is the current turn's tool card, gone when the turn ends, while the log is not something the model can read every time. So when **there is no snapshot but there are unfinished items**, the section appends one line at the end: `Open items: <unfinished items>; ...and N more` (truncated by `maxNoticeItems`, 120 characters per item). When a snapshot exists, the line is not appended, so the same batch of items does not appear twice in one prompt. About 20–40 tokens per request.

Why it must be derived from the log rather than from this step's payload: the prompt is assembled **before** `agent/pre-step` (0.3.0-rc.3 is still claim → assemble → pre-step), so by the time pre-step runs it is too late for this step's interjection to enter the current prompt. The arrival snapshot therefore hooks the earlier `session/event`, and `liveSnapshots` (keyed by session id) lets the immediately following assembly read it directly, instead of waiting for pre-step to write it to disk and reading it back.

### 7.2 After a cancellation: no more re-narration

"No longer in the list and settled empty at the turn boundary" is the plugin's cancellation signal: the anchor disappears, `Open items` no longer lists the item, and the guard no longer nudges. This fixes the **state**, not the **mouth** — in live testing of the previous version, the model explained the mechanism by bringing up the cancelled task three times, which sounded to the user like "still hung up on it". So the contract adds a section, `### After a cancellation`: once cancelled, stay quiet; do not re-narrate the cancelled task in later replies, explanations, notes, or reports. If the user asks why, answer once and then let it go. The plugin cannot block this mechanically (it cannot read the model's prose), so it can only be written into the contract as a soft constraint — the same layer as "advisory".

### 7.3 Orphan snapshots: swept only in passing, on write

Of the three cases where a file "cannot be deleted", only one is real: a session crashes or is left idle and never reaches `turn-stopping` again, so its `suspended-<session>.json` becomes an orphan (that is how `suspended-unknown.json` came about). The other two are **design signals** and must not be deleted: when the model forgets to update the todos, the anchor stays visible — that is exactly the reminder that something is "still owed"; and `Open items:` is stateless rendering, with nothing on disk to clear.

The sweep lives in `remember()` — that is, it runs **only when a snapshot is written**, once; there is no periodic job and no per-turn scan. Its scope is pinned to three rules: scan only the single directory `storeDir`, recognize only `suspended-*.json`, and never delete the current session's file; session archives under `DSH_HOME/sessions` belong to the harness and are not touched by a single byte. Threshold: `storeTtlDays` (default 7 days; 0 disables). Better to leave one orphan behind than mistakenly delete a suspended plan that someone still needs to read.

### 7.4 What `wait` can and cannot do

`returnPolicy: wait` changes only one branch: it returns early (`return`) in `agent/turn-stopping` and does not send a steer. Everything else stays the same — interjections are still persisted, `## Suspended work` is still rendered, `Open items:` still appears, and the todo list remains the only state.

**What it cannot do** (with only `wait` enabled): abort a running turn. `agent/turn-stopping` is dispatched only when the turn has "already decided to wrap up", and `agent.steer()` can only append a step to the turn; neither has "interrupt" semantics. So in `wait` mode the only thing that can ask for a stop is the contract text (`### Waiting for the user`), and whether it works depends on the model following it.

Live test on 2026-11-15: with only `wait` enabled, the guard indeed did not nudge, but the turn did not stop either — the model went on and finished the suspended plan on its own. This is not the config failing to take effect: "do not nudge" and "make it stop" are two different things.

For scenarios that need a "soft stop", `wait` + the contract + an explicit interjection such as "don't do X yet; wait for me" is still recommended. The plugin offers no mechanical "guaranteed stop" switch (see §7.5).

### 7.5 `forceStop` has been removed entirely (2026-12-16, v0.5.0)

0.4.x offered an experimental `forceStop` switch (`off` / `always` / `triage`) and keyword lists `cancelPatterns` / `amendPatterns`: at `agent/pre-step` it would `append` claimed messages back to `next-turn` and return `reject`, ending the turn before the model could read the interjection. The cost was that the host played its "task finished" notification sound, the rejected turn had no assistant closing message, and supplements, corrections, and follow-up questions were all hard-stopped as "another matter" — the model never got a chance to handle them according to the nature of the interjection.

On 2026-12-16 the user decided not to keep this optional capability, and v0.5.0 removes the entire implementation and the three config keys; even if an old config still contains those keys, `normalizeConfig` simply ignores them. The plugin does not move, delete, or repost user interjections, does not `reject`, does not end the turn directly, and does not classify keywords; all triage is handled by the model according to the contract once it sees the same-turn anchor. Under `returnPolicy: auto` the guard still appends its own `plugin:task-anchor` notice through the public `agent.steer()`; that is an independent soft reminder, not a rewrite of the user's message. The historical mechanism and the live evidence from 2026-11-15 are preserved in the 0.4.0 section of `CHANGELOG.md` and in the historical evidence in `docs/STATUS.md`.

### 7.6 Same-turn interjection anchor: written on arrival, visible in the same step, soft triage (revised 2026-12-16)

The goal is not to "let the plugin decide", but to **make the model see, in the very step that claims the interjection: which message interrupted it, what it was doing when the message arrived, and how it should now triage the interjection**. The old implementation had three breakpoints, all observed in real logs (§9):

- The old `remember()` wrote the snapshot only at `agent/pre-step`, while the prompt is assembled before that ⇒ the anchor was always one step late, and the model had already started the next batch of tool calls with the old instructions;
- An empty `openTodos()` meant `return null` ⇒ in long-session samples that wrote no todos, the plugin was completely silent;
- The anchor lived or died by `items ∩ openTodos()` ⇒ when the model rearranged the todos into a new list in the step after the interjection, the anchor was immediately cleared by `forget`.

The current mechanism:

- **Visible in the same step**: when `session/event` receives a user next-step splice, it records a snapshot in `liveSnapshots`, and the immediately following `systemPrompt.assemble` renders it. No DSH core change is needed, and the transcript is not polluted.
- **An anchor even without todos**: `items` may be empty, and `progress` is taken from the log (see §7). `anchorTextFor()` returns an empty string only when both `items` and `progress` are empty; the arrival snapshot's `seq` is the splice event number, so `session_event_read` can take you back to the work in flight before the interjection.
- **Freeze the baseline, append to history**: the second and later interjections in the same turn append `{seq, text}` to the `interjections` history and point the compatibility fields `interjection` / `seq` / `at` at the latest entry, while keeping the first `progress` and `items`; a single interjection still renders as `Message that interrupted it: "…" (session event #seq)`, and multiple interjections render as an itemized list under `Messages that interrupted it, oldest first:` (each with its own event number). The contract and same-turn anchor add arbitration for multiple interjections: a later explicit instruction overrides a conflicting earlier one; an amendment or constraint updates the affected items; independent requests are handled in arrival order or by dependency, without silently dropping earlier owed items; only an explicit cancellation or stop skips the corresponding item, and a cancellation also drops stale work that depended on it; once the valid requests are handled, the original task resumes. Deciding what kind of interjection it is remains the model's job; the program only presents the raw text and performs no structured classification.
- **Two headings for the same turn; across turns only open items count**: `activeTurnOf(events)` returns the turn that is genuinely still open (it becomes 0 upon `turn/end`, rather than continuing to return the old turn after the turn ends as `currentTurnOf` does). If they are equal ⇒ `## Interjection during this turn`, where `items` may be empty as long as there is `progress`; if not equal ⇒ `## Suspended work`, which requires at least one open suspended item (`items` non-empty), otherwise `forget` immediately.
- **Supplements and corrections need one visible acknowledgement sentence, used only when a same-turn anchor is present**: the contract and the same-turn anchor both state explicitly that if the interjection is supplementary information or a correction, first acknowledge it with one short visible reply (for example, "已收到补充信息：…" — "Additional information received: …"), then update the affected items in place and continue; only a cancellation rewrites the list to remove items; only an independent new task that genuinely replaces the current work stops the turn at this point, with one sentence stating what is parked and an answer to the new question first. This way, "handle each interjection according to its nature" remains the model's semantic judgement and does not need to be compressed into a program-readable classification signal. The contract now also opens with a Scope: **the interjection acknowledgement format may be used only when the same step still carries the same-turn interjection block (the block listing the interrupted work and the raw interjections); an ordinary user message that opens a new turn is answered directly in your normal voice and must never begin with "已收到补充信息：…"** — this fixes the 2026-12-16 live failure where the model misapplied the previous turn's interjection-acknowledgement format to an ordinary reply in a new turn. Scope does not spell out the literal heading of the same-turn interjection block, to avoid a new turn without an anchor mistaking that heading for an anchor that is present (this is also the criterion used by existing tests and probes).
- **Continue by default; stop only when an interruption is explicitly required or continuing would go wrong**: the contract and same-turn anchor add two readings — ① the interjection repeats or near-restates the instruction already being carried out: do not restart the task or end the turn; first tell the user briefly, "你这条指令重复了，我继续处理当前任务。" ("This instruction repeats the one in progress; I'll continue with the current task."), then continue the original task; ② an incidental question or small talk unrelated to the current work: answer it first, then return to the parked work in the same turn, and **do not end the turn merely because the question is unrelated to the current task**. Another new task or a change of topic also defaults to handling it first and then continuing the original task in the same turn; **only in two cases should the current work stop proactively: the interjection explicitly requires an interruption (stop, wait, cancel, or change the goal), or continuing the original work would conflict with the new message or produce a bad outcome (wrong target, unsafe or wasted changes, contradictory instructions)**. Only in those two cases should the turn stop here: say in one sentence what is suspended or dropped and why, leave the items for the next turn, and answer the new question first. The old same-turn anchor had only three readings — "supplement/correction, cancellation, another matter" — and classified incidental questions and unrelated small talk as "separate work → stop this turn now", so the turn ended after the temporary question was answered; it is now rewritten to the continue-by-default principle above, with the contract and anchor using the same categories.

It still does not rewrite user messages in the inbox, does not reject, and does not repost; `forceStop` and its keyword configuration have been removed entirely (§7.5). Under `returnPolicy: auto`, the only content the plugin actively appends to the conversation is its own notice sent through `agent.steer()`; nothing is appended under `wait` or `guard: false`. The risk is the inherent cost of a soft constraint: the model may read the hint and still ignore it — the user has explicitly ruled out turning this into a structured signal of the interjection's nature or a `tools/pre-execute` mandatory gate; if that is needed later, it should be discussed as a separate project.

Implementation: `activeTurnOf` / `inflightText` / `completedTodoContents` / `buildAnchorText` / `buildContractText` in `lib/policy.js`; `liveSnapshots`, the arrival listener, `buildSnapshot()`, `remember()`, `anchorTextFor()`, and the turn-boundary settlement at `turn-stopping` in `lib/index.js`.

### 7.7 First-run notice removed entirely (2026-12-16, v0.5.1)

0.4.1 introduced a one-off `## First run` notice: the plugin has no client UI (`inject = ['systemPrompt']`), so on the first start against a given `storeDir` it wrote `<storeDir>/first-run.json` and asked the model to spend a paragraph telling the user about the switches that change behaviour, including the experimental `forceStop` of that time.

After 0.5.0 removed hard stop, the notice only announced the defaults of `returnPolicy` / `onInterject` / `storeTtlDays`: they are already documented in the README config table, and each user's actual values are visible in the profile config. Yet on every fresh store it added a one-off explanation to the prompt and required an extra explanation from the model, with no enduring benefit proportionate to that cost. Reading the package version existed only to serve this notice, not as a host mechanism.

The user decided to remove the whole mechanism in 0.5.1: delete `buildFirstRunText()`, the `first-run.json` constant and read/write helpers, the first-run check in `apply()`, and the `package.json` manifest import and `version` export that existed only for the notice. Even the first start against a fresh store now renders only the normal contract, asks the model for no announcement, and writes no marker or empty directory; `saveSnapshot()` calls `mkdirSync(..., { recursive: true })` only when the first snapshot is actually saved. A legacy `first-run.json` left by an older version is no longer read or swept and is harmless. The version still has one source of truth, `package.json`, for npm and the CHANGELOG; runtime code neither hard-codes it nor needs to read it.

### 7.8 Layered coupling to todo (2026-12-16)

After removing the first-run notice, the relationship with todo needs to be stated accurately too: **the plugin is not tightly bound to a todo tool or to todo being enabled, but it has not completely detached from todo either.**

- **The same-turn arrival anchor does not depend on todo**: a snapshot always stores `progress` and `interjections`, while `items` may be empty. When the model has written no todos at all, the very step claiming an interjection can still render `## Interjection during this turn`; this was the central fix of 0.5.0, needs no todo tool call, and requires no extra host interface.
- **Cross-turn suspension and the turn-closing guard still depend on open todos**: a `progress`-only snapshot covers only its own turn and is cleared at `turn-stopping`; only a snapshot with still-open `items` renders as `## Suspended work` in the next turn. The `Open items:` line and the default `steer` reminder from `turn-stopping` are likewise derived from the latest `todo/write` events in the session log. With no recent open todos, neither appears.
- **It reads host log events, not the todo panel, and does not intercept todo tools**: the code only reads `todo/write` from `session.snapshotEvents()` (plus visible progress text from session events). It registers no todo tool, writes no list, and changes no status. The contract text still asks the model to keep the list honest when an interjection changes the plan, because that list is the sole authoritative record of what is still owed across turns.

Keeping this partial coupling is a deliberate trade-off: the same-turn anchor has to work even for sessions that write no todos, or it regresses to the first reason the old mechanism failed; a separate plugin-owned task ledger for cross-turn work would have to stay in sync with the user-visible todo panel and `todo/write`, adjudicate conflicts, and clean up after itself, adding a second state with its own drift surface. The current design makes "do not lose the anchor on this step" independent, and leaves "still owed across turns" to the host's existing todo log. Fully decoupling cross-turn suspension, `Open items`, and the turn-closing guard later would need its own design for a durable work-state source and retirement rules, and should not be treated as already delivered.

## 8. A real silent failure (0.2.2-rc.3)
After the guard shipped, a real interjection produced no steer, and the log had no `steered a reminder` either. The root cause was not an event name but that the plugin read `agent.session.events`:

- `Session` at `dsh-session/src/index.ts:555` has only `private log`, not `events`; the public accessor is `snapshotEvents()` (`:759-768`).
- So `openTodos(undefined)` threw at `events.length`, was swallowed by turn-stopping's `catch` into a single debug log line ⇒ the guard stayed silent and did not nudge.
- Secondary problem: a real `assistant/message` has the data shape `{turn, step, message, usage, stream}`, with the message body at `data.message`; the old implementation read `event.data` ⇒ `content` was unavailable ⇒ `skipWhenAsking` never took effect.

Lesson: **catching everything in turn-stopping makes "the code is wrong" and "the conditions are not met" look identical**. Both places now leave greppable debug messages (`guard skipped` / `anchor skipped` / `observation skipped`).

## 9. 2026-12-16 regression: why the plugin was silent on long-session samples

Even with this plugin loaded, the user still felt the model "kept its head down and worked" after an interjection. The forensic conclusion from that day's session logs is not that the DSH event API was broken (`agent/pre-step`, `agent/turn-stopping`, `agent/inbox/spliced`, and `session/event` were all still present in 0.3.0-rc.3); rather, three premises of the old mechanism failed at the same time:

1. **The model no longer maintains todos**: `session sample A` had no `todo/write` at all; none of its three real interjections (#393 / #427 / #633) triggered an anchor — `remember()` returned null. `session sample B` likewise had zero `todo/write` entries, and real interjections #230 / #274 / #280 also got no anchor.
2. **Rewriting the todos made the anchor vanish**: `session sample C` (an actual run on rc.2) received interjection #1426 at turn 8 step 7; the old code waited until step 9 pre-step to write the snapshot, but the model replaced 5 todo items with 2 new ones in step 9 (#1442), so the intersection at step 10 assembly was empty ⇒ `forget()`. From then on the prompt had no anchor, and the model kept going for 150+ steps before producing its first paragraph of text.
3. **The anchor was one step late**: even when todos existed, the prompt was assembled before pre-step, so the step that claimed the interjection could not see the anchor; the same-turn hint appeared only in later steps, by which time the model had usually already issued its next batch of tool calls.

Also, in the real 0.3.0-rc.3 pipeline, the splice happens while the previous step's tools are still executing (for example `session sample C`: #1421 splice → #1423 step end → #1424 claim remove → #1425 step start → #1426 user/message). Therefore a `session/event` listener on `agent/inbox/spliced` can obtain the complete interjection before prompt assembly, without waiting for pre-step. The three changes in the current working tree (arrival snapshot, `progress` fallback / turn-boundary settlement, acknowledge supplements first) address points 1–3 above; verified by replaying real logs: in `session sample C`, the step 8 immediately following #1421 renders `## Interjection during this turn` (with the 5 original items and the progress), and `session sample B`'s #230 / #274 and `session sample A`'s #386 / #421 / #623 likewise each render a same-turn anchor in the next step even with no todos. **This is still replay, not live verification**; DSH must be restarted to load `lib/**`, after which whether the model acknowledges first and then continues under the new contract must be confirmed in a real long-session interjection.
