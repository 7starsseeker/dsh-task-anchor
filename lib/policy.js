/**
 * task-anchor policy — every decision this plugin makes, with no Cordis in sight.
 *
 * The adapter (`lib/index.js`) only wires these functions to DSH hooks. Keeping
 * the judgement here means it can be replayed offline against a session log
 * (tests, incident review) without booting a harness.
 *
 * Facts this module relies on (DSH 0.2.2-rc.3):
 *  - `Inbox.claim()` takes *all* `next-step` messages and then one `next-turn`
 *    message, so a mid-turn user message only shows up in a pre-step batch with
 *    `step > 1`. A queued message is claimed at step 1 of the *next* turn.
 *  - Controller-delivered user messages carry `source.kind === 'user'`; plugin
 *    notices carry `plugin:<id>`. That is the only reliable origin tag.
 *  - `todo/write` events persist the whole list every call; the client
 *    projection is cleared on `turn/start` but the log is not.
 *
 * @module dsh-task-anchor/policy
 */

/** Statuses that mean "planned work is still open". */
const UNFINISHED = new Set(['pending', 'in_progress'])

/** How many finished turns a `todo/write` stays relevant for. */
const DEFAULT_MAX_STALE_TURNS = 3

/**
 * Whether a message was delivered by the session controller on the user's behalf.
 * Plugin notices (`plugin:<id>`) and runtime-context snapshots are excluded on purpose.
 * @param message - a message from an `agent/pre-step` batch.
 * @returns true for a controller-delivered user message.
 */
export function isUserMessage(message) {
  return message?.role === 'user' && message?.source?.kind === 'user'
}

/**
 * All text parts of a message, joined into one line.
 * @param message - an inbox message.
 * @returns the visible text, or '' when the message carries none.
 */
export function textOf(message) {
  const parts = Array.isArray(message?.content) ? message.content : []
  return parts
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text.trim())
    .filter(text => text !== '')
    .join(' ')
}

/**
 * The user text that interrupted a turn, for the persisted anchor.
 * @param messages - the claimed `agent/pre-step` batch.
 * @returns one line combining every user message in the batch.
 */
export function interjectionText(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter(isUserMessage)
    .map(textOf)
    .filter(text => text !== '')
    .join(' / ')
}


/**
 * Whether this step batch contains a message the user sent while work was in progress.
 * Step 1 batches can also contain a steering message (sent before the first model
 * call), so this deliberately under-reports rather than mislabels an opener.
 * @param payload - an `agent/pre-step` payload (`messages`, `step`).
 * @returns true when at least one next-step user message was claimed.
 */
export function detectInterjection(payload) {
  if (!payload || !Array.isArray(payload.messages)) return false
  if (!(Number(payload.step) > 1)) return false
  return payload.messages.some(isUserMessage)
}

/**
 * Last non-empty text part of an assistant message.
 * @param message - an `assistant/message` event payload.
 * @returns trimmed text, or '' when the message carries no text (tool-call-only).
 */
export function assistantText(message) {
  const parts = Array.isArray(message?.content) ? message.content : []
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '') {
      return part.text.trim()
    }
  }
  return ''
}

/**
 * Whether the turn ended by asking the user something, in which case stopping is
 * legitimate and a nudge would be noise.
 * @param text - the final assistant text of the turn.
 * @returns true when the text ends with a question mark (ASCII or full-width).
 */
export function endsWithQuestion(text) {
  return /[?？]["'”’」』）)]?\s*$/.test(String(text ?? '').trim())
}

/**
 * Locate the start of a turn.
 * @param events - the session log.
 * @param turn - the turn number.
 * @returns the `seq` of that turn's `turn/start`, or 0 when absent.
 */
export function turnStartSeq(events, turn) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start' && event.data?.turn === turn) return event.seq
  }
  return 0
}

/**
 * The turn the log is currently inside, from the last `turn/start`.
 *
 * The prompt section is assembled once per step, so "is this interjection
 * happening in the turn I am running right now?" has to be answered from the
 * log, not from a flag the plugin keeps — a restart or a fork would clear one.
 * @param events - the session log.
 * @returns the turn number, or 0 when no turn has started.
 */
export function currentTurnOf(events) {
  if (!Array.isArray(events)) return 0
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start' && Number.isFinite(event.data?.turn)) return event.data.turn
  }
  return 0
}

/**
 * The turn that is actually open right now: a `turn/start` with no later
 * `turn/end`. Unlike `currentTurnOf`, this does not keep returning the last
 * turn after it has ended, so an interjection recorded in turn N stops being
 * a "this turn" decision as soon as turn N closes.
 * @param events - the session log.
 * @returns the open turn number, or 0 when the agent is between turns.
 */
export function activeTurnOf(events) {
  if (!Array.isArray(events)) return 0
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/end') return 0
    if (event?.type === 'turn/start' && Number.isFinite(event.data?.turn)) return event.data.turn
  }
  return 0
}

/**
 * The last assistant text produced since a log position.
 * @param events - the session log.
 * @param sinceSeq - inclusive lower bound; 0 means "anywhere".
 * @returns the final assistant text, or ''.
 */
export function lastAssistantText(events, sinceSeq = 0) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (!event || event.seq < sinceSeq) return ''
    if (event.type !== 'assistant/message') continue
    // Real events carry the message under `data.message`; tests and older
    // producers may inline the content at `data`.
    const text = assistantText(event.data?.message ?? event.data)
    if (text !== '') return text
  }
  return ''
}

/**
 * What was visibly in flight in a turn, usable even when the model kept no todo
 * list: the latest assistant progress text, or the user request that opened
 * the turn. The todo list is optional; the work itself is not.
 * @param events - the session log.
 * @param turn - the turn to describe; defaults to the currently open turn.
 * @returns the progress text, or '' when the log holds nothing about that turn.
 */
export function inflightText(events, turn) {
  if (!Array.isArray(events)) return ''
  const active = Number.isFinite(turn) ? turn : activeTurnOf(events)
  if (!(active > 0)) return ''
  const sinceSeq = turnStartSeq(events, active)
  const assistant = lastAssistantText(events, sinceSeq)
  if (assistant !== '') return assistant
  for (const event of events) {
    if (!event || event.seq <= sinceSeq || event.type !== 'user/message') continue
    // Real events carry the message under `data.message`; older producers inline it.
    const message = event.data?.message ?? event.data
    if (!isUserMessage(message)) continue
    const text = textOf(message)
    if (text !== '') return text
  }
  return ''
}

/**
 * Number of turns that started after a log position.
 * @param events - the session log.
 * @param seq - the position.
 * @returns count of `turn/start` events with a greater `seq`.
 */
export function turnsAfter(events, seq) {
  let count = 0
  for (const event of events) {
    if (event?.type === 'turn/start' && event.seq > seq) count += 1
  }
  return count
}

/**
 * The most recent todo list, without trusting it beyond a few turns.
 * A list written in an earlier turn is still the plan the agent is following,
 * but a list from ten turns ago is stale context rather than an open plan.
 * @param events - the session log.
 * @param options - `maxStaleTurns` bounds how many later turns keep it relevant.
 * @returns the recorded todos, or [] when there is no fresh list.
 */
export function openTodos(events, options = {}) {
  // `Infinity` means "age does not matter": the suspended-work anchor uses it,
  // because that plan must survive quiet turns until its items are closed or
  // rewritten — that is the whole point of writing it to disk.
  const maxStaleTurns = options.maxStaleTurns === Infinity
    ? Infinity
    : Number.isFinite(options.maxStaleTurns)
      ? options.maxStaleTurns
      : DEFAULT_MAX_STALE_TURNS
  let write
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === 'todo/write') {
      write = events[index]
      break
    }
  }
  if (write === undefined) return []
  if (turnsAfter(events, write.seq) > maxStaleTurns) return []
  const todos = Array.isArray(write.data?.todos) ? write.data.todos : []
  return todos.filter(todo =>
    todo
    && UNFINISHED.has(todo.status)
    && typeof todo.content === 'string'
    && todo.content.trim() !== '',
  )
}

/**
 * Contents the latest todo list marks as explicitly completed.
 * A completed item is a positive signal that its work is finished; an item
 * that merely disappeared from a rewritten list is not (that may just be the
 * model reorganising its plan).
 * @param events - the session log.
 * @returns trimmed contents of completed todos in the latest `todo/write`.
 */
export function completedTodoContents(events) {
  if (!Array.isArray(events)) return []
  let write
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === 'todo/write') {
      write = events[index]
      break
    }
  }
  const todos = Array.isArray(write?.data?.todos) ? write.data.todos : []
  return todos
    .filter(todo =>
      todo
      && todo.status === 'completed'
      && typeof todo.content === 'string'
      && todo.content.trim() !== '',
    )
    .map(todo => todo.content.trim())
}

/**
 * Render the model-facing contract. Present in every request while enabled, so
 * it is written as prose the model can apply, not as a special tag it has to learn.
 * @returns the prompt section body.
 */
export function buildContractText(options = {}) {
  return [
    '## Mid-turn user messages',
    '',
    '**Scope — read this first:** only a message that arrives while a turn is already running is a mid-turn interjection. Use the interjection acknowledgement format below only when this step also contains the same-turn interjection block (the block that lists the interrupted work and the interrupting message or messages). A message that opens a new turn is a normal instruction: answer it directly in your normal voice, and never prefix such a reply with "已收到补充信息：…" or any other interjection-acknowledgement wording.',
    '',
    'A mid-turn message is a new input, not automatically a replacement for the task you are already carrying out. Before acting on it, relate it to the work in progress. When the interjection adds information or corrects your current step, first send one short visible acknowledgement in the conversation (for example "已收到补充信息：…"), then apply it and keep the current task running:',
    '',
    '- a duplicate of the instruction already being carried out (or a near-identical restatement) → do not restart and do not end the turn: tell the user briefly that their instruction repeats the one in progress (for example "你这条指令重复了，我继续处理当前任务。"), then keep doing the current task;',
    '- an added constraint or preference → acknowledge it first, then apply it and keep the current task;',
    '- a correction of the current step → acknowledge the correction first, then apply it and keep the current task;',
    '- a question about the work, or a quick unrelated aside → answer it, then continue the parked task in this turn; do not end the turn merely because the question is unrelated;',
    '- a separate new task or change of topic → handle what was asked, then resume the current task in the same turn; a new topic by itself is not a reason to stop the old work;',
    '- stop the current work early only when the interjection explicitly requires an interrupt (stop, wait, cancel, or change the goal), or when continuing the old work would conflict with the new message or cause a bad outcome (wrong target, unsafe or wasted changes, contradiction); when either is true, state in one line what is parked or dropped and why;',
    '- an explicit change or cancellation of the goal → follow the new goal, and state that the old task is dropped.',
    '',
    '### When several interjections arrive in one turn',
    '',
    'The same-turn block lists every interjection received in this turn, oldest first, with its session event number. Read their actual content together with the work in progress and decide the order yourself; there is no label or score to follow:',
    '',
    '- where a later explicit instruction conflicts with an earlier one, the later instruction overrides the earlier one;',
    '- a correction or added constraint belongs to its target item and must take effect before that item continues — it is not a separate queue item;',
    '- independent requests are handled in arrival order unless a dependency clearly sets a different order; an earlier request that is still owed is never silently dropped just because a newer one arrived;',
    '- skip an earlier task only when the user explicitly cancelled or stopped it; a cancellation also drops stale queued work that depends on the cancelled task;',
    '- after handling every still-valid request, resume the parked work unless the latest explicit instruction stopped or replaced it.',
    '',
    '### Recording what you suspended',
    '',
    'The todo list is the only state the plugin reads. Keep it honest when a message changes the plan:',
    '',
    '- cancellation → rewrite the list without the dropped items;',
    '- amendment → rewrite the affected item with the new constraint;',
    '- suspension → keep the open items and add the new work as its own item, then continue.',
    '',
    'A suspended plan is written to disk once, when the interjection is detected, and reappears in a later prompt as "Suspended work". Rewriting the list without those items means the work was cancelled; leaving them in means it is still owed.',
    '',
    '### After a cancellation',
    '',
    'Cancellation is silent from then on. Rewrite the list without the dropped items and stop referring to them: no "as you cancelled X" in later replies, no re-narrating the abandoned work in explanations, notes, or reports, and no farewell speech. Once the items are off the list, neither "Suspended work" nor "Open items" will mention them again — that is the signal that nothing is owed. If the user asks why it stopped, answer once and drop it again.',
    '',
    '### Answering a question you asked',
    '',
    'When the user replies to a question you asked — "yes", "go ahead", a choice from a list, an approval that unlocks the next step — that reply is a decision, not a fact to file away. Open a todo item naming the exact action, run it, and close the item only when your reply states what ran and what came back. Until then the answer is owed and the turn is not finished.',
    '',
    '### Keeping what you already found',
    '',
    'Evidence lives in the transcript, not in this prompt. Before you set work aside, anything that would be expensive to obtain again belongs in a file — a note, a draft — with the todo item pointing at it. Redoing one search is cheaper than maintaining a checkpoint; re-reading forty files is not. Write the conclusion, not the raw output.',
    '',
    '### Two tasks at once',
    '',
    'A step is sequential: there is no background run. If you deliver incrementally, say what is deferred; if you deliver once, say so before you start.',
    '',
    'You may hand one task to a subagent when all three hold: both tasks are substantial (roughly ten or more steps each), neither needs the other\'s output, and they touch disjoint files. `subagent_fork` inherits this conversation but cannot see the running turn; `subagent` starts from a fresh context. Record the handover in the todo list as "[external] <goal>".',
    '',
    'Otherwise finish one and then the other. Order: an explicit user order wins, then dependencies, then the shorter task, then the one closest to done.',
    '',
    'Never silently abandon unfinished work. If you stop early, say what remains and why. If you finish a turn with a plan still open, either continue it or account for it explicitly.',
    '',
    options.returnPolicy === 'wait'
      ? '### Waiting for the user\n\nThis profile runs in `wait` mode: handle the message that interrupted the work, report what you did, and **stop**. Leave the suspended plan in the todo list and do not pick it back up until the user asks for it. A later prompt will remind you what is still owed.'
      : '### Resuming suspended work\n\nThis profile runs in `auto` mode: when a turn is about to end with suspended work still open, a reminder is steered back into it. Finish the open items, or state plainly what remains — whether a task is dropped is the user\'s call, not yours.',
  ].join('\n')
}

/**
 * Render the guard notice steered back into a turn that is ending with open work.
 * @param input - `items` are todo contents; `reason` is `interjection` or `queued`.
 * @returns the message text, or '' when there is nothing to say.
 */
export function buildNoticeText(input) {
  const items = Array.isArray(input?.items) ? input.items : []
  if (items.length === 0) return ''
  const maxItems = Number.isFinite(input?.maxItems) ? Math.max(1, input.maxItems) : 5
  const shown = items.slice(0, maxItems)
  const lines = shown.map(item => `- ${item}`)
  const hidden = items.length - shown.length
  if (hidden > 0) lines.push(`- ...and ${hidden} more`)
  const cause = input.reason === 'queued'
    ? 'This turn is ending while a queued user message waits for the next turn'
    : 'This turn received a mid-turn user message and is ending'
  return [
    '[task-anchor]',
    `${cause}, with planned work still open:`,
    ...lines,
    '',
    'Before ending, either finish these items, or state plainly what remains and why you stopped. Do not silently drop them.',
  ].join('\n')
}

/**
 * Shorten a string for one-line inclusion in a prompt.
 * @param value - raw text.
 * @param max - maximum characters kept.
 * @returns trimmed text with an ellipsis when cut.
 */
function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(1, max - 1))}…`
}

/**
 * Render the "Suspended work" prompt section.
 *
 * Advisory on purpose: it says where work stopped and how to resume, but never
 * "resume now". A prompt section that orders the model to continue would be a
 * second, quieter hijack — the user may have cancelled the work minutes ago.
 *
 * @param input - `items` (open todo contents), `interjections` (`[{seq, text}]`,
 *   oldest first; `interjection` is the legacy single-message form), `stoppedAt`, `maxItems`.
 * @returns the section body, or '' when nothing is suspended.
 */
export function buildAnchorText(input) {
  const items = Array.isArray(input?.items) ? input.items : []
  const progress = clip(input?.progress, 200)
  if (items.length === 0 && progress === '') return ''
  const maxItems = Number.isFinite(input?.maxItems) ? Math.max(1, input.maxItems) : 5
  const shown = items.slice(0, maxItems)
  const sameTurn = input?.sameTurn === true
  const lines = sameTurn
    ? [
        '## Interjection during this turn',
        '',
        'A user message arrived while this turn was still running. The work that was in flight is not cancelled — it is parked here:',
        '',
      ]
    : [
        '## Suspended work',
        '',
        'A user message arrived mid-task and this plan was set aside rather than cancelled. It is still open:',
        '',
      ]
  lines.push(...shown.map(item => `- ${item}`))
  const hidden = items.length - shown.length
  if (hidden > 0) lines.push(`- ...and ${hidden} more`)
  if (progress !== '') lines.push('', `Work in flight when the message arrived: "${progress}"`)
  const interjections = normalizeInterjections(input)
  if (interjections.length === 1) {
    const only = interjections[0]
    const text = clip(only.text, 100)
    if (text !== '') {
      const where = Number.isFinite(only.seq) && only.seq > 0 ? ` (session event #${only.seq})` : ''
      lines.push('', `Message that interrupted it: "${text}"${where}`)
    }
  } else if (interjections.length > 1) {
    lines.push('', 'Messages that interrupted it, oldest first:')
    for (const entry of interjections) {
      const text = clip(entry.text, 160)
      if (text === '') continue
      const where = Number.isFinite(entry.seq) && entry.seq > 0 ? ` (session event #${entry.seq})` : ''
      lines.push(`- "${text}"${where}`)
    }
  }
  const stoppedAt = clip(input?.stoppedAt, 160)
  if (stoppedAt !== '') lines.push('', `Where it stopped: "${stoppedAt}"`)
  // The log, not this prompt, holds the evidence the model had gathered. Pointing
  // at the event that was current when work was set aside turns "it is somewhere
  // in the transcript" into a lookup the model can actually perform.
  const seq = Number(input?.seq)
  if (Number.isFinite(seq) && seq > 0) {
    lines.push(
      '',
      `The transcript up to that point is session event #${seq}. Use session_event_read around that event to recover what you had already found, before re-running anything.`,
    )
  }
  if (sameTurn) {
      // The turn is still running, so the model is the one that gets to decide what
      // this message is. All the plugin does is put the two tasks side by side and
      // name the readings, so stopping is a choice rather than an ambush.
      lines.push(
        '',
        'Decide what that message is before you continue, and act on it in this turn:',
        '- a duplicate or near-identical restatement of the task already in flight — do not restart it or end the turn: briefly tell the user their instruction repeats the one already in progress (for example "你这条指令重复了，我继续处理当前任务。"), then resume the parked task;',
        '- a supplement or amendment — first reply with one short visible line acknowledging it (for example "已收到补充信息：…"), then update the affected todo items in place and continue the current task;',
        '- a quick side question or unrelated aside — answer it, then resume the parked task in this turn; do not end the turn merely because the question is unrelated;',
        '- a separate new task or change of topic — handle what was asked, then resume the parked task in this turn; a new topic by itself is not a reason to stop the old work;',
        '- a cancellation — rewrite the todo list without those items;',
        '- an explicit request to stop, wait, or change the goal — follow it and state in one line what is parked or dropped;',
        '- stop this turn now only when the interjection explicitly requires an interrupt, or when continuing the parked task would conflict with the new message or cause a bad outcome (wrong target, unsafe or wasted changes, contradictory instructions). Only then say in one line what you are parking and why, leave the items in the list for the next turn, and answer what was just asked; otherwise keep going on the parked task after handling what was asked.',
        '',
        'When this block lists several interjections, read them in arrival order (oldest first) and decide the order from their content: a later explicit instruction overrides an earlier one where they conflict; a correction or constraint applies to its target before that target continues; independent requests go in arrival order or by dependency, and a newer message never silently drops an earlier still-owed task; skip an earlier task only when the user explicitly cancelled or stopped it. After handling every still-valid request, resume the parked work unless the latest explicit instruction stopped or replaced it.',
        '',
        'Do not keep grinding on the parked items while the user waits for an answer about what they just asked.',
      )
  } else {
    lines.push(
      '',
      'If the user asks to continue, resume from here. If the user cancelled this work, rewrite the todo list without these items — this block disappears when the plan is empty. Do not resume it unless asked.',
    )
  }
  return lines.join('\n')
}

/**
 * Read the ordered interjection history from a snapshot-shaped input. The
 * legacy single-message form is treated as a one-entry history so old callers
 * and old on-disk shapes keep rendering.
 * @param input - `{interjections, interjection, seq}`.
 * @returns `[{seq, text}]`, oldest first.
 */
function normalizeInterjections(input) {
  if (Array.isArray(input?.interjections) && input.interjections.length > 0) {
    return input.interjections
      .filter(entry => entry && typeof entry.text === 'string')
      .map(entry => ({
        seq: Number.isFinite(Number(entry.seq)) ? Number(entry.seq) : Number.NaN,
        text: entry.text,
      }))
  }
  if (typeof input?.interjection === 'string' && input.interjection.trim() !== '') {
    const seq = Number(input?.seq)
    return [{ seq: Number.isFinite(seq) ? seq : Number.NaN, text: input.interjection }]
  }
  return []
}

/**
 * Render the one-line "Open items" reminder used when no suspension block is
 * present. It exists because the todo panel is a per-turn surface: once a turn
 * ends the user may no longer see what the plan still owes, while the log still
 * does. The anchor block already lists its own items, so the section renders one
 * or the other, never both.
 *
 * @param input - `items` (open todo contents) and `maxItems`.
 * @returns the line, or '' when nothing is open.
 */
export function buildOpenItemsText(input) {
  const items = Array.isArray(input?.items)
    ? input.items.map(item => clip(item, 120)).filter(item => item !== '')
    : []
  if (items.length === 0) return ''
  const maxItems = Number.isFinite(input?.maxItems) ? Math.max(1, input.maxItems) : 5
  const shown = items.slice(0, maxItems)
  const hidden = items.length - shown.length
  return `Open items: ${shown.join('; ')}${hidden > 0 ? `; ...and ${hidden} more` : ''}`
}

/**
 * Merge deployment config over defaults, ignoring unknown keys.
 * @param config - the raw `config:` block from the profile patch.
 * @returns a complete, typed config.
 */
export function normalizeConfig(config) {
  const raw = config && typeof config === 'object' ? config : {}
  return {
    enabled: raw.enabled !== false,
    contract: raw.contract !== false,
    guard: raw.guard !== false,
    onInterject: raw.onInterject === 'off' ? 'off' : 'triage',
    returnPolicy: raw.returnPolicy === 'wait' ? 'wait' : 'auto',
    storeDir: typeof raw.storeDir === 'string' && raw.storeDir.trim() !== '' ? raw.storeDir.trim() : '',
    // Orphan sweep: snapshots of abandoned sessions older than this many days are
    // removed when the next snapshot is written. 0 disables it.
    storeTtlDays: Number.isFinite(raw.storeTtlDays) ? Math.max(0, raw.storeTtlDays) : 7,
    triggerQueued: raw.triggerQueued !== false,
    skipWhenAsking: raw.skipWhenAsking !== false,
    maxNudgesPerSession: Number.isFinite(raw.maxNudgesPerSession) ? Math.max(0, raw.maxNudgesPerSession) : 6,
    maxNoticeItems: Number.isFinite(raw.maxNoticeItems) ? Math.max(1, raw.maxNoticeItems) : 5,
    maxStaleTurns: Number.isFinite(raw.maxStaleTurns) ? Math.max(0, raw.maxStaleTurns) : DEFAULT_MAX_STALE_TURNS,
  }
}

/**
 * The one-time note shown on the first start against a given store.
 *
 * Why a prompt section and not a UI prompt: the plugin has no client surface —
 * it injects prompt text and reads the todo log — so the honest way to surface
 * its options is to ask the model to state them, exactly once.
 *
 * @param input - `{ version, returnPolicy, onInterject, storeTtlDays }`.
 * @returns a prompt section.
 */
export function buildFirstRunText(input) {
  const {
    version = '',
    returnPolicy = 'auto',
    onInterject = 'triage',
    storeTtlDays = 7,
  } = input ?? {}
  const which = version === '' ? '`task-anchor`' : `\`task-anchor v${version}\``
  return [
    '## First run',
    '',
    `This is the first start of ${which} against this store. Before anything else, tell the user in one short paragraph: the plugin is loaded; the switches that change its behaviour are \`returnPolicy\` (\`auto\` steers a reminder back into a turn that ends with work still open, \`wait\` records the plan and stays silent), \`onInterject\` (\`triage\` records an anchor when a mid-turn user message arrives, \`off\` keeps the contract and guard only) and \`storeTtlDays\` (orphan snapshots older than this many days are swept on the next write, \`0\` disables the sweep); their current values are \`returnPolicy: ${returnPolicy}\`, \`onInterject: ${onInterject}\`, \`storeTtlDays: ${storeTtlDays}\`; they live in \`cordis.patch.yml\`. Ask whether the user wants to change any of them. Do not repeat this note on later runs.`,
  ].join('\n')
}
