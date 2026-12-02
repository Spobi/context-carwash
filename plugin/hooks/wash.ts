// Washing from the rows. Washing itself stays npm Carwash's job: the plugin
// runs the same /wash you would type, Carwash's hooks write and keep the
// brief, and the plugin asks `carwash bridge` what came of it. It never reads
// Carwash's own files, whose layout can change between versions.
import type { EngineInterface } from 'claude-code'

import type { CarwashBrief, CarwashLevel } from '../types'

type $ = EngineInterface

// What `carwash bridge --json` answers (schema 1). Fields only ever grow.
export type BridgeBrief = { id: string; title: string; level: string | null; tokens: number | null; used: number | null; createdAt: string; brief?: string }
export type Bridge = {
  schema: number
  version: string
  washing: { level: string } | null
  briefWaiting: (BridgeBrief & { brief: string }) | null
  carriedOver: BridgeBrief | null
  stats: { washes: number; delivered: number; notResent: number; likely: number; briefCost: number; since: string | null; days: number } | null
}

// Run npm Carwash's bridge for this session. Null when npm Carwash is missing
// or too old to have one (0.2.7 and before), or it fails: the rows then wash
// the plain way, with no brief review.
export async function runBridge($: $, home: string, sessionId: string, withStats = false): Promise<Bridge | null> {
  let node = 'node'
  try {
    const install = JSON.parse(await $.fs.read(`${home}/install.json`)) as { node?: unknown }
    if (typeof install.node === 'string' && install.node) node = install.node
  } catch {
    return null
  }
  const argv = [node, `${home}/app/bin/carwash.mjs`, 'bridge', '--json', '--session', sessionId, ...(withStats ? ['--stats'] : [])]
  try {
    const r = await $.process.run(argv, { timeoutMs: withStats ? 30_000 : 10_000 })
    if (r.exitCode !== 0) return null
    const out = JSON.parse(r.stdout.trim().split('\n').pop() ?? '') as Bridge
    return out && typeof out.schema === 'number' && out.schema >= 1 ? out : null
  } catch {
    return null
  }
}

// A brief's sections, from its "## Name" headings, for the review rows.
export function briefOf(b: BridgeBrief & { brief?: string }): CarwashBrief {
  const sections: { name: string; lines: string[] }[] = []
  for (const line of (b.brief ?? '').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) sections.push({ name: heading[1] as string, lines: [] })
    else if (sections.length && line.trim()) sections[sections.length - 1]?.lines.push(line.replace(/\s+$/, ''))
  }
  return { id: b.id, title: b.title, level: b.level, tokens: b.tokens, used: b.used, sections }
}

// The keep chips: a short name on the button, and the words /wash is given.
export const KEEPS = [
  { id: 'errors', name: 'exact errors', note: 'keep the exact error messages' },
  { id: 'commands', name: 'commands', note: 'keep the commands I ran and their results' },
  { id: 'paths', name: 'file paths', note: 'keep the file paths and line numbers' },
  { id: 'questions', name: 'open questions', note: 'keep the open questions' },
] as const

// How detailed a brief is, as the wash form offers it: the name /wash takes,
// the name shown, and what that brief holds, in words that need no manual.
export const DETAIL = [
  { level: 'light', name: 'Light', holds: 'just the goal, where things stand and the next step' },
  { level: 'mid', name: 'Mid', holds: 'goal, state, next step + decisions, constraints, pitfalls' },
  { level: 'detailed', name: 'Detailed', holds: 'all of Mid + reasoning, history, test results, a checklist' },
] as const

// The /wash arguments: how detailed, then what to keep, the boxes ticked
// first and then your own words.
export function washArgs(level: CarwashLevel, keep: readonly string[], note = ''): string {
  const own = note.replace(/\s+/g, ' ').trim()
  const notes = [...KEEPS.filter((k) => keep.includes(k.id)).map((k) => k.note), ...(own ? [own] : [])]
  return notes.length ? `${level} ${notes.join('; ')}` : level
}

// What a /wash that was submitted asks for: a wash at a level, or one of the
// other verbs (discard, load, stats, help), which write no brief.
export function washAsked(args: string): { level: string } | { verb: string } {
  const first = args.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  if (['discard', 'load', 'stats', 'help'].includes(first)) return { verb: first }
  return { level: ['light', 'mid', 'detailed'].includes(first) ? first : 'mid' }
}
