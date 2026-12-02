// The wash flow from the rows: pick, write, review, start fresh, carried over.
import { expect, mock, test } from 'claude-code/testing'

import { band, host, textOf } from './fixtures'
import { briefOf, washArgs, washAsked } from './wash'

const BRIEF = {
  id: 'cd956f',
  title: 'Retry logic for payment webhooks',
  level: 'mid',
  tokens: 2100,
  used: 180_000,
  createdAt: '2026-11-25T10:00:00.000Z',
  brief: '# Carwash brief: Retry logic for payment webhooks\n\n## Core\n- Objective: retry webhooks\n- Next: push the branch\n\n## Decisions\n- Backoff doubles from 400ms\n',
}

const answer = (fields: object = {}) => ({ schema: 1, version: '0.3.0', washing: null, briefWaiting: null, carriedOver: null, stats: null, ...fields })

test('the /wash arguments: the level, then what to keep', () => {
  expect(washArgs('mid', [])).toBe('mid')
  expect(washArgs('detailed', ['paths', 'errors'])).toBe('detailed keep the exact error messages; keep the file paths and line numbers')
  expect(washArgs('light', ['errors'], '  the API shape\n we agreed on ')).toBe('light keep the exact error messages; the API shape we agreed on')
  expect(washArgs('mid', [], '   ')).toBe('mid')
  expect(washAsked('')).toEqual({ level: 'mid' })
  expect(washAsked('light keep the error')).toEqual({ level: 'light' })
  expect(washAsked('keep the error')).toEqual({ level: 'mid' })
  expect(washAsked('discard cd95')).toEqual({ verb: 'discard' })
})

test("a brief's sections come from its headings", () => {
  const b = briefOf(BRIEF)
  expect(b.sections.map((s) => [s.name, s.lines.length])).toEqual([
    ['Core', 2],
    ['Decisions', 1],
  ])
})

// A session with a bridge that answers whatever `state.bridge` holds now.
async function session($: any, on: any) {
  const state: { bridge: object } = { bridge: answer() }
  const runs: string[] = []
  const copied: string[] = []
  const beats: string[] = []
  host(on, { bridge: () => state.bridge, writes: (path, text) => void (path.endsWith('.band.json') && beats.push(text)) })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.run', (_: unknown, e: { command: string; args: string }) => (runs.push(`${e.command} ${e.args}`.trim()), { text: '' }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.copy', (_: unknown, e: { text: string }) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.end', () => ({ sessionId: 'S1' }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  // The engine's spinner and closing line, drawn from the words they are handed.
  on('ui.render', { component: 'Spinner' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.word}</Text>
  })
  on('ui.render', { component: 'TurnDuration' }, ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.word}</Text>
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  const turnEnds = async () => {
    await $.turn.complete({ turnId: 't', answer: '', durationMs: 4000, isAborted: false, reason: 'answer' })
    await clock.advance(500)
  }
  return { state, runs, copied, beats, clock, ui, turnEnds }
}

test('the wash form: pick how detailed, tick what to keep, add your own words, then Wash now', async ($, on) => {
  const { runs, clock, ui } = await session($, on)
  await ui.press({ key: 'wash' })
  const label = async (key: string) => (await ui.find({ key }))?.props.label
  expect(await label('level-mid')).toBe('● Mid ~2.5k')
  expect(await label('level-detailed')).toBe('○ Detailed ~8.4k')
  expect(await textOf(ui)).toMatch(/goal, state, next step \+ decisions, constraints, pitfalls/)
  await ui.press({ key: 'level-detailed' })
  await ui.press({ key: 'keep-errors' })
  expect(await label('level-detailed')).toBe('● Detailed ~8.4k')
  expect(await label('level-mid')).toBe('○ Mid ~2.5k')
  expect(await label('keep-errors')).toBe('☑ exact errors')
  expect(await label('keep-paths')).toBe('☐ file paths')
  expect(await textOf(ui)).toMatch(/all of Mid \+ reasoning, history, test results, a checklist/)
  await ui.input({ key: 'note', text: 'the API shape we agreed on', kind: 'change' })
  expect(runs).toEqual([])
  await ui.press({ key: 'wash-now' })
  await clock.advance(100)
  expect(runs).toEqual(['wash detailed keep the exact error messages; the API shape we agreed on'])
  expect(await textOf(ui)).toMatch(/writing a detailed brief from the whole conversation, up to ~8\.4k tokens…/)
  await ui.unmount()
})

test('Enter in the wash form\'s text field washes too', async ($, on) => {
  const { runs, clock, ui } = await session($, on)
  await ui.press({ key: 'wash' })
  await ui.input({ key: 'note', text: 'keep the retry numbers' })
  await clock.advance(100)
  expect(runs).toEqual(['wash mid keep the retry numbers'])
  await ui.unmount()
})

test('one flow: the wash writes the brief, shows it, and offers the button to start fresh', async ($, on) => {
  const { state, runs, clock, ui, turnEnds } = await session($, on)
  await ui.press({ key: 'wash' })
  await ui.press({ key: 'wash-now' })
  await clock.advance(100)
  state.bridge = answer({ briefWaiting: BRIEF })
  await turnEnds()
  const text = await textOf(ui)
  expect(text).toMatch(/Brief ready ✓ mid ~2\.1k · Retry logic for payment webhooks/)
  // The brief is open at once, every section.
  expect(text).toMatch(/ {4}- Objective: retry webhooks.* {4}- Next: push the branch.* {4}- Backoff doubles from 400ms/s)
  // The buttons are above the brief and again below it.
  expect((await ui.find({ key: 'clear' }))?.props.label).toBe('Clear & start fresh')
  expect((await ui.find({ key: 'clear-end' }))?.props.label).toBe('Clear & start fresh')
  expect((await ui.find({ key: 'discard-end' }))?.props.label).toBe('Discard')
  // A section's name folds it away.
  await ui.press({ key: 'section-Core' })
  expect(await textOf(ui)).not.toMatch(/Objective/)
  expect(await textOf(ui)).toMatch(/2 lines/)
  // The lower Clear & start fresh does the same as the upper one.
  await ui.press({ key: 'clear-end' })
  await clock.advance(100)
  expect(runs).toEqual(['wash mid', 'clear'])
  await ui.unmount()
})

test('Later keeps the brief behind a /clear button, and View shows it again', async ($, on) => {
  const { state, runs, clock, ui, turnEnds } = await session($, on)
  await ui.press({ key: 'wash' })
  await ui.press({ key: 'wash-now' })
  state.bridge = answer({ briefWaiting: BRIEF })
  await turnEnds()
  await ui.press({ key: 'later' })
  expect(await textOf(ui)).toMatch(/to start fresh with your brief \(mid ~2\.1k\)/)
  expect((await ui.find({ key: 'clear' }))?.props.label).toBe('/clear')
  // View shows it again, open, with the same buttons.
  await ui.press({ key: 'view' })
  expect(await textOf(ui)).toMatch(/ {4}- Objective: retry webhooks/)
  expect((await ui.find({ key: 'clear' }))?.props.label).toBe('Clear & start fresh')
  await ui.unmount()
})

test('Discard runs /wash discard for that brief and the rows go back', async ($, on) => {
  const { state, runs, clock, ui, turnEnds } = await session($, on)
  await ui.press({ key: 'wash' })
  await ui.press({ key: 'wash-now' })
  state.bridge = answer({ briefWaiting: BRIEF })
  await turnEnds()
  await ui.press({ key: 'discard' })
  await clock.advance(100)
  expect(runs).toEqual(['wash mid', 'wash discard cd956f'])
  expect(await textOf(ui)).toMatch(/to compress & save context/)
  await ui.unmount()
})

test('after /clear the new session shows what carried over, until its first reply', async ($, on) => {
  const { state, clock, ui, turnEnds } = await session($, on)
  state.bridge = answer({ carriedOver: { ...BRIEF, brief: undefined, consumedAt: '2026-11-25T10:01:00.000Z' } })
  await $.session.end({ sessionId: 'S1', reason: 'clear', resume: { id: 'S1' } })
  await clock.advance(600)
  expect(await textOf(ui)).toMatch(/carried over ✓ Retry logic for payment webh… · ~180k → ~84k tokens/)
  state.bridge = answer()
  await turnEnds()
  expect(await textOf(ui)).toMatch(/to compress & save context/)
  await ui.unmount()
})

test('a /wash typed in the prompt box shows too', async ($, on) => {
  const { ui } = await session($, on)
  await $.prompt.submit({ text: '/wash light', wait: false, origin: { kind: 'composer' }, command: { name: 'wash', args: 'light' } })
  expect(await textOf(ui)).toMatch(/writing a light brief/)
  await ui.unmount()
})

test('the heartbeat says the rows cover the wash too once the bridge answers', async ($, on) => {
  const { beats, clock, ui } = await session($, on)
  await clock.advance(31_000)
  expect(beats.length > 0).toBe(true)
  expect(JSON.parse(beats[beats.length - 1] as string).covers).toEqual(['meter', 'wash'])
  await ui.unmount()
})

test('without npm Carwash the button offers the install command', async ($, on) => {
  const copied: string[] = []
  host(on, { npm: false })
  mock.clock(on)
  on('ui.copy', (_, e) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  expect((await ui.find({ key: 'setup' }))?.props.label).toBe('set up /wash')
  await ui.press({ key: 'setup' })
  expect(copied).toEqual(['npx context-carwash install'])
  await ui.unmount()
})

test('while a brief is written the spinner says Washing, Rinsing, Drying; the closing line says Washed', async ($, on) => {
  const { clock, ui } = await session($, on)
  await ui.press({ key: 'wash' })
  await ui.press({ key: 'wash-now' })
  await clock.advance(100)
  const spinner = async (mode: 'requesting' | 'responding' | 'thinking', word = 'Sauteing') => {
    const s = await $.ui.mount({ plugin: 'carwash', component: 'Spinner', surface: 'terminal', requestId: 'main', props: { word, message: null, suffix: '…', mode } })
    const text = JSON.stringify(await s.drawn())
    await s.unmount()
    return text
  }
  expect(await spinner('requesting')).toMatch(/Washing/)
  expect(await spinner('thinking')).toMatch(/Rinsing/)
  expect(await spinner('responding')).toMatch(/Drying/)
  await $.turn.complete({ turnId: 't', answer: '', durationMs: 14_000, isAborted: false, reason: 'answer' })
  const line = await $.ui.mount({ plugin: 'carwash', component: 'TurnDuration', surface: 'terminal', requestId: 'M9', props: { word: 'Baked', durationMs: 14_000 } })
  expect(JSON.stringify(await line.drawn())).toMatch(/Washed/)
  await line.unmount()
  await clock.advance(5_000)
  // Drawn again later, the same line keeps its word; another turn's line does not.
  const again = await $.ui.mount({ plugin: 'carwash', component: 'TurnDuration', surface: 'terminal', requestId: 'M9', props: { word: 'Baked', durationMs: 14_000 } })
  expect(JSON.stringify(await again.drawn())).toMatch(/Washed/)
  await again.unmount()
  const other = await $.ui.mount({ plugin: 'carwash', component: 'TurnDuration', surface: 'terminal', requestId: 'M10', props: { word: 'Baked', durationMs: 3000 } })
  expect(JSON.stringify(await other.drawn())).toMatch(/Baked/)
  await other.unmount()
  // Not washing: the spinner is Claude's own.
  expect(await spinner('responding')).toMatch(/Sauteing/)
  await ui.unmount()
})
