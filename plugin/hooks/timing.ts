// The cache timer on the plugin's side. The rules themselves are in
// shared/rules.mjs, a copy of the status line's, so the two always agree.
import type { EngineInterface } from 'claude-code'

import type { CarwashCache } from '../types'
import { CHECK_GAP_MS, MORE, SAFETY_MS, resolveLines, sameModel, timeLeft, timerView } from './shared/rules.mjs'

type $ = EngineInterface

// The end of a session file is read in steps, as the status line does. One
// $.fs.read answers at most 4 MiB, so that is as far back as it goes.
const FIRST_READ = 256 * 1024
const MAX_READ = 4 * 1024 * 1024

// The last cache write the session file shows, for a session whose requests
// the plugin did not see go out: a resume, or a reload mid-session. Null when
// there is nothing to time or the file can't be read.
export async function cacheFromFile($: $, path: string): Promise<CarwashCache | null> {
  let size: number
  try {
    size = (await $.fs.stat(path)).size
  } catch {
    return null
  }
  for (let bytes = FIRST_READ; ; bytes *= 4) {
    const length = Math.min(bytes, MAX_READ, size)
    const offset = size - length
    let text: string
    try {
      text = await $.fs.read(path, { offset, length })
    } catch {
      return null
    }
    // The first line is cut unless the read began at the start of the file.
    const lines = text.split('\n')
    if (offset > 0) lines.shift()
    const isWhole = offset === 0
    const isLast = isWhole || length >= MAX_READ
    const found = resolveLines(lines, isLast)
    if (found !== MORE) {
      if (!found || typeof found.model !== 'string') return null
      return { at: found.at, ttlMs: found.ttlMs, model: found.model, cached: found.cached }
    }
    if (isLast) return null
  }
}

// What the timer shows now: nothing, "in use" while Claude works, or the time
// left with its tone. `seconds` counts the last minute in seconds.
export type TimerNow =
  | { kind: 'none' }
  | { kind: 'working' }
  | { kind: 'timer'; tone: 'plain' | 'amber' | 'red' | 'expired'; text: string; leftMs: number; ttlMs: number }

export function timerNow(cache: CarwashCache | null, isExpired: boolean, now: number, isWorking = false, warnMs?: number): TimerNow {
  if (isWorking && cache !== null) return { kind: 'working' }
  const left = timeLeft(cache, now)
  if (left === null) return { kind: 'none' }
  const timer = isExpired ? { leftMs: 0, ttlMs: left.ttlMs } : left
  const view = timerView(timer, { seconds: true, warnMs })
  if (view === null) return { kind: 'none' }
  return { kind: 'timer', tone: view.tone, text: view.text, leftMs: timer.leftMs, ttlMs: timer.ttlMs }
}

// How long until the label changes: the next minute, or the next second in
// the last minute. Null once it has expired, when nothing changes until the
// next reply. The few extra milliseconds land the wake just past the edge.
export function nextChangeIn(leftMs: number): number | null {
  if (!Number.isFinite(leftMs) || leftMs <= 0) return null
  const step = leftMs <= 60_000 ? 1000 : 60_000
  const rest = leftMs % step
  return (rest === 0 ? step : rest) + 5
}

// The self-check, as the status line does it: a request sent after a pause
// the timer called warm shows whether the cache really survived. Counts only
// for a pause of a minute or more, on the same model.
export function checkPause(before: CarwashCache | null, at: number, model: string, read: number): 'warm' | 'missed' | null {
  if (before === null || before.cached <= 0) return null
  if (at - before.at < CHECK_GAP_MS) return null
  if (at > before.at + before.ttlMs - SAFETY_MS) return null
  if (!sameModel(before.model, model)) return null
  return read < before.cached / 2 ? 'missed' : 'warm'
}
