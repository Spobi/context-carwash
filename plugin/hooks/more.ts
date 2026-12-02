// The More view: a few plain rows under the button, for when you want the
// detail behind the two rows.
//
//   context   ~84k of 200k · 42% · messages ~58k · system tools ~18k · …
//   cache     42m · warm until 4:41 PM · 1-hour cache · timed from each request
//   next msg  $0.02 while warm · about $0.84 once it expires · at API prices
//   session   41 replies · the cache held after all 9 pauses
import type { CarwashCache, CarwashContext, CarwashSession, CarwashSettings } from '../types'
import { dollars, nextCost } from './prices'
import { formatTokens } from './shared/rules.mjs'
import type { TimerNow } from './timing'

export type Part = { name: string; tokens: number }

export type MoreInput = {
  context: CarwashContext | null
  parts: Part[] | null
  cache: CarwashCache | null
  timer: TimerNow
  session: CarwashSession
  settings: CarwashSettings
  now: number
  // "4:41 PM" for a time in the plugin's clock.
  clock: (ms: number) => string
}

export type MoreLine = { label: string; text: string }

const sep = ' · '

export function contextLine(context: CarwashContext | null, parts: Part[] | null): string {
  if (!context?.tokens) return 'nothing measured yet: the first reply fills this in'
  const size = context.window ? ` of ${formatTokens(context.window)}` : ''
  const pct = context.percent !== null ? `${sep}${Math.round(context.percent)}%` : ''
  const top = (parts ?? [])
    .filter((p) => p.tokens >= 500)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 4)
    .map((p) => `${p.name.toLowerCase()} ~${formatTokens(p.tokens)}`)
  return [`~${formatTokens(context.tokens)}${size}${pct}`, ...top].join(sep)
}

export function cacheLine(input: MoreInput): string {
  const { timer, cache } = input
  if (timer.kind === 'working') return 'in use: each request renews it'
  if (timer.kind !== 'timer' || cache === null) return "not timed: no reply yet, or it can't be sure the cache is warm"
  const lifetime = timer.ttlMs >= 60 * 60_000 ? '1-hour cache' : '5-minute cache'
  const end = input.clock(cache.at + cache.ttlMs - 10_000)
  if (timer.tone === 'expired') {
    // Expired before its time: another model since the last reply.
    const why = cache.at + cache.ttlMs - 10_000 > input.now ? 'another model since the last reply' : `at ${end}`
    return `expired ${why}${sep}the next message writes it again`
  }
  return [timer.text, `warm until ${end}`, lifetime, 'timed from each request'].join(sep)
}

export function costLine(input: MoreInput): string | null {
  const { settings, context, cache, timer } = input
  if (settings.cost === 'off' || !context?.tokens) return null
  const tokens = formatTokens(context.tokens)
  const ttl = timer.kind === 'timer' && timer.ttlMs < 60 * 60_000 ? '5m' : '1h'
  const cost = cache ? nextCost(cache.model, context.tokens, ttl) : null
  if (settings.cost === 'tokens' || cost === null) return `re-reads ~${tokens} while warm${sep}writes ~${tokens} again once it expires`
  if (settings.cost === 'multiple') return `about ${cost.times}× the warm price once the cache expires (re-sends ~${tokens})`
  return `${dollars(cost.warm)} while warm${sep}about ${dollars(cost.cold)} once it expires${sep}at API prices`
}

export function sessionLine(session: CarwashSession): string {
  const replies = `${session.replies} ${session.replies === 1 ? 'reply' : 'replies'}`
  if (session.checked === 0) return `${replies}${sep}no pause long enough to check the cache yet`
  const held = session.checked - session.missed
  const pauses = `${session.checked} ${session.checked === 1 ? 'pause' : 'pauses'}`
  if (held === session.checked) return `${replies}${sep}the cache held after ${session.checked === 1 ? 'the one pause' : `all ${pauses}`}`
  return `${replies}${sep}the cache held after ${held} of ${pauses}`
}

export function moreLines(input: MoreInput): MoreLine[] {
  const lines: MoreLine[] = [
    { label: 'context', text: contextLine(input.context, input.parts) },
    { label: 'cache', text: cacheLine(input) },
  ]
  const cost = costLine(input)
  if (cost !== null) lines.push({ label: 'next msg', text: cost })
  lines.push({ label: 'session', text: sessionLine(input.session) })
  return lines
}
