// What the next message costs at API prices, warm or cold. Subscription plans
// don't pay per token, so the rows always say "at API prices" where there is
// room, and the cost setting can show multiples or tokens instead.
//
// From https://platform.claude.com/docs/en/about-claude/pricing, checked
// 2026-12-02. Check that page again whenever this table is edited. Standard
// prices: fast mode, batch and US-only inference cost differently.

// Base input price in dollars per million tokens, and what a cache hit costs
// as a share of it.
type Price = { input: number; read: number; longInput?: { over: number; input: number } }

export const PRICES_CHECKED = '2026-12-02'

const TABLE: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, read: 0.025 },
  'claude-mythos-5-2': { input: 8, read: 0.025 },
  'claude-fable-5-1': { input: 10, read: 0.025 },
  'claude-mythos-5-1': { input: 10, read: 0.025 },
  'claude-fable-5': { input: 10, read: 0.1 },
  'claude-mythos-5': { input: 10, read: 0.1 },
  'claude-opus-5-5': { input: 4, read: 0.05 },
  'claude-opus-5': { input: 5, read: 0.1 },
  'claude-opus-4-8': { input: 5, read: 0.1 },
  'claude-opus-4-7': { input: 5, read: 0.1 },
  'claude-opus-4-6': { input: 5, read: 0.1 },
  'claude-opus-4-5': { input: 5, read: 0.1 },
  'claude-sonnet-5-5': { input: 2, read: 0.05 },
  'claude-sonnet-5': { input: 2, read: 0.1 },
  'claude-sonnet-4-6': { input: 3, read: 0.1 },
  'claude-sonnet-4-5': { input: 3, read: 0.1 },
  // Haiku 5.5 is priced by prompt length: over 100,000 tokens, the higher price.
  'claude-haiku-5-5': { input: 0.1, read: 0.1, longInput: { over: 100_000, input: 0.5 } },
  'claude-haiku-4-5': { input: 1, read: 0.1 },
}

// Writing the cache costs this much of the base input price.
const WRITE = { '5m': 1.25, '1h': 2 } as const

// The table's entry for a model id as Claude Code reports it: a context tag
// such as [1m] and a date suffix are dropped, and the longest known name the
// id starts with wins.
export function priceOf(model: string): Price | null {
  const id = model.toLowerCase().replace(/\[[^\]]*\]$/, '')
  let best: string | null = null
  for (const name of Object.keys(TABLE)) {
    if ((id === name || id.startsWith(`${name}-`)) && (best === null || name.length > best.length)) best = name
  }
  return best === null ? null : (TABLE[best] ?? null)
}

export type NextCost = { warm: number; cold: number; times: number }

// The next message's cost for its prompt alone, in dollars: re-reading the
// cached conversation while warm, or writing all of it to the cache again
// once it has expired. Null for a model the table doesn't know.
export function nextCost(model: string, tokens: number, ttl: '5m' | '1h'): NextCost | null {
  const price = priceOf(model)
  if (price === null || !(tokens > 0)) return null
  const input = price.longInput && tokens > price.longInput.over ? price.longInput.input : price.input
  const warm = (tokens * input * price.read) / 1e6
  const cold = (tokens * input * WRITE[ttl]) / 1e6
  return { warm, cold, times: Math.round(cold / warm) }
}

// "$0.84", "$0.02", "<$0.01"
export function dollars(v: number): string {
  if (v < 0.005) return '<$0.01'
  return `$${v.toFixed(2)}`
}
