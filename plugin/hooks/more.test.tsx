// The More view, the price table and the settings.
import { expect, mock, test } from 'claude-code/testing'

import { MIN, band, host, reply, step, textOf } from './fixtures'
import { dollars, nextCost, priceOf } from './prices'

test('prices come from the dated table, by model id', () => {
  expect(priceOf('claude-opus-5-5')).toEqual({ input: 4, read: 0.05 })
  expect(priceOf('claude-opus-5-5[1m]')).toEqual({ input: 4, read: 0.05 })
  expect(priceOf('claude-opus-5')).toEqual({ input: 5, read: 0.1 })
  expect(priceOf('claude-sonnet-5-5-20261001')).toEqual({ input: 2, read: 0.05 })
  expect(priceOf('claude-fable-5-2')).toEqual({ input: 8, read: 0.025 })
  expect(priceOf('some-other-model')).toBe(null)
})

test('the next message: a cache read while warm, the whole prompt written again once it expires', () => {
  // Opus 5.5: $4 base, reads 0.05x, a one-hour write 2x.
  const opus = nextCost('claude-opus-5-5', 100_000, '1h')
  const cents = (v: number | undefined) => Math.round((v ?? NaN) * 10_000) / 10_000
  expect(cents(opus?.warm)).toBe(0.02)
  expect(cents(opus?.cold)).toBe(0.8)
  expect(opus?.times).toBe(40)
  expect(cents(nextCost('claude-opus-5-5', 100_000, '5m')?.cold)).toBe(0.5)
  // Haiku 5.5 costs more past 100,000 tokens of prompt.
  expect(cents(nextCost('claude-haiku-5-5', 50_000, '1h')?.cold)).toBe(0.01)
  expect(cents(nextCost('claude-haiku-5-5', 200_000, '1h')?.cold)).toBe(0.2)
  expect(nextCost('unknown', 100_000, '1h')).toBe(null)
  expect(dollars(0.841)).toBe('$0.84')
  expect(dollars(0.001)).toBe('<$0.01')
})

const PARTS = [
  { name: 'Messages', tokens: 58_000, color: 'x', isDeferred: false, kind: 'used' as const },
  { name: 'System tools', tokens: 18_000, color: 'x', isDeferred: false, kind: 'used' as const },
  { name: 'Free space', tokens: 116_000, color: 'x', isDeferred: false, kind: 'free' as const },
]

async function opened($: any, on: any) {
  host(on, { parts: PARTS })
  on('turn.step', async function* () {
    return yield* reply()
  })
  const clock = mock.clock(on, { now: 1_000_000 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  await ui.press({ key: 'more' })
  return { ui, clock }
}

test('More opens a few rows of detail and Less closes them', async ($, on) => {
  const { ui } = await opened($, on)
  const text = await textOf(ui)
  expect(text).toMatch(/context   ~84k of 200k · 42% · messages ~58k · system tools ~18k/)
  expect(text).not.toMatch(/free space/)
  expect(text).toMatch(/cache     59m · warm until .+ · 1-hour cache · timed from each request/)
  expect(text).toMatch(/next msg  \$0\.02 while warm · about \$0\.67 once it expires · at API prices/)
  expect(text).toMatch(/session   0 replies · no pause long enough to check the cache yet/)
  expect((await ui.find({ key: 'more' }))?.props.label).toBe('Less')
  await ui.press({ key: 'more' })
  expect(await textOf(ui)).not.toMatch(/next msg/)
  await ui.unmount()
})

test('a pause the cache survived is counted for the session', async ($, on) => {
  const { ui, clock } = await opened($, on)
  await clock.advance(5 * MIN)
  await step($)
  expect(await textOf(ui)).toMatch(/the cache held after the one pause/)
  await ui.unmount()
})

test('with cost as a multiple', { options: { cost: 'multiple' } }, async ($, on) => {
  const { ui } = await opened($, on)
  expect(await textOf(ui)).toMatch(/next msg  about 40× the warm price once the cache expires \(re-sends ~84k\)/)
  await ui.unmount()
})

test('with cost as tokens', { options: { cost: 'tokens' } }, async ($, on) => {
  const { ui } = await opened($, on)
  expect(await textOf(ui)).toMatch(/next msg  re-reads ~84k while warm · writes ~84k again once it expires/)
  await ui.unmount()
})

test('with cost off', { options: { cost: 'off' } }, async ($, on) => {
  const { ui } = await opened($, on)
  expect(await textOf(ui)).not.toMatch(/next msg/)
  await ui.unmount()
})

test('warn 20 minutes ahead: amber from 20m, red from 10m', { options: { warnMinutes: 20 } }, async ($, on) => {
  const { ui, clock } = await opened($, on)
  // 20m20s left: not yet.
  await clock.advance(39 * MIN + 30_000)
  await ui.advance(500)
  expect(await textOf(ui)).toMatch(/Cache Expiration 20m to compress/)
  await clock.advance(MIN)
  await ui.advance(500)
  expect(await textOf(ui)).toMatch(/Cache Expiration 19m now while it's still cheap/)
  await ui.unmount()
})

test('with the nudge off, the last stretch keeps the plain words', { options: { nudge: false } }, async ($, on) => {
  const { ui, clock } = await opened($, on)
  await clock.advance(52 * MIN)
  await ui.advance(500)
  const text = await textOf(ui)
  expect(text).toMatch(/Cache Expiration 7m/)
  expect(text).not.toMatch(/still cheap/)
  await ui.unmount()
})

const PANE = {
  plugin: 'carwash',
  component: 'Pane',
  requestId: 'carwash',
  props: { title: 'Carwash', isFocused: true, bodyColumns: 75, placement: 'inline', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

test('/carwash opens the panel; a pick there is saved to /config and the rows follow at once', async ($, on) => {
  host(on)
  const clock = mock.clock(on)
  const saved: [string, unknown][] = []
  const opened: string[] = []
  on('ui.open', (_, e) => (opened.push(e.id), { value: { isPlaced: true } }))
  on('config.set', (_, e) => (saved.push([e.key, e.value]), { value: e.value }))
  on('command.run', () => ({ text: '' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'carwash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(opened).toEqual(['carwash'])
  void clock

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await textOf(pane)).toMatch(/This session   0 replies/)
  await pane.select({ key: 'warnMinutes', value: '20' })
  await pane.select({ key: 'nudge', value: 'false' })
  expect(saved).toEqual([
    ['carwash.warnMinutes', 20],
    ['carwash.nudge', false],
  ])
  expect((await pane.find({ key: 'nudge' }))?.props.value).toBe('false')
  await pane.unmount()
})

test('the panel fills in the wash totals from npm Carwash', async ($, on) => {
  host(on, { bridge: () => ({ schema: 1, version: '0.3.0', washing: null, briefWaiting: null, carriedOver: null, stats: { washes: 23, delivered: 20, notResent: 1_600_000, likely: 1_284_331, briefCost: 40_000, since: '2026-10-04T12:00:00.000Z', days: 52 } }) })
  const clock = mock.clock(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('command.run', () => ({ text: '' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'carwash', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await clock.advance(10)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await textOf(pane)).toMatch(/All washes     23 briefs since 4 Oct · ~1\.3M tokens not re-sent \(at most ~1\.6M\)/)
  await pane.unmount()
})
