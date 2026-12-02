// The motion: which frames a change plays, and when it plays none.
import { expect, mock, test } from 'claude-code/testing'

import { flipFrames } from './flip'
import { MIN, band, host, reply, step, textOf } from './fixtures'

test('a changed digit flips ▀ then ▄ then lands; neighbours follow a frame later', () => {
  expect(flipFrames('42m', '41m', 'lively')).toEqual(['4▀m', '4▄m', '41m'])
  expect(flipFrames('42m', '31m', 'lively')).toEqual(['4▀m', '▀▄m', '▄1m', '31m'])
  expect(flipFrames('42m', '41m', 'subtle')).toEqual(['4▄m', '41m'])
  expect(flipFrames('42m', '41m', 'off')).toEqual(['41m'])
})

test('a change of length or of anything but digits lands at once', () => {
  expect(flipFrames('10m', '9m', 'lively')).toEqual(['9m'])
  expect(flipFrames('9m', 'expired', 'lively')).toEqual(['expired'])
  expect(flipFrames('~84k', '~84k', 'lively')).toEqual(['~84k'])
  expect(flipFrames('~9.8k', '~9.9k', 'lively')).toEqual(['~9.▀k', '~9.▄k', '~9.9k'])
  expect(flipFrames('0:42', '0:41', 'lively')).toEqual(['0:4▀', '0:4▄', '0:41'])
})

// A reply 30 seconds before the start, so the timer reads 59m, then a minute
// later 58m: one digit changes.
async function timerFlip($: any, on: any, draft = '') {
  host(on, { draft })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('turn.step', async function* () {
    return yield* reply()
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await step($)
  await clock.advance(31_000)
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  const timer = async () => textOf(ui, await ui.drawn({ in: 'timer' }))
  expect(await timer()).toBe('59m')
  await clock.advance(MIN)
  return { ui, timer }
}

test('the timer flips when its minute changes, then rests', async ($, on) => {
  const { ui, timer } = await timerFlip($, on)
  const seen = [await timer()]
  for (let i = 0; i < 5; i++) {
    await ui.advance(45)
    seen.push(await timer())
  }
  // Each frame once, ending on the new minute; nothing after it moves.
  expect([...new Set(seen)]).toEqual(['59m', '5▀m', '5▄m', '58m'])
  await ui.unmount()
})

test('nothing moves while you type: the new minute lands at once', async ($, on) => {
  const { ui, timer } = await timerFlip($, on, 'half a thought')
  expect(await timer()).toBe('58m')
  await ui.unmount()
})

test('/carwash preview plays every change once, then shows the real rows again', async ($, on) => {
  host(on)
  const clock = mock.clock(on)
  on('command.run', () => ({ text: '' }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(), surface: 'terminal' })
  const before = await textOf(ui)
  expect(before).not.toMatch(/Cache Expiration/)
  await $.command.run({ command: 'carwash', args: 'preview', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(await textOf(ui)).toMatch(/Cache Expiration 42m/)
  const seen = new Set<string>()
  for (let i = 0; i < 12; i++) {
    await clock.advance(1500)
    await ui.advance(500)
    seen.add(await textOf(ui))
  }
  const all = [...seen].join('\n')
  expect(all).toMatch(/~131k  66%/)
  expect(all).toMatch(/Cache Expiration 10m/)
  expect(all).toMatch(/Cache Expiration 0:40/)
  expect(all).toMatch(/Cache Expiration expired/)
  // Over: the rows read the session again.
  expect(await textOf(ui)).toBe(before)
  await ui.unmount()
})
