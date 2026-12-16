/**
 * task-anchor — keep the running task anchored when a mid-turn user message arrives.
 *
 * Two mechanisms, both outside `packages/core` (no fork, no patch):
 *
 *  1. A system-prompt section states the contract: a mid-turn user message is a
 *     new input, not automatically a replacement for the task in progress.
 *     DSH deliberately projects injected content verbatim so the producer owns
 *     framing (see the 2026-07-20 "unwrap injected content envelopes" note), so
 *     the section is the sanctioned place for exactly this kind of rule.
 *
 *     The same section also carries the suspended-work anchor: a plan recorded
 *     at the moment of the interjection and rendered back on every later
 *     assembly, so a compaction cannot erase what is still owed.
 *
 *  2. A guard on `agent/turn-stopping`: when a turn that received a mid-turn
 *     message (or is handing over to a queued one) ends with unfinished todos,
 *     steer one notice back into the turn. The turn then runs another step and
 *     the model must either finish the work or account for what it dropped.
 *
 * DSH gives plugins no "ephemeral message" channel: a pre-step injection becomes
 * a durable `user/message`. That is why the contract lives in the prompt rather
 * than next to the interjection, and why the guard fires only on failure.
 *
 * @module dsh-task-anchor
 */

import { randomUUID } from 'node:crypto'
import {
  activeTurnOf,
  buildAnchorText,
  buildContractText,
  buildFirstRunText,
  buildNoticeText,
  buildOpenItemsText,
  completedTodoContents,
  detectInterjection,
  endsWithQuestion,
  inflightText,
  interjectionText,
  isUserMessage,
  lastAssistantText,
  normalizeConfig,
  openTodos,
  turnStartSeq,
} from './policy.js'
import { firstRunSeen, loadSnapshot, markFirstRun, pruneSnapshots, removeSnapshot, resolveStoreDir, saveSnapshot, SNAPSHOT_VERSION } from './store.js'
/** Read from `package.json` itself, so the first-run note can never state a stale version. */
import manifest from '../package.json' with { type: 'json' }

/** Cordis plugin id: must equal the patch entry's `id` (the package name keeps its `dsh-` prefix). */
export const name = 'task-anchor'

/** The prompt service must exist before the contract can be registered. */
export const inject = ['systemPrompt']

/** Producer-owned source tag — format v4 rejects the legacy `{kind:'plugin',plugin}` shape. */
const NOTICE_SOURCE_KIND = 'plugin:task-anchor'

/** Prompt order: right after plan policy (500), before team policy (600). */
const SECTION_ORDER = 540

const SECTION_NAME = 'task-anchor:contract'

const PLUGIN_VERSION = manifest.version

/** The version stated in the first-run note; exported so a test can pin the wiring. */
export { PLUGIN_VERSION as version }

/**
 * Per-agent bookkeeping. Weak so a disposed agent's state goes with it.
 * `snapshot` is the suspended plan; `snapshotRead` marks that the on-disk copy
 * was already consulted (a missing file must not cost a stat per assembly).
 * @type {WeakMap<object, {steeringTurns: Set<number>, nudgedTurns: Set<number>, nudges: number, snapshot: object|null, snapshotRead: boolean}>}
 */
const states = new WeakMap()

/**
 * @param agent - the agent whose turn is running.
 * @returns its mutable bookkeeping.
 */
function stateFor(agent) {
  let state = states.get(agent)
  if (state === undefined) {
    state = { steeringTurns: new Set(), nudgedTurns: new Set(), nudges: 0, snapshot: null, snapshotRead: false }
    states.set(agent, state)
  }
  return state
}

/**
 * Add one arrival batch to a snapshot's in-turn interjection history, keeping
 * the frozen work baseline (`items` / `progress`) untouched. The legacy
 * `interjection` field stays the latest text so old readers keep working.
 * @param snapshot - the existing snapshot.
 * @param entry - `{seq, text}` for the newly arrived user message batch.
 * @returns the updated snapshot.
 */
function withInterjection(snapshot, entry) {
  const history = Array.isArray(snapshot.interjections)
    ? snapshot.interjections.slice()
    : (typeof snapshot.interjection === 'string' && snapshot.interjection !== ''
        ? [{ seq: Number.isFinite(snapshot.seq) ? snapshot.seq : 0, text: snapshot.interjection }]
        : [])
  const last = history[history.length - 1]
  if (!last || last.seq !== entry.seq || last.text !== entry.text) history.push(entry)
  return {
    ...snapshot,
    seq: entry.seq,
    at: new Date().toISOString(),
    interjection: entry.text,
    interjections: history,
    stoppedAt: '',
  }
}

/**
 * Whether the claimed batch is already represented at the tail of the
 * snapshot's interjection history. A batch of several messages is joined with
 * " / " by `interjectionText`, so accumulate from the tail both ways.
 * @param snapshot - the existing snapshot.
 * @param batchText - `interjectionText(payload.messages)`.
 * @returns true when the tail entries already spell this batch.
 */
function batchRecorded(snapshot, batchText) {
  if (batchText === '') return true
  const history = Array.isArray(snapshot?.interjections) ? snapshot.interjections : []
  let joined = ''
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const text = typeof history[index]?.text === 'string' ? history[index].text : ''
    joined = joined === '' ? text : `${text} / ${joined}`
    if (joined === batchText) return true
  }
  return false
}

/**
 * One user-role notice message, shaped exactly like `createUserMessage` output
 * (the `@deepseek-ai/dsh-llm` helper is not available to a dependency-free plugin).
 * @param text - notice body.
 * @param summary - folded title shown by the conversation surface.
 * @returns a complete, frozen-compatible user message.
 */
function noticeMessage(text, summary) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: NOTICE_SOURCE_KIND,
      form: 'notice',
      summary: summary.length <= 80 ? summary : `${summary.slice(0, 79)}…`,
    },
  }
}

/**
 * Mount the plugin.
 * @param ctx - the Cordis context handed to a profile bundle.
 * @param config - the `config:` block from `cordis.patch.yml`.
 */
export function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config)
  if (!cfg.enabled) {
    ctx.logger?.info?.('task-anchor: disabled by config')
    return
  }

  const storeDir = resolveStoreDir(cfg.storeDir)
  const recording = cfg.onInterject === 'triage'
  /**
   * Snapshots recorded when the message enters the inbox, before the next
   * prompt assembly. Keyed by session id so the prompt section can see them
   * even before `agent/pre-step` has run for that step.
   * @type {Map<string, object>}
   */
  const liveSnapshots = new Map()

  /** @param agent - the agent. @returns its session id, or ''. */
  function sessionIdOf(agent) {
    const id = agent?.session?.id
    return typeof id === 'string' ? id : ''
  }

  /** @param value - arbitrary progress text. @returns a one-line, bounded copy. */
  function clipProgress(value) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim()
    return text.length <= 240 ? text : `${text.slice(0, 239)}…`
  }

  /**
   * Put a snapshot in memory (and optionally the agent's state) so the very
   * next prompt assembly sees it.
   * @param agent - the agent, when known.
   * @param sessionId - the session id.
   * @param snapshot - the snapshot to cache.
   */
  function cacheSnapshot(agent, sessionId, snapshot) {
    if (agent !== undefined) {
      const state = stateFor(agent)
      state.snapshot = snapshot
      state.snapshotRead = true
    }
    if (sessionId !== '') liveSnapshots.set(sessionId, snapshot)
  }

  /**
   * Write a snapshot and sweep old orphans. An unwritable store must never break
   * the turn; the in-memory copy still serves this process.
   * @param sessionId - the session id.
   * @param snapshot - the snapshot to persist.
   */
  function persistSnapshot(sessionId, snapshot) {
    try {
      saveSnapshot(storeDir, sessionId, snapshot)
      const pruned = pruneSnapshots(storeDir, { keepSessionId: sessionId, ttlDays: cfg.storeTtlDays })
      if (pruned > 0) ctx.logger?.debug?.('task-anchor: pruned %d stale snapshot(s)', pruned)
    } catch (error) {
      ctx.logger?.debug?.('task-anchor: snapshot skipped: %s', String(error?.message ?? error))
    }
  }

  /**
   * Build a snapshot from the log. Both the todo list and the visible progress
   * are optional: a session without todos still has work in flight.
   * @param sessionId - the session id.
   * @param events - the session log at the moment of the interjection.
   * @param seed - `turn`, `seq`, and `interjection` text.
   * @returns the snapshot, or null when there is nothing to anchor.
   */
  function buildSnapshot(sessionId, events, seed) {
    const items = openTodos(events, { maxStaleTurns: Infinity })
      .map(todo => todo.content.trim())
      .filter(item => item !== '')
    const progress = clipProgress(inflightText(events, seed.turn))
    if (items.length === 0 && progress === '') return null
    return {
      version: SNAPSHOT_VERSION,
      session: sessionId,
      turn: seed.turn,
      seq: seed.seq,
      at: new Date().toISOString(),
      interjection: seed.interjection,
      interjections: [{ seq: seed.seq, text: seed.interjection }],
      items,
      progress,
      stoppedAt: '',
    }
  }

  /**
   * The durable copy of the suspended plan, read once per agent (a missing file
   * must not cost a stat on every assembly).
   * @param agent - the agent being assembled.
   * @returns the snapshot, or null.
   */
  function snapshotFor(agent) {
    const sessionId = sessionIdOf(agent)
    const state = stateFor(agent)
    if (sessionId !== '' && liveSnapshots.has(sessionId)) {
      state.snapshot = liveSnapshots.get(sessionId)
      state.snapshotRead = true
      return state.snapshot
    }
    if (!state.snapshotRead) {
      state.snapshotRead = true
      state.snapshot = loadSnapshot(storeDir, sessionId)
      if (state.snapshot !== null && sessionId !== '') liveSnapshots.set(sessionId, state.snapshot)
    }
    return state.snapshot
  }

  /**
   * Drop the anchor: the plan is empty, stale, or explicitly cancelled.
   * @param agent - the agent whose anchor goes away.
   */
  function forget(agent) {
    const state = stateFor(agent)
    const sessionId = sessionIdOf(agent)
    state.snapshot = null
    state.snapshotRead = true
    if (sessionId !== '') liveSnapshots.delete(sessionId)
    removeSnapshot(storeDir, agent?.session?.id)
  }

  /**
   * Persist the plan at the moment an interjection is detected.
   * @param agent - the interrupted agent.
   * @param payload - the `agent/pre-step` payload.
   * @returns the written snapshot.
   */
  function remember(agent, payload) {
    const events = agent?.session?.snapshotEvents?.() ?? []
    const sessionId = sessionIdOf(agent)
    const interjection = interjectionText(payload.messages)
    // The `session/event` hook normally recorded this when the message entered
    // the inbox. Reuse that arrival-time baseline for the rest of the turn
    // rather than overwriting it with a later log position or assistant text;
    // keep this path as a fallback for hosts that do not emit the splice event
    // before assembly.
    const existing = snapshotFor(agent)
    if (
      existing !== null
      && existing.turn === payload.turn
      && Number.isFinite(existing.seq)
      && existing.seq >= turnStartSeq(events, payload.turn)
    ) {
      // Hosts that emit `agent/inbox/spliced` have already appended this batch.
      // Without that event, append the newly claimed batch here as a fallback.
      if (!batchRecorded(existing, interjection)) {
        const seq = events.length === 0 ? 0 : events[events.length - 1].seq
        const updated = withInterjection(existing, { seq, text: interjection })
        cacheSnapshot(agent, sessionId, updated)
        persistSnapshot(sessionId, updated)
        return updated
      }
      return existing
    }
    const seq = events.length === 0 ? 0 : events[events.length - 1].seq
    const snapshot = buildSnapshot(sessionId, events, { turn: payload.turn, seq, interjection })
    if (snapshot === null) return null
    cacheSnapshot(agent, sessionId, snapshot)
    persistSnapshot(sessionId, snapshot)
    return snapshot
  }

  if (recording) {
    // The prompt is assembled before `agent/pre-step` fires, so recording the
    // interjection only there makes the anchor appear one model step late —
    // after the model has often already started its next tool batch. The inbox
    // splice event is emitted when the message is queued, while the previous
    // step is still running; recording there lets the very step that claims the
    // message already carry `## Interjection during this turn`.
    ctx.on('session/event', (session, event) => {
      try {
        if (event?.type !== 'agent/inbox/spliced') return
        const data = event.data ?? {}
        if (data.target !== 'next-step') return
        const inserted = Array.isArray(data.inserted) ? data.inserted.filter(isUserMessage) : []
        if (inserted.length === 0) return
        const sessionId = typeof session?.id === 'string' ? session.id : ''
        if (sessionId === '') return
        const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
        // Only a message arriving while a turn is open is an interjection;
        // steering sent to an idle agent belongs to the next opener.
        const turn = activeTurnOf(events)
        if (turn === 0) return
        const seq = Number.isFinite(event.seq)
          ? event.seq
          : (events.length === 0 ? 0 : events[events.length - 1].seq)
        const interjection = interjectionText(inserted)
        // The first interjection freezes what was in flight. A later one in the
        // same turn appends to the ordered interjection history without changing
        // that baseline: the model's answer to an earlier interjection is not
        // the work that was interrupted.
        const existing = liveSnapshots.get(sessionId)
        if (
          existing != null
          && existing.turn === turn
          && Array.isArray(existing.items)
          && typeof existing.progress === 'string'
        ) {
          const updated = withInterjection(existing, { seq, text: interjection })
          cacheSnapshot(undefined, sessionId, updated)
          persistSnapshot(sessionId, updated)
          ctx.logger?.debug?.('task-anchor: appended interjection on arrival (turn %d, seq %d)', turn, seq)
          return
        }
        const snapshot = buildSnapshot(sessionId, events, {
          turn,
          seq,
          interjection,
        })
        if (snapshot === null) return
        cacheSnapshot(undefined, sessionId, snapshot)
        persistSnapshot(sessionId, snapshot)
        ctx.logger?.debug?.('task-anchor: recorded interjection on arrival (turn %d, seq %d)', turn, seq)
      } catch (error) {
        // Observation must stay silent on failure; pre-step remains the fallback.
        ctx.logger?.debug?.('task-anchor: arrival snapshot skipped: %s', String(error?.message ?? error))
      }
    })
  }

  /**
   * The "Suspended work" block for one agent, or '' when nothing is suspended.
   * Derived from the log, never from this step's payload: the prompt is
   * assembled before `agent/pre-step` runs (agent.ts:300 vs :302).
   * @param agent - the agent being assembled.
   * @returns the prompt block.
   */
  function anchorTextFor(agent) {
    try {
      if (typeof agent?.session?.snapshotEvents !== 'function') return ''
      const snapshot = snapshotFor(agent)
      if (snapshot === null) return ''
      const events = agent.session.snapshotEvents()
      const suspended = Array.isArray(snapshot.items) ? snapshot.items : []
      const completed = new Set(completedTodoContents(events))
      // Explicit completion is a positive signal: every suspended item is done.
      if (suspended.length > 0 && suspended.every(item => completed.has(item))) {
        forget(agent)
        return ''
      }
      // Age alone never expires an open plan. A rewrite is not treated as
      // cancellation here anymore; the snapshot survives the turn and only the
      // turn boundary decides whether any of it is still owed.
      const open = new Set(
        openTodos(events, { maxStaleTurns: Infinity }).map(todo => todo.content.trim()),
      )
      const sameTurn = activeTurnOf(events) === snapshot.turn
      const items = sameTurn
        // While the turn is still running, keep the items as they were when the
        // message arrived even if the model has already rewritten its todo list.
        ? suspended.filter(item => !completed.has(item))
        // A later turn lists only what is still open in the current plan.
        : suspended.filter(item => open.has(item))
      const progress = typeof snapshot.progress === 'string' ? snapshot.progress : ''
      // A progress-only snapshot is an in-turn aid. Only open todo items can
      // make work durably owed into a later turn.
      if (!sameTurn && items.length === 0) {
        forget(agent)
        return ''
      }
      if (items.length === 0 && progress === '') {
        // Nothing describes the work anymore; an empty anchor is just noise.
        forget(agent)
        return ''
      }
      return buildAnchorText({
        items,
        progress,
        interjection: snapshot.interjection,
        interjections: snapshot.interjections,
        stoppedAt: snapshot.stoppedAt,
        seq: snapshot.seq,
        // Same turn means the model is still inside the interrupted turn: this
        // is the moment to decide what the message was, not a later reminder.
        sameTurn,
        maxItems: cfg.maxNoticeItems,
      })
    } catch (error) {
      ctx.logger?.debug?.('task-anchor: anchor skipped: %s', String(error?.message ?? error))
      return ''
    }
  }

  /**
   * The one-line "Open items" reminder for a plan with no suspension block.
   *
   * The todo panel only lives while its turn is on screen; the log outlives it.
   * Rendering the open items here keeps what the plan still owes visible to the
   * model on every assembly, at a cost of one short line. No age cutoff on
   * purpose: the todo list is the user-facing truth, so an item stays listed
   * until the model rewrites the list without it.
   *
   * @param agent - the agent being assembled.
   * @returns the line, or '' when nothing is open.
   */
  function openItemsTextFor(agent) {
    try {
      if (typeof agent?.session?.snapshotEvents !== 'function') return ''
      const items = openTodos(agent.session.snapshotEvents(), { maxStaleTurns: Infinity })
        .map(todo => todo.content)
      return buildOpenItemsText({ items, maxItems: cfg.maxNoticeItems })
    } catch (error) {
      ctx.logger?.debug?.('task-anchor: open items skipped: %s', String(error?.message ?? error))
      return ''
    }
  }

  if (cfg.contract) {
    const contract = buildContractText({ returnPolicy: cfg.returnPolicy })
    // First start against this store: tell the user what the switches are, once.
    // A marker file keeps it to one run even though every start is a fresh
    // process; an unwritable store only means the note comes back, never a crash.
    const firstRun = !firstRunSeen(storeDir)
    if (firstRun) {
      markFirstRun(storeDir, { version: PLUGIN_VERSION, at: new Date().toISOString() })
    }
    const firstRunText = firstRun
      ? buildFirstRunText({
          version: PLUGIN_VERSION,
          returnPolicy: cfg.returnPolicy,
          onInterject: cfg.onInterject,
          storeTtlDays: cfg.storeTtlDays,
        })
      : ''
    const base = firstRunText === '' ? contract : `${contract}\n\n${firstRunText}`
    ctx.effect(
      () => ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: SECTION_ORDER,
        // One section, three shapes: contract only in the steady state; the
        // suspension block while work is actually set aside; the shorter open
        // items line otherwise (never both — the block already lists its items).
        text: recording
          ? (context) => {
              const anchor = anchorTextFor(context?.agent)
              if (anchor !== '') return `${base}\n\n${anchor}`
              const openItems = openItemsTextFor(context?.agent)
              return openItems === '' ? base : `${base}\n\n${openItems}`
            }
          : base,
      }),
      'task-anchor: contract section',
    )
  }

  // The batch is claimed before this handler runs; this plugin only observes it.
  // It never parks or rejects messages, so the model always sees the interjection
  // in the turn it landed in.
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    try {
      if (!detectInterjection(payload)) return decision
      if (recording) remember(payload.agent, payload)
      if (cfg.guard) stateFor(payload.agent).steeringTurns.add(payload.turn)
      ctx.logger?.debug?.('task-anchor: mid-turn user message observed (turn %d, step %d)', payload.turn, payload.step)
    } catch (error) {
      ctx.logger?.debug?.('task-anchor: observation skipped: %s', String(error?.message ?? error))
    }
    return decision
  })

  ctx.on('agent/turn-stopping', async (payload) => {
    try {
      const agent = payload.agent
      const state = stateFor(agent)
      const events = agent.session.snapshotEvents()

      // Anchor maintenance runs even with the guard off: the stop point is
      // worth recording on its own, and cancelling must delete the file.
      const snapshot = recording ? snapshotFor(agent) : null
      if (snapshot !== null) {
        if (snapshot.turn === payload.turn && snapshot.stoppedAt === '') {
          const stoppedAt = lastAssistantText(events, turnStartSeq(events, payload.turn))
          if (stoppedAt !== '') {
            snapshot.stoppedAt = stoppedAt
            try {
              saveSnapshot(storeDir, agent.session?.id, snapshot)
            } catch (error) {
              // Same contract as above: an unwritable store never breaks a turn.
              ctx.logger?.debug?.('task-anchor: stop point not persisted: %s', String(error?.message ?? error))
            }
          }
        }
        // Settlement is judged at the turn boundary, not on every todo rewrite:
        // while the turn was running the anchor stayed visible even if the model
        // reorganised its list. Now the turn is ending, so decide what survived.
        const open = new Set(
          openTodos(events, { maxStaleTurns: Infinity }).map(todo => todo.content.trim()),
        )
        const suspended = Array.isArray(snapshot.items) ? snapshot.items : []
        const completed = new Set(completedTodoContents(events))
        const stillOpen = suspended.filter(item => open.has(item)).length
        const allCompleted = suspended.length > 0 && suspended.every(item => completed.has(item))
        if (allCompleted) {
          // Every suspended item was explicitly marked completed: the work is done.
          forget(agent)
        } else if (suspended.length === 0) {
          // A progress-only snapshot is an in-turn aid, not a durable debt:
          // without open todo items it must not leak as "Suspended work" into
          // the next turn.
          forget(agent)
        } else if (stillOpen === 0) {
          // Rewritten away or completed in part: no longer any open suspended
          // item. The turn is over, so there is nothing left to anchor.
          forget(agent)
        }
      }

      if (!cfg.guard) return
      // `wait` keeps the record but leaves the turn alone: the user asked for a
      // stop, and the next prompt will remind the model what is still owed.
      if (cfg.returnPolicy === 'wait') return
      if (payload.signal?.aborted) return
      if (state.nudgedTurns.has(payload.turn)) return
      if (state.nudges >= cfg.maxNudgesPerSession) return

      const steering = state.steeringTurns.has(payload.turn)
      const queued = cfg.triggerQueued && agent.inbox.nextTurn.length > 0
      if (!steering && !queued) return

      const items = openTodos(events, { maxStaleTurns: cfg.maxStaleTurns })
        .map(todo => todo.content.trim())
      if (items.length === 0) return
      // Stopping to ask the user is a legitimate reason to end with open work.
      if (cfg.skipWhenAsking && endsWithQuestion(lastAssistantText(events, turnStartSeq(events, payload.turn)))) return

      const text = buildNoticeText({
        items,
        reason: steering ? 'interjection' : 'queued',
        maxItems: cfg.maxNoticeItems,
      })
      if (text === '') return

      state.nudgedTurns.add(payload.turn)
      state.nudges += 1
      agent.steer(noticeMessage(text, `task-anchor: ${items.length} open item(s) — 继续或说明留下了什么`))
      ctx.logger?.info?.(
        'task-anchor: steered a reminder into turn %d (%s, %d open item(s))',
        payload.turn,
        steering ? 'interjection' : 'queued-next-turn',
        items.length,
      )
    } catch (error) {
      // A throwing turn-stopping listener would fail the turn boundary; staying
      // silent is strictly better than breaking the user's conversation.
      ctx.logger?.debug?.('task-anchor: guard skipped: %s', String(error?.message ?? error))
    }
  })
}
