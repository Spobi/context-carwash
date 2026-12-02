// Types for rules.mjs, the copy of src/statusline/rules.mjs. Written by hand:
// test/plugin-sync.test.mjs checks that it declares exactly what rules.mjs
// exports. Change both together.

export type Ttl = '5m' | '1h'
export type Rgb = readonly [number, number, number] | number[]

export type FoundCache = {
  key: string
  at: number
  ttlMs: number
  model: string | null
  method: 'requests' | 'replies'
  cached: number
  read: number
  compactAt: number | null
}

export const SAFETY_MS: number
export const CHECK_GAP_MS: number
export const TTL_MS: Record<Ttl, number>
export function warnWindow(ttlMs: number): number
export function sameModel(a: unknown, b: unknown): boolean
export function requestTtl(cacheControl: unknown): Ttl | null
export function usageTtl(usage: unknown, lastTtl?: string | null): Ttl | null
export const MORE: unique symbol
export function resolveLines(lines: readonly string[], complete: boolean): FoundCache | null | typeof MORE
export function timeLeft(
  found: { at: number; ttlMs: number; model?: string | null } | null | undefined,
  now: number,
  currentModel?: string,
): { leftMs: number; ttlMs: number } | null
export function timerView(
  timer: { leftMs: number; ttlMs: number } | null | undefined,
  options?: { seconds?: boolean; warnMs?: number },
): { tone: 'plain' | 'amber' | 'red' | 'expired'; text: string } | null

export const FULL_AT: number
export const FULL: string
export function colorAt(pct: number): number[]
export const AMBER: number[]
export const RED: number[]
export const GREY: number[]
export function hex(rgb: Rgb): string
export function formatTokens(n: number): string

export const HINTS: readonly string[]
export const NUDGES: readonly string[]

export const LEVELS: readonly { name: 'light' | 'mid' | 'detailed'; share: number }[]
export const DEFAULT_LEVEL: 'mid'
export function capFor(level: string, used: number | null | undefined): number | null

export const HEARTBEAT_EVERY_MS: number
export const HEARTBEAT_STALE_MS: number
