// The rows above the prompt, driven the way a session drives them: a request
// goes out, its usage comes back, the clock moves. Run with
// `claude plugin test plugin`. Named .test.tsx so `npm test` (node --test)
// never picks it up.
import { expect, mock, test } from 'claude-code/testing'

import { bandRows } from './band'
import type { BandInput, Item } from './band'
import { MIN, WROTE_1H, band, host, reply, rowsOn, step, textOf } from './fixtures'

test('the timer counts from the moment the request went out, then turns amber, red and expired', async ($, on) => {
  host(on)
  const clock = mock.clock(on, { now: 1_000_000 })
  on('turn.step', async function* () {
    return yield* reply()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  // Before any reply there is nothing to time.
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)

  await step($)
  expect(await rowsOn($)).toMatch(/^Current Context ~84k  42%  \[[█░]+\]  Cache Expiration 59m/)
  expect(await rowsOn($)).toMatch(/\/?to compress & save context, then \/clear/)

  await clock.advance(50 * MIN)
  const amber = await rowsOn($)
  expect(amber).toMatch(/Cache Expiration 9m/)
  expect(amber).toMatch(/now while it's still cheap/)

  await clock.advance(9 * MIN + 8_000)
  expect(await rowsOn($)).toMatch(/Cache Expiration 0:42/)

  await clock.advance(60_000)
  const cold = await rowsOn($)
  expect(cold).toMatch(/Cache Expiration expired/)
  expect(cold).toMatch(/cache expired, next message re-sends ~84k/)
})

test('a subagent request, an error or a reply with no cache never times anything', async ($, on) => {
  host(on)
  mock.clock(on)
  let usage: typeof WROTE_1H | null = WROTE_1H
  on('turn.step', async function* () {
    return yield* reply(usage)
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($, 'agent-1')
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)
  usage = null
  await step($)
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)
  usage = { ...WROTE_1H, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ephemeral_1h_input_tokens: 0 }
  await step($)
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)
})

test('a model switch marks the cache expired before the next message, and a compaction hides it', async ($, on) => {
  host(on)
  mock.clock(on)
  on('turn.step', async function* () {
    return yield* reply()
  })
  on('config.set', (_, e) => ({ value: e.value }))
  on('session.compact', () => ({ messages: [{ role: 'user' as const, text: 'summary', toolUses: [] }] }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  await $.config.set({ key: 'model', value: 'sonnet', previous: 'opus', provider: { plugin: 'engine', tier: 'core' }, origin: { kind: 'composer' } })
  expect(await rowsOn($)).toMatch(/Cache Expiration expired/)
  // The next reply times the new model's cache.
  await step($)
  expect(await rowsOn($)).toMatch(/Cache Expiration 59m/)
  const messages = [{ role: 'user' as const, text: 'hi', toolUses: [] }]
  // A precompute or a subagent's compaction leaves the main cache alone.
  await $.session.compact({ trigger: 'precompute', messages })
  await $.session.compact({ trigger: 'auto', agentId: 'agent-1', messages })
  expect(await rowsOn($)).toMatch(/Cache Expiration 59m/)
  await $.session.compact({ trigger: 'manual', messages })
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)
})

test('the click cue shows only where a click reaches the rows', async ($, on) => {
  host(on)
  mock.clock(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(await rowsOn($, 'terminal')).not.toMatch(/Click|Tap/)
  expect(await rowsOn($, 'terminal', { viewport: { columns: 80, rows: 30, isFullscreen: true } })).toMatch(/^Current.*Click → /)
  expect(await rowsOn($, 'desktop')).toMatch(/Click → /)
  expect(await rowsOn($, 'vscode')).toMatch(/Click → /)
  expect(await rowsOn($, 'mobile')).toMatch(/Tap → /)
})

test('every surface draws the reading and the button', async ($, on) => {
  host(on)
  mock.clock(on)
  on('turn.step', async function* () {
    return yield* reply()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...band(), surface })
    expect((await ui.find({ key: 'wash' })) !== undefined).toBe(true)
    expect(await textOf(ui)).toMatch(/Cache Expiration 59m/)
    await ui.unmount()
  }
})

test('/wash opens the wash form; its own Wash now button runs the real /wash', async ($, on) => {
  host(on)
  const clock = mock.clock(on)
  const runs: string[] = []
  on('command.run', (_, e) => {
    runs.push(`${e.command} ${e.args}`)
    return { text: '' }
  })
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  await ui.press({ key: 'wash' })
  await clock.advance(100)
  expect(runs).toEqual([])
  expect(await textOf(ui)).toMatch(/Claude writes a brief of this session.*How detailed.*Must keep.*Anything else/s)
  // Nothing closes the form while you read it.
  await clock.advance(5 * MIN)
  await ui.press({ key: 'wash-now' })
  await clock.advance(100)
  expect(runs).toEqual(['wash mid'])
  expect(await textOf(ui)).toMatch(/writing a mid brief/)
  // The wash turn ends. This npm Carwash has no bridge, so the rows go back.
  await $.turn.complete({ turnId: 't', answer: '# Carwash brief', durationMs: 4000, isAborted: false, reason: 'answer' })
  await clock.advance(500)
  expect(await textOf(ui)).toMatch(/to compress & save context/)
  // Cancel closes it, and so does a message you send.
  await ui.press({ key: 'wash' })
  await ui.press({ key: 'cancel' })
  expect((await ui.find({ key: 'wash-now' })) === undefined).toBe(true)
  await ui.press({ key: 'wash' })
  await $.prompt.submit({ text: 'never mind, fix the test', wait: false, origin: { kind: 'composer' } })
  expect((await ui.find({ key: 'wash-now' })) === undefined).toBe(true)
  expect(runs).toEqual(['wash mid'])
  await ui.unmount()
})

// A row as the terminal draws it: a Button as "[ label ]", a plain one as its
// label, a text field as its words.
const drawn = (line: Item[]) =>
  line.map((i) => ('button' in i ? (i.plain ? i.label : `[ ${i.label} ]`) : 'field' in i ? `{${i.value || i.placeholder}}` : 'spacer' in i ? '' : i.text)).join('')
const buttonsOf = (line: Item[]) => line.flatMap((i) => ('button' in i ? [i.button] : []))
const AT_42: BandInput = {
  context: { tokens: 84_000, window: 200_000, percent: 42 },
  timer: { kind: 'none' },
  wash: { kind: 'compose', level: 'mid', keep: ['errors'], note: '' },
  surface: 'terminal',
  isFullscreen: true,
  columns: 75,
  maxRows: 30,
}

test('the wash form reads top to bottom: what it does, the choices, then its buttons last', () => {
  const lines = bandRows(AT_42).lines.map(drawn)
  expect(lines).toEqual([
    'Claude writes a brief of this session, to start a fresh one from',
    '',
    'How detailed   ○ Light ~840  ● Mid ~2.5k  ○ Detailed ~8.4k  tokens',
    '               goal, state, next step + decisions, constraints, pitfalls',
    'Must keep      ☑ exact errors  ☐ commands  ☐ file paths  ☐ open questions',
    'Anything else  {type here, e.g. "the API shape we agreed on"}',
    '',
    '[ Wash now ]  [ Cancel ]  writes the brief; nothing is cleared yet',
  ])
})

test('the wash form keeps its buttons in view in a short or narrow window', () => {
  for (const [columns, maxRows] of [
    [75, 6],
    [75, 5],
    [40, 30],
    // Narrow, each label takes a row of its own: 12 rows is the least that
    // fits it all. Below that the rows scroll.
    [40, 12],
  ] as const) {
    const lines = bandRows({ ...AT_42, columns, maxRows }).lines
    expect(lines.length + 1 <= maxRows).toBe(true)
    expect(buttonsOf(lines[lines.length - 1] as Item[])).toEqual(['wash-now', 'cancel'])
    for (const line of lines) expect(drawn(line).length <= columns).toBe(true)
    // Every choice is still there.
    const all = lines.flatMap(buttonsOf)
    for (const key of ['level-light', 'level-mid', 'level-detailed', 'keep-errors', 'keep-commands', 'keep-paths', 'keep-questions']) expect(all.includes(key)).toBe(true)
  }
})

test('a narrow window keeps the reading and the button', async ($, on) => {
  host(on)
  mock.clock(on)
  on('turn.step', async function* () {
    return yield* reply()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  for (const columns of [75, 60, 45, 30]) {
    const ui = await $.ui.mount({ ...band(columns), surface: 'terminal' })
    expect(await textOf(ui)).toMatch(/~84k/)
    expect((await ui.find({ key: 'wash' })) !== undefined).toBe(true)
    await ui.unmount()
  }
})

// The end of a session file, as Claude Code writes it: the request record as
// it goes out, then the reply pointing back to it.
const FILE = [
  JSON.stringify({ type: 'api-request', id: 'R1', timestamp: new Date(1_000_000).toISOString(), params: { model: 'claude-opus-5-5' }, cacheControl: [{ value: { ttl: '1h' } }] }),
  JSON.stringify({
    type: 'assistant',
    uuid: 'A1',
    timestamp: new Date(1_004_000).toISOString(),
    requestRef: 'R1',
    message: { id: 'M1', model: 'claude-opus-5-5', usage: { input_tokens: 2, cache_read_input_tokens: 60_000, cache_creation_input_tokens: 24_000, cache_creation: { ephemeral_1h_input_tokens: 24_000 } } },
  }),
  '',
].join('\n')

test('a resumed session is timed from its file until its first new request', async ($, on) => {
  let path = '/s/old.jsonl'
  host(on, { transcriptPath: () => path, read: (_, offset) => (path === '/s/old.jsonl' ? FILE.slice(offset) : '') })
  const clock = mock.clock(on, { now: 1_000_000 + 20 * MIN })
  on('fs.stat', () => ({ value: { kind: 'file' as const, size: FILE.length, mtimeMs: 0, isLink: false } }))
  on('session.end', () => ({ sessionId: 'S1' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(await rowsOn($)).toMatch(/Cache Expiration 39m/)

  // After /clear the session is a new one, with nothing cached yet.
  path = '/s/new.jsonl'
  await $.session.end({ sessionId: 'S1', reason: 'clear', resume: { id: 'S1' } })
  await clock.advance(600)
  expect(await rowsOn($)).not.toMatch(/Cache Expiration/)
})
