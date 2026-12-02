// The alert and auto-wash: off by default, and every guard on its own.
import { expect, mock, test } from 'claude-code/testing'

import { AUTO_LEAD_MS, AWAY_MS, alertDue, autoWashBlock } from './away'
import type { AwayInput } from './away'
import { MIN, band, host, reply, step, textOf } from './fixtures'

const SETTINGS = { motion: 'lively', cost: 'dollars', warnMinutes: 10, nudge: true, alert: 'off', alertMinutes: 5, autoWash: true, autoWashLevel: 'mid' } as const
const READY: AwayInput = {
  timer: { kind: 'timer', tone: 'red', text: '2m', leftMs: 2 * MIN, ttlMs: 60 * MIN },
  settings: SETTINGS,
  isBusy: false,
  now: 100 * MIN,
  lastPromptAt: 80 * MIN,
  lastAutoAt: 0,
  contextTokens: 120_000,
  wash: { kind: 'idle' },
  isConsented: true,
}

test('auto-wash runs only when every guard passes', () => {
  expect(autoWashBlock(READY)).toBe(null)
  expect(autoWashBlock({ ...READY, settings: { ...SETTINGS, autoWash: false } })).toBe('off')
  expect(autoWashBlock({ ...READY, isConsented: false })).toBe('not agreed to yet')
  expect(autoWashBlock({ ...READY, timer: { kind: 'none' } })).toBe('nothing timed')
  expect(autoWashBlock({ ...READY, timer: { kind: 'timer', tone: 'expired', text: 'expired', leftMs: 0, ttlMs: 60 * MIN } })).toBe('nothing timed')
  expect(autoWashBlock({ ...READY, timer: { kind: 'timer', tone: 'red', text: '1m', leftMs: MIN, ttlMs: 5 * MIN } })).toBe('five-minute cache')
  expect(autoWashBlock({ ...READY, timer: { kind: 'timer', tone: 'red', text: '4m', leftMs: AUTO_LEAD_MS + 1, ttlMs: 60 * MIN } })).toBe('not yet')
  expect(autoWashBlock({ ...READY, isBusy: true })).toBe('busy')
  expect(autoWashBlock({ ...READY, lastPromptAt: READY.now - AWAY_MS + 1 })).toBe('you are here')
  expect(autoWashBlock({ ...READY, contextTokens: 59_999 })).toBe('small context')
  expect(autoWashBlock({ ...READY, wash: { kind: 'washing', level: 'mid' } })).toBe('a wash or a brief already')
  // Never twice in a row: once per pause.
  expect(autoWashBlock({ ...READY, lastAutoAt: READY.lastPromptAt + 1 })).toBe('already washed this pause')
})

test('the alert comes once per cache window, at its time, while nothing else is going on', () => {
  const on = { ...READY, settings: { ...SETTINGS, alert: 'in-app' as const } }
  expect(alertDue({ ...READY }, 0, 1)).toBe(false)
  expect(alertDue(on, 0, 1)).toBe(true)
  expect(alertDue(on, 1, 1)).toBe(false)
  expect(alertDue({ ...on, isBusy: true }, 0, 1)).toBe(false)
  expect(alertDue({ ...on, timer: { kind: 'timer', tone: 'amber', text: '6m', leftMs: 6 * MIN, ttlMs: 60 * MIN } }, 0, 1)).toBe(false)
})

// A session whose cache was written at the start; the clock then runs on.
async function away($: any, on: any, draft = '', store: Record<string, unknown> = {}) {
  const toasts: string[] = []
  const runs: string[] = []
  host(on, { draft, store })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('turn.step', async function* () {
    return yield* reply()
  })
  on('ui.toast', (_: unknown, e: { text: string }) => (toasts.push(e.text), { value: undefined }))
  on('command.run', (_: unknown, e: { command: string; args: string }) => (runs.push(`${e.command} ${e.args}`), { text: '' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  return { clock, toasts, runs }
}

test('with nothing turned on, nothing happens while you are away', async ($, on) => {
  const { clock, toasts, runs } = await away($, on)
  await clock.advance(61 * MIN)
  expect(toasts).toEqual([])
  expect(runs).toEqual([])
})

test('the in-app alert comes five minutes before, once', { options: { alert: 'in-app' } }, async ($, on) => {
  const { clock, toasts } = await away($, on)
  await clock.advance(54 * MIN)
  expect(toasts).toEqual([])
  await clock.advance(MIN)
  expect(toasts).toEqual(["Carwash: the cache expires in 5 min. /wash now while it's still cheap."])
  await clock.advance(4 * MIN)
  expect(toasts.length).toBe(1)
})

test('auto-wash asks first, and then runs one /wash while you are away', { options: { autoWash: true } }, async ($, on) => {
  const { clock, runs } = await away($, on)
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  expect(await textOf(ui)).toMatch(/Auto-wash is on: when you have been away 10\+ minutes/)
  // Not agreed to: nothing runs.
  await clock.advance(58 * MIN)
  expect(runs).toEqual([])
  await ui.press({ key: 'consent-yes' })
  expect(await textOf(ui)).not.toMatch(/Auto-wash is on/)
  await ui.unmount()
})

test('agreed to, auto-wash runs once, three minutes before expiry', { options: { autoWash: true } }, async ($, on) => {
  const { clock, runs } = await away($, on, '', { autoWashConsent: true })
  await clock.advance(56 * MIN)
  expect(runs).toEqual([])
  await clock.advance(MIN + 100)
  expect(runs).toEqual(['wash mid'])
  await clock.advance(3 * MIN)
  expect(runs).toEqual(['wash mid'])
})

test('auto-wash waits while you are typing', { options: { autoWash: true } }, async ($, on) => {
  const { clock, runs } = await away($, on, 'half a thought', { autoWashConsent: true })
  await clock.advance(60 * MIN)
  expect(runs).toEqual([])
})
