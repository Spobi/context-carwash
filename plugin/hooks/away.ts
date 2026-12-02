// For when you step away: one alert before the cache expires, and, if you
// turn it on and agree to it, an auto-wash that writes the brief while
// reading the conversation is still cheap. Both are off by default.
//
// Auto-wash only ever runs /wash. It never clears: when you come back, the
// brief waits for you to start fresh, view it, discard it, or carry on. It
// runs once per pause, never in a loop, and never just to keep the cache warm.
import type { CarwashSettings, CarwashWash } from '../types'
import type { TimerNow } from './timing'

const MIN = 60_000

// Auto-wash runs this long before the cache expires.
export const AUTO_LEAD_MS = 3 * MIN
// You count as away once your last prompt is this old.
export const AWAY_MS = 10 * MIN
// Below this, an expired cache costs too little to bother.
export const AUTO_MIN_TOKENS = 60_000

export type AwayInput = {
  timer: TimerNow
  settings: CarwashSettings
  // Claude is working, a dialog is up, or the prompt box holds a draft.
  isBusy: boolean
  now: number
  lastPromptAt: number
  lastAutoAt: number
  contextTokens: number | null
  wash: CarwashWash
  isConsented: boolean
}

// The alert is due once per cache window, alertMinutes before it expires,
// while nothing else is going on.
export function alertDue(i: AwayInput, alertedFor: number, cacheAt: number): boolean {
  if (i.settings.alert === 'off' || i.timer.kind !== 'timer' || i.timer.tone === 'expired') return false
  if (alertedFor === cacheAt || i.isBusy) return false
  return i.timer.leftMs <= i.settings.alertMinutes * MIN
}

// Why auto-wash won't run now, or null when it should. Every guard must pass.
export function autoWashBlock(i: AwayInput): string | null {
  if (!i.settings.autoWash) return 'off'
  if (!i.isConsented) return 'not agreed to yet'
  if (i.timer.kind !== 'timer' || i.timer.tone === 'expired') return 'nothing timed'
  // The five-minute cache would fire constantly.
  if (i.timer.ttlMs < 60 * MIN) return 'five-minute cache'
  if (i.timer.leftMs > AUTO_LEAD_MS) return 'not yet'
  if (i.isBusy) return 'busy'
  if (i.now - i.lastPromptAt < AWAY_MS) return 'you are here'
  if ((i.contextTokens ?? 0) < AUTO_MIN_TOKENS) return 'small context'
  if (i.wash.kind !== 'idle') return 'a wash or a brief already'
  // Once per pause: never two in a row without a prompt of yours between.
  if (i.lastAutoAt >= i.lastPromptAt) return 'already washed this pause'
  return null
}

export function alertText(minutes: number): string {
  return `Carwash: the cache expires in ${minutes} min. /wash now while it's still cheap.`
}
