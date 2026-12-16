/**
 * Glue tests — the real `apply()` wired to a fake Cordis context.
 *
 * These catch what the policy tests cannot: a wrong hook name, a contract that is
 * never registered, a notice that never reaches `agent.steer`, a guard that fires
 * twice in one turn.
 */

import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, version } from '../lib/index.js'
import { snapshotFileName } from '../lib/store.js'

// The default store is `DSH_HOME/task-anchor`; these tests run the real
// `apply()`, which persists interjections, so keep it in a scratch directory.
const scratch = mkdtempSync(join(tmpdir(), 'task-anchor-'))
process.env.DSH_HOME = scratch
after(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** Minimal fake Cordis context that records what the plugin registers. */
function fakeCtx() {
  const handlers = new Map()
  const sections = []
  const logs = []
  const ctx = {
    logger: {
      debug: (...args) => logs.push(['debug', ...args]),
      info: (...args) => logs.push(['info', ...args]),
    },
    effect: setup => setup(),
    on: (name, handler) => handlers.set(name, handler),
    systemPrompt: {
      section: (section) => {
        sections.push(section)
        return () => {}
      },
    },
  }
  return { ctx, handlers, sections, logs }
}

let nextId = 0
let nextSession = 0

/** A session-log event. */
function ev(type, data) {
  nextId += 1
  return { seq: nextId, time: nextId, type, data }
}

/** A user message delivered by the controller. */
function userMessage(text) {
  return { id: `m${nextId}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user', rpcId: 'r' } }
}

/** A fake `agent` with the surfaces this plugin touches: log, inbox, steer, wake. */
function makeAgent(sessionId, events, queued = []) {
  const steered = []
  const followed = []
  const nextTurn = [...queued]
  const agent = {
    id: `agent-${sessionId}`,
    status: 'idle',
    // Session exposes the log via snapshotEvents(); the fake mirrors that
    // surface only, so a stale `.events` read fails here instead of in prod.
    session: { id: sessionId, snapshotEvents: () => events },
    inbox: {
      get nextTurn() {
        return nextTurn
      },
      append(target, message) {
        if (target === 'next-turn') nextTurn.push(message)
      },
      remove(messageId) {
        const index = nextTurn.findIndex(pending => pending.id === messageId)
        if (index === -1) return false
        nextTurn.splice(index, 1)
        return true
      },
    },
    steer: message => steered.push(message),
    followup: message => {
      nextTurn.push(message)
      followed.push(message)
    },
  }
  return { agent, steered, followed, nextTurn }
}

/** A fake agent recording steered messages. */
function fakeAgent(events, nextTurn = []) {
  nextSession += 1
  const { agent, steered, followed } = makeAgent(`session-${nextSession}`, events, nextTurn)
  return { agent, steered, followed }
}

/** A fake agent with a caller-owned log and session id. */
function bareAgent(sessionId, events) {
  const { agent, steered, followed } = makeAgent(sessionId, events)
  return { agent, steered, followed }
}

/** Read a section body the way the prompt service does: provider or literal. */
function sectionText(section, agent) {
  return typeof section.text === 'function' ? section.text({ agent }) : section.text
}

/** A turn that already ran one step and is ending with the given final text. */
function turnEvents(finalText) {
  return [
    ev('turn/start', { turn: 1 }),
    ev('todo/write', { todos: [{ content: '改 lib/policy.js', status: 'completed' }, { content: '补测试', status: 'pending' }] }),
    ev('assistant/message', { content: [{ type: 'tool_use', id: 't1' }] }),
    ev('assistant/message', { content: [{ type: 'text', text: finalText }] }),
  ]
}

test('apply registers the contract section once, at the documented slot', () => {
  const { ctx, sections } = fakeCtx()
  apply(ctx, {})
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'task-anchor:contract')
  assert.equal(sections[0].order, 540)
  // The section is provider-backed (the suspension block is appended at assembly
  // time), so read it the way the prompt service does.
  assert.match(sectionText(sections[0], undefined), /Mid-turn user messages/)
})

test('apply honours contract:false', () => {
  const { ctx, sections } = fakeCtx()
  apply(ctx, { contract: false })
  assert.equal(sections.length, 0)
})

test('apply does nothing when disabled', () => {
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { enabled: false })
  assert.equal(sections.length, 0)
  assert.equal(handlers.size, 0)
})

test('a mid-turn user message leads to exactly one notice on turn stop', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('我先按你说的改日志。'))

  const preStep = handlers.get('agent/pre-step')
  const decision = await preStep(
    { agent, turn: 1, step: 2, messages: [userMessage('顺便把日志级别也降一下')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [userMessage('顺便把日志级别也降一下')] }),
  )
  assert.equal(decision.kind, 'enter')

  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(steered.length, 1)
  const notice = steered[0]
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'plugin:task-anchor')
  assert.match(notice.id, /^[0-9a-f-]{36}$/)
  assert.match(notice.content[0].text, /\[task-anchor\]/)
  assert.match(notice.content[0].text, /补测试/)
  assert.match(notice.content[0].text, /Do not silently drop them/)

  // A second stop in the same turn must not nudge again.
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(steered.length, 1)
})

test('no interjection and no queued message means no notice', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('全部完成。'))
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(steered.length, 0)
})

test('a queued message for the next turn is enough to guard', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('先这样。'), [userMessage('接着做下一件事')])
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(steered.length, 1)
  assert.match(steered[0].content[0].text, /queued user message/)
})

test('turn ending with a question is left alone', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('补测试要先装依赖，你希望我装吗？'))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('插一句')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(steered.length, 0)
})

test('an aborted turn is never revived', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('停下。'))
  const controller = new AbortController()
  controller.abort()
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('插一句')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: controller.signal })
  assert.equal(steered.length, 0)
})

test('the notice itself is not mistaken for a new interjection', async () => {
  const { ctx, handlers } = fakeCtx()
  apply(ctx, {})
  const { agent, steered } = fakeAgent(turnEvents('继续。'))
  const preStep = handlers.get('agent/pre-step')
  await preStep(
    { agent, turn: 1, step: 2, messages: [userMessage('插一句')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })
  const notice = steered[0]

  // The machine re-reads the inbox: the next step claims our own notice.
  await preStep(
    { agent, turn: 1, step: 3, messages: [notice], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [notice] }),
  )
  // A fresh turn with no interjection must not be guarded.
  const second = fakeAgent(turnEvents('这一轮没有插话。'))
  await handlers.get('agent/turn-stopping')({ agent: second.agent, turn: 1, signal: new AbortController().signal })
  assert.equal(second.steered.length, 0)
})

test('a triage interjection persists the plan and shows it in the prompt', async () => {
  const dir = join(scratch, 'triage')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: dir })
  const { agent } = fakeAgent(turnEvents('先按你说的改日志。'))

  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('顺便把日志级别也降一下')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )

  const body = sectionText(sections[0], agent)
  // Same turn: the model gets the decision block, not the "later reminder" one.
  assert.match(body, /## Interjection during this turn/)
  assert.match(body, /补测试/)
  assert.match(body, /顺便把日志级别也降一下/)

  const files = snapshots(dir)
  assert.equal(files.length, 1)
  assert.match(files[0], /^suspended-.*\.json$/)
  const saved = JSON.parse(readFileSync(join(dir, files[0]), 'utf8'))
  assert.equal(saved.interjection, '顺便把日志级别也降一下')
  assert.equal(saved.turn, 1)
  assert.deepEqual(saved.items, ['补测试'])
})

test('writing a snapshot sweeps stale orphans from other sessions only', async () => {
  const dir = join(scratch, 'prune')
  mkdirSync(dir, { recursive: true })
  const stale = join(dir, snapshotFileName('session-abandoned'))
  const fresh = join(dir, snapshotFileName('session-other'))
  writeFileSync(stale, '{}')
  writeFileSync(fresh, '{}')
  const longAgo = new Date(Date.now() - 30 * 86_400_000)
  utimesSync(stale, longAgo, longAgo)

  const { ctx, handlers } = fakeCtx()
  apply(ctx, { storeDir: dir, storeTtlDays: 7 })
  const { agent } = fakeAgent(turnEvents('先按你说的改日志。'))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('顺便把日志级别也降一下')] },
    async () => ({ kind: 'enter', messages: [] }),
  )

  const names = readdirSync(dir)
  assert.equal(names.includes(snapshotFileName('session-abandoned')), false)
  assert.ok(names.includes(snapshotFileName('session-other')))
  assert.ok(names.includes(snapshotFileName(agent.session.id)))
})

test('onInterject off writes nothing and keeps the section literal', async () => {
  const dir = join(scratch, 'off')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { onInterject: 'off', storeDir: dir })
  assert.equal(typeof sections[0].text, 'string')

  const { agent } = fakeAgent(turnEvents('先这样。'))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('插一句')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.equal(snapshots(dir).length, 0)
})

test('returnPolicy wait records the suspension but leaves the turn alone', async () => {
  const dir = join(scratch, 'wait')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { returnPolicy: 'wait', storeDir: dir })
  const { agent, steered } = fakeAgent(turnEvents('先这样。'))

  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('插一句')], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  )
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })

  assert.equal(steered.length, 0)
  assert.match(sectionText(sections[0], agent), /Suspended work/)
  assert.equal(snapshots(dir).length, 1)
})

test('rewriting the plan without the suspended items clears the anchor', async () => {
  const dir = join(scratch, 'cancel')
  const events = []
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { guard: false, storeDir: dir })
  const { agent } = bareAgent('sess-cancel', events)

  events.push(ev('turn/start', { turn: 1 }))
  events.push(ev('todo/write', { todos: [{ content: '写报告', status: 'in_progress' }] }))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('先停一下')] },
    async () => ({}),
  )
  assert.match(sectionText(sections[0], agent), /写报告/)

  // The model judged the work cancelled and rewrote the list without it.
  events.push(ev('todo/write', { todos: [{ content: '写报告', status: 'completed' }] }))
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })

  assert.doesNotMatch(sectionText(sections[0], agent), /## Suspended work/)
  assert.equal(snapshots(dir).length, 0)
})

test('an anchor survives quiet turns and ignores unrelated new work', async () => {
  const dir = join(scratch, 'stale')
  const events = []
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { guard: false, storeDir: dir })
  const { agent } = bareAgent('sess-stale', events)

  events.push(ev('turn/start', { turn: 1 }))
  events.push(ev('todo/write', { todos: [{ content: '写报告', status: 'pending' }] }))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('先停一下')] },
    async () => ({}),
  )
  assert.match(sectionText(sections[0], agent), /写报告/)

  // Five quiet turns later the plan is still owed; age alone must not drop it.
  for (let turn = 2; turn <= 6; turn += 1) events.push(ev('turn/start', { turn }))
  assert.match(sectionText(sections[0], agent), /## Suspended work/)
  assert.match(sectionText(sections[0], agent), /写报告/)

  // New work does not get relabelled as suspended …
  events.push(ev('todo/write', {
    todos: [{ content: '写报告', status: 'pending' }, { content: '写文档', status: 'pending' }],
  }))
  assert.match(sectionText(sections[0], agent), /写报告/)
  assert.doesNotMatch(sectionText(sections[0], agent), /写文档/)

  // … and rewriting the plan without the suspended item is the cancel signal.
  events.push(ev('todo/write', { todos: [{ content: '写文档', status: 'in_progress' }] }))
  assert.doesNotMatch(sectionText(sections[0], agent), /## Suspended work/)
  assert.equal(snapshots(dir).length, 0)
})

test('a restarted process reads the suspended plan from disk', async () => {
  const dir = join(scratch, 'reload')
  const events = [
    ev('turn/start', { turn: 1 }),
    ev('todo/write', { todos: [{ content: '补测试', status: 'pending' }] }),
  ]

  const first = fakeCtx()
  apply(first.ctx, { storeDir: dir })
  const a1 = bareAgent('sess-reload', events)
  await first.handlers.get('agent/pre-step')(
    { agent: a1.agent, turn: 1, step: 2, messages: [userMessage('插一句')] },
    async () => ({}),
  )
  assert.equal(snapshots(dir).length, 1)

  // A new process: new plugin instance, new agent, same session id and log.
  const second = fakeCtx()
  apply(second.ctx, { storeDir: dir })
  const a2 = bareAgent('sess-reload', events)
  assert.match(sectionText(second.sections[0], a2.agent), /补测试/)
})

test('renders the open items line on assemblies with no suspension block', () => {
  const { ctx, sections } = fakeCtx()
  apply(ctx, { storeDir: join(scratch, 'open-line') })
  const { agent } = bareAgent('sess-open', [
    ev('turn/start', { turn: 1 }),
    ev('todo/write', {
      todos: [
        { content: '写报告', status: 'pending' },
        { content: '补测试', status: 'completed' },
      ],
    }),
  ])

  const body = sectionText(sections[0], agent)
  assert.match(body, /Open items: 写报告/)
  // Completed items are not owed; only the open ones are listed.
  assert.doesNotMatch(body, /补测试/)
  assert.doesNotMatch(body, /## Suspended work/)
})

test('a finished plan renders no open items line', () => {
  const { ctx, sections } = fakeCtx()
  apply(ctx, { storeDir: join(scratch, 'open-done') })
  const { agent } = bareAgent('sess-done', [
    ev('turn/start', { turn: 1 }),
    ev('todo/write', { todos: [{ content: '写报告', status: 'completed' }] }),
  ])
  assert.doesNotMatch(sectionText(sections[0], agent), /Open items:/)
})

test('the suspension block replaces the open items line', async () => {
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: join(scratch, 'open-anchor') })
  const { agent } = fakeAgent(turnEvents('先按你说的改日志。'))
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('顺便把日志级别也降一下')] },
    async () => ({}),
  )

  const body = sectionText(sections[0], agent)
  // The turn is still running, so the block asks for a decision instead of
  // presenting the plan as something that merely waits for the user.
  assert.match(body, /## Interjection during this turn/)
  assert.match(body, /Decide what that message is/)
  // One list, not two: the block already names the same items.
  assert.doesNotMatch(body, /Open items:/)
})

test('after the turn ends the same snapshot renders as suspended work', async () => {
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: join(scratch, 'open-anchor-later') })
  const events = turnEvents('先按你说的改日志。')
  const { agent } = bareAgent('sess-anchor-later', events)
  await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [userMessage('顺便把日志级别也降一下')] },
    async () => ({}),
  )
  // A later turn started: the interjection is now history, and the block is a
  // reminder to resume, not a decision to make right now.
  events.push({ ...ev('turn/start', { turn: 2 }), seq: 900 })

  const body = sectionText(sections[0], agent)
  assert.match(body, /## Suspended work/)
  assert.doesNotMatch(body, /## Interjection during this turn/)
})

/**
 * Only the plugin's snapshot files. The store directory also holds
 * `first-run.json` (the one-shot options note), which is not a snapshot and
 * must not make "no suspension was left behind" look false.
 * @param dir - the store directory.
 * @returns the snapshot file names.
 */
function snapshots(dir) {
  try {
    return readdirSync(dir).filter((name) => /^suspended-.*\.json$/.test(name))
  } catch {
    return []
  }
}
test('first run states the switches once and leaves a marker', () => {
  const dir = join(scratch, 'first-run')
  const first = fakeCtx()
  apply(first.ctx, { storeDir: dir })
  const body = sectionText(first.sections[0], undefined)
  assert.match(body, /## First run/)
  assert.match(body, /returnPolicy: auto/)
  assert.match(body, /onInterject: triage/)
  assert.match(body, /storeTtlDays: 7/)
  assert.doesNotMatch(body, /forceStop/)
  assert.match(body, /cordis\.patch\.yml/)
  assert.equal(existsSync(join(dir, 'first-run.json')), true)

  // The next process against the same store must not repeat the note.
  const second = fakeCtx()
  apply(second.ctx, { storeDir: dir })
  const later = sectionText(second.sections[0], undefined)
  assert.doesNotMatch(later, /## First run/)
  assert.match(later, /Mid-turn user messages/)
})

test('the first-run note takes its version from package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.version, version)
})

test('an arrival splice renders the same-turn anchor before pre-step runs', async () => {
  const dir = join(scratch, 'arrival-same-step')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: dir })
  const events = [
    ev('turn/start', { turn: 1 }),
    ev('user/message', { message: userMessage('整理发布说明') }),
    ev('step/start', { turn: 1, step: 1 }),
    ev('assistant/message', { content: [{ type: 'text', text: '正在核对发布说明里的版本号' }] }),
  ]
  const { agent } = bareAgent('session-arrival', events)
  const message = userMessage('顺便把测试也补齐')
  const splice = ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [message] })
  events.push(splice)

  handlers.get('session/event')(agent.session, splice)
  const body = sectionText(sections[0], agent)
  assert.match(body, /## Interjection during this turn/)
  assert.match(body, /顺便把测试也补齐/)
  assert.match(body, /正在核对发布说明里的版本号/)
  assert.match(body, /Messages? that interrupted it/)
  assert.equal(snapshots(dir).length, 1, 'the snapshot is on disk before pre-step')

  // Claiming the same message must not append it a second time.
  const decision = await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [message], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [message] }),
  )
  assert.deepEqual(decision, { kind: 'enter', messages: [message] })
  const saved = JSON.parse(readFileSync(join(dir, snapshotFileName('session-arrival')), 'utf8'))
  assert.equal(saved.interjections.length, 1)
})

test('later interjections append in order without rewriting the frozen work', () => {
  const dir = join(scratch, 'arrival-multi')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: dir })
  const events = [
    ev('turn/start', { turn: 1 }),
    ev('todo/write', { todos: [{ content: '写发布说明', status: 'in_progress' }] }),
    ev('assistant/message', { content: [{ type: 'text', text: '正在核对发布说明' }] }),
  ]
  const { agent } = bareAgent('session-multi', events)
  const first = userMessage('第一条：补测试')
  const s1 = ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [first] })
  events.push(s1)
  handlers.get('session/event')(agent.session, s1)

  // The model answers the first interjection and rewrites its todo list without
  // marking the in-flight item completed; the frozen work must survive that.
  events.push(ev('assistant/message', { content: [{ type: 'text', text: '已收到补充信息：会把测试补齐。' }] }))
  events.push(ev('todo/write', { todos: [{ content: '调整后的发布计划', status: 'in_progress' }] }))
  const second = userMessage('第二条：顺便回答一个问题')
  const s2 = ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [second] })
  events.push(s2)
  handlers.get('session/event')(agent.session, s2)

  const body = sectionText(sections[0], agent)
  assert.match(body, /- 写发布说明/)
  assert.match(body, /Work in flight when the message arrived: "正在核对发布说明"/)
  assert.doesNotMatch(body, /会把测试补齐/)
  assert.match(body, /Messages that interrupted it, oldest first:/)
  assert.ok(body.indexOf('第一条：补测试') < body.indexOf('第二条：顺便回答一个问题'))
  assert.match(body, /"第一条：补测试" \(session event #\d+\)/)
  assert.match(body, /"第二条：顺便回答一个问题" \(session event #\d+\)/)
  assert.doesNotMatch(body, /## Suspended work/)
})

test('a progress-only anchor settles at the turn boundary and does not leak', async () => {
  const dir = join(scratch, 'arrival-settle')
  const { ctx, handlers, sections } = fakeCtx()
  apply(ctx, { storeDir: dir })
  const events = [
    ev('turn/start', { turn: 1 }),
    ev('user/message', { message: userMessage('修一下发布脚本') }),
  ]
  const { agent } = bareAgent('session-settle', events)
  const message = userMessage('顺便补一条日志')
  const splice = ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [message] })
  events.push(splice)
  handlers.get('session/event')(agent.session, splice)
  assert.match(sectionText(sections[0], agent), /## Interjection during this turn/)

  const decision = await handlers.get('agent/pre-step')(
    { agent, turn: 1, step: 2, messages: [message], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [message] }),
  )
  assert.equal(decision.kind, 'enter')
  events.push(ev('assistant/message', { content: [{ type: 'text', text: '已收到补充信息：会补日志并继续。' }] }))
  events.push(ev('turn/end', { turn: 1 }))
  await handlers.get('agent/turn-stopping')({ agent, turn: 1, signal: new AbortController().signal })

  const body = sectionText(sections[0], agent)
  assert.doesNotMatch(body, /## Interjection during this turn/)
  assert.doesNotMatch(body, /## Suspended work/)
  assert.equal(snapshots(dir).length, 0)
  events.push(ev('turn/start', { turn: 2 }))
  assert.doesNotMatch(sectionText(sections[0], agent), /## Suspended work/)
})

test('legacy forceStop config can no longer reject or repark a message', async () => {
  for (const legacy of ['always', 'triage', true]) {
    const dir = join(scratch, `legacy-force-stop-${String(legacy)}`)
    const { ctx, handlers } = fakeCtx()
    apply(ctx, { storeDir: dir, forceStop: legacy })
    const events = [
      ev('turn/start', { turn: 1 }),
      ev('todo/write', { todos: [{ content: '写报告', status: 'in_progress' }] }),
    ]
    const { agent, followed } = bareAgent(`session-legacy-${String(legacy)}`, events)
    const message = userMessage('停一下，先别动这个文件')
    const decision = await handlers.get('agent/pre-step')(
      { agent, turn: 1, step: 2, messages: [message], signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages: [message] }),
    )
    await new Promise(resolve => setImmediate(resolve))

    assert.deepEqual(decision, { kind: 'enter', messages: [message] })
    assert.equal(agent.inbox.nextTurn.length, 0)
    assert.equal(followed.length, 0)
  }
})
