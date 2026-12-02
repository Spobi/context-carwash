// Context Carwash, the Claude Code plugin: two rows above the prompt with the
// context in use, a live cache timer and the /wash button. The npm package
// stays the base: it installs /wash and its hooks, and its status line steps
// aside while these rows are up (the heartbeat below).
//
// The one rule that beats every other: never show the cache as warm when it
// might not be. When in doubt, the timer hides.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, TurnUsage } from 'claude-code'

import type { CarwashCache, CarwashContext, CarwashLevel, CarwashSession, CarwashSettings, CarwashWash } from '../types'
import { drawBand } from './band'
import { moreLines } from './more'
import { PANE_ID, configValue, drawPanel } from './panel'
import { briefOf, runBridge, washArgs, washAsked } from './wash'
import { alertDue, alertText, autoWashBlock } from './away'
import type { Field } from './panel'
import type { BandState } from './band'
import type { Motion } from './flip'
import { HEARTBEAT_EVERY_MS, TTL_MS, sameModel, usageTtl } from './shared/rules.mjs'
import { cacheFromFile, checkPause, nextChangeIn, timerNow } from './timing'
import type { TimerNow } from './timing'

type $ = EngineInterface
type Timer = { cancel: () => void }

// The values in $.state. Everything a drawing reads lives there, not in module
// variables, because a reload (a settings change, an update) starts the module
// over and keeps only $.state and $.store. Bump a shape tag when the code's
// idea of that value changes: a reload then reads the old value as absent.
const cacheAtom = atom({ plugin: 'carwash', key: 'cache' } as const, null, { shape: 'cache-1' })
const contextAtom = atom({ plugin: 'carwash', key: 'context' } as const, null, { shape: 'context-1' })
const expiredAtom = atom({ plugin: 'carwash', key: 'isExpired' } as const, false)
const labelAtom = atom({ plugin: 'carwash', key: 'label' } as const, '')
const IDLE: CarwashWash = { kind: 'idle' }
const washAtom = atom({ plugin: 'carwash', key: 'wash' } as const, IDLE, { shape: 'wash-2' })
const bridgeAtom = atom({ plugin: 'carwash', key: 'hasBridge' } as const, false)
const levelAtom = atom({ plugin: 'carwash', key: 'lastLevel' } as const, 'mid')
const washEndedAtom = atom({ plugin: 'carwash', key: 'washEndedAt' } as const, 0)
const washLinesAtom = atom({ plugin: 'carwash', key: 'washLines' } as const, [] as string[])
const lastPromptAtom = atom({ plugin: 'carwash', key: 'lastPromptAt' } as const, 0)
const lastAutoAtom = atom({ plugin: 'carwash', key: 'lastAutoAt' } as const, 0)
const alertedAtom = atom({ plugin: 'carwash', key: 'alertedFor' } as const, 0)
const consentAtom = atom({ plugin: 'carwash', key: 'isConsented' } as const, false)
const statsAtom = atom({ plugin: 'carwash', key: 'stats' } as const, null, { shape: 'stats-1' })

// While a brief is being written, Claude's spinner says so, one word per stage
// of the turn: the request going out, the thinking, the writing.
const WASH_WORDS = { requesting: 'Washing', thinking: 'Rinsing', 'tool-input': 'Rinsing', 'tool-use': 'Rinsing', responding: 'Drying' } as const
const previewAtom = atom({ plugin: 'carwash', key: 'preview' } as const, -1)
const openAtom = atom({ plugin: 'carwash', key: 'isOpen' } as const, false)
const NO_SESSION: CarwashSession = { replies: 0, checked: 0, missed: 0 }
const sessionAtom = atom({ plugin: 'carwash', key: 'session' } as const, NO_SESSION, { shape: 'session-1' })
const partsAtom = atom({ plugin: 'carwash', key: 'parts' } as const, null, { shape: 'parts-1' })
const DEFAULTS: CarwashSettings = { motion: 'lively', cost: 'dollars', warnMinutes: 10, nudge: true, alert: 'off', alertMinutes: 5, autoWash: false, autoWashLevel: 'mid' }
const settingsAtom = atom({ plugin: 'carwash', key: 'settings' } as const, DEFAULTS, { shape: 'settings-1' })

// Module variables hold only timers and what a reload can work out again.
let tick: Timer | undefined
let heartbeat: Timer | undefined
let previewing: Timer | undefined
// Whether the rows were on screen at their last draw (not collapsed).
let isShown = false
// Whether npm Carwash is installed, so its folder is there to write into.
let hasNpm = false
// The one-hour cache's last stretch, from the warnMinutes setting.
let warnMs = 10 * 60_000
// A main turn is running; a survey or question holds the band.
let isTurnRunning = false
let hasDialog = false

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

async function carwashHome($: $) {
  return (await $.env.get('CARWASH_HOME')) ?? `${(await $.env.get('HOME')) ?? ''}/.carwash`
}

// Work out what the timer says now, write it only when the words changed, and
// sleep until they next change: the next minute, or the next second in the
// last minute. Nothing runs while the words stay the same.
async function relabel($: $) {
  tick?.cancel()
  tick = undefined
  const now = await $.clock.now()
  const timer = timerNow(await read($, cacheAtom), await read($, expiredAtom), now, false, warnMs)
  const label = timer.kind === 'timer' ? `${timer.tone} ${timer.text}` : timer.kind
  if ((await read($, labelAtom)) !== label) await update($, labelAtom, () => label)
  if (timer.kind !== 'timer') return
  await checkAway($, timer, now)
  const wait = nextChangeIn(timer.leftMs)
  if (wait !== null) tick = $.clock.after(wait, () => void relabel($))
}

// At each tick of the timer: is the alert due, or an auto-wash? Both are off
// unless you turn them on, and auto-wash also waits for your yes.
async function checkAway($: $, timer: TimerNow, now: number) {
  const settings = await read($, settingsAtom)
  if (settings.alert === 'off' && !settings.autoWash) return
  const cache = await read($, cacheAtom)
  if (cache === null) return
  const draft = await $.prompt.read()
  const input = {
    timer,
    settings,
    isBusy: isTurnRunning || hasDialog || draft.text.trim() !== '',
    now,
    lastPromptAt: await read($, lastPromptAtom),
    lastAutoAt: await read($, lastAutoAtom),
    contextTokens: (await read($, contextAtom))?.tokens ?? null,
    wash: await read($, washAtom),
    isConsented: await read($, consentAtom),
  }
  if (alertDue(input, await read($, alertedAtom), cache.at)) {
    await update($, alertedAtom, () => cache.at)
    const text = alertText(settings.alertMinutes)
    if (settings.alert === 'notification') await $.ui.notify(text).catch(() => $.ui.toast(text))
    else $.ui.toast(text)
  }
  if (autoWashBlock(input) === null) {
    await update($, lastAutoAtom, () => now)
    await update($, washAtom, (): CarwashWash => ({ kind: 'washing', level: settings.autoWashLevel, autoAt: now }))
    runLater($, 'wash', settings.autoWashLevel)
  }
}

// The context in use, as the status line has it. Written only when it changed.
async function refreshContext($: $) {
  const { context } = await $.session.usage()
  const next: CarwashContext = {
    tokens: isCount(context.tokens) && context.tokens > 0 ? context.tokens : null,
    window: isCount(context.window) && context.window > 0 ? context.window : null,
    percent: isCount(context.percent) ? context.percent : null,
  }
  const before = await read($, contextAtom)
  if (JSON.stringify(before) !== JSON.stringify(next)) await update($, contextAtom, () => next)
}

// What the session file says, for requests the plugin didn't see go out: a
// resume, a reload mid-session, a /resume or /clear switching sessions.
async function loadFromFile($: $) {
  const { transcriptPath } = await $.session.info()
  const found = transcriptPath ? await cacheFromFile($, transcriptPath) : null
  await update($, cacheAtom, () => found)
  await relabel($)
}

// The heartbeat: while the rows are on screen, tell npm Carwash's status line
// to leave out its meter for this session. If the plugin stops, the file goes
// stale within 90 seconds and the status line shows the meter again.
async function beat($: $) {
  if (!isShown || !hasNpm) return
  const id = await $.session.id()
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(id)) return
  const home = await carwashHome($)
  // With npm Carwash's bridge the rows follow a wash too, so the status line
  // can leave out its "washing…" and "Brief ready" words as well.
  const covers = (await read($, bridgeAtom)) ? ['meter', 'wash'] : ['meter']
  const text = JSON.stringify({ at: await $.clock.now(), covers })
  await $.fs.write(`${home}/sessions/${id}.band.json`, text).catch(() => undefined)
}

// The self-check: a request sent after a pause the timer called warm shows
// whether the cache survived it. Counts only, kept for `carwash doctor`.
async function countCheck($: $, verdict: 'warm' | 'missed') {
  const raw = await $.store.get('checks')
  const old = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const checks = {
    checked: (isCount(old.checked) ? old.checked : 0) + 1,
    missed: (isCount(old.missed) ? old.missed : 0) + (verdict === 'missed' ? 1 : 0),
  }
  await $.store.set('checks', checks)
  await update($, sessionAtom, (s) => ({ ...s, checked: s.checked + 1, missed: s.missed + (verdict === 'missed' ? 1 : 0) }))
  if (hasNpm) {
    const home = await carwashHome($)
    const text = `${JSON.stringify({ ...checks, updatedAt: new Date(await $.clock.now()).toISOString() })}\n`
    await $.fs.write(`${home}/plugin-checks.json`, text).catch(() => undefined)
  }
}

// One main-conversation request came back: it set the cache's lifetime from
// the moment it was sent.
async function onStep($: $, at: number, usage: TurnUsage) {
  const before = await read($, cacheAtom)
  const read5m = before !== null && sameModel(before.model, usage.model) ? (before.ttlMs === TTL_MS['5m'] ? '5m' : '1h') : null
  const ttl = usageTtl(usage, read5m)
  const cached = (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
  const verdict = checkPause(before, at, usage.model, usage.cache_read_input_tokens ?? 0)
  if (verdict !== null) await countCheck($, verdict)
  const next: CarwashCache | null = ttl !== null && cached > 0 ? { at, ttlMs: TTL_MS[ttl], model: usage.model, cached } : null
  await update($, cacheAtom, () => next)
  if (await read($, expiredAtom)) await update($, expiredAtom, () => false)
  await relabel($)
}

// Run a slash command a moment later, outside the press or hook that asked,
// so the run is not one that press waits on.
function runLater($: $, command: string, args: string) {
  $.clock.after(50, () => {
    void $.command.run({ command, args }).catch((err: unknown) => {
      const text = /unknown/i.test(errText(err))
        ? "Carwash: /wash isn't installed here. Run npx context-carwash install, then start a new session."
        : `Carwash: /${command} didn't start (${errText(err)})`
      $.ui.toast(text)
    })
  })
}

// Ask npm Carwash where this session's wash stands, and show that. A wash
// that just finished opens its brief for review; one found later (a reload,
// a resume) waits behind the /clear button.
async function syncWash($: $) {
  if (!hasNpm) return
  const id = await $.session.id()
  const b = await runBridge($, await carwashHome($), id)
  await update($, bridgeAtom, () => b !== null)
  const now = await read($, washAtom)
  if (b === null) {
    // An npm Carwash with no bridge (0.2.7 and before): its status line says
    // what came of the wash, and the rows go back to normal.
    if (now.kind !== 'idle' && now.kind !== 'compose') await update($, washAtom, () => IDLE)
    return
  }
  let next: CarwashWash = now
  if (b.washing) next = { kind: 'washing', level: b.washing.level }
  else if (b.briefWaiting) {
    const brief = briefOf(b.briefWaiting)
    if (now.kind === 'review' && now.brief.id === brief.id) next = now
    // A wash that just finished shows its brief, open, with the button to
    // start fresh: one flow from /wash to the fresh session.
    else if (now.kind === 'washing') next = { kind: 'review', brief, open: brief.sections.map((s) => s.name), ...(now.autoAt ? { autoAt: now.autoAt } : {}) }
    else next = { kind: 'waiting', brief, ...('autoAt' in now && now.autoAt ? { autoAt: now.autoAt } : {}) }
    // Back from a pause to a brief auto-wash wrote: say so where you'll see it.
    if (now.kind === 'washing' && now.autoAt && (await read($, settingsAtom)).alert === 'notification') {
      await $.ui.notify('Carwash: auto-washed while you were away. Your brief is ready; nothing was cleared.').catch(() => undefined)
    }
  } else if (b.carriedOver && (await read($, sessionAtom)).replies === 0) {
    const c = b.carriedOver
    next = { kind: 'arrived', title: c.title, level: c.level, tokens: c.tokens, used: c.used }
  } else if (now.kind !== 'compose') next = IDLE
  if (JSON.stringify(next) !== JSON.stringify(now)) await update($, washAtom, () => next)
}

// /wash opens the wash form; its own Wash now button runs the same /wash as
// typing it, which Carwash's own hooks answer. So a stray key or click never
// spends tokens, and no button does two jobs. The form stays until Wash now,
// Cancel, or a message you send.
async function openForm($: $) {
  const wash = await read($, washAtom)
  if (wash.kind !== 'idle' && wash.kind !== 'arrived') return
  const level = await read($, levelAtom)
  await update($, washAtom, (): CarwashWash => ({ kind: 'compose', level, keep: [], note: '' }))
}

async function washNow($: $, note?: string) {
  const wash = await read($, washAtom)
  if (wash.kind !== 'compose') return
  await update($, levelAtom, () => wash.level)
  await update($, washAtom, (): CarwashWash => ({ kind: 'washing', level: wash.level }))
  runLater($, 'wash', washArgs(wash.level, wash.keep, note ?? wash.note))
}

async function closeForm($: $) {
  const wash = await read($, washAtom)
  if (wash.kind === 'compose') await update($, washAtom, () => IDLE)
}

// Every button on the rows comes here by its key, and the wash form's text
// field with its text.
async function press($: $, key: string, value?: string) {
  const wash = await read($, washAtom)
  if (key === 'wash') return openForm($)
  if (key === 'wash-now') return washNow($)
  if (key === 'note-submit') return washNow($, value ?? '')
  if (key === 'cancel') return closeForm($)
  if (key === 'more') return toggleMore($)
  if (key === 'consent-yes') {
    await $.store.set('autoWashConsent', true)
    return update($, consentAtom, () => true)
  }
  if (key === 'consent-no') return pick($, 'autoWash', 'false')
  if (key === 'setup') {
    await $.ui.copy({ text: 'npx context-carwash install' }).catch(() => undefined)
    $.ui.toast('Carwash: copied "npx context-carwash install". Run it in a terminal, then start a new session to get /wash.')
    return
  }
  if (wash.kind === 'compose' && key.startsWith('level-')) {
    const level = key.slice('level-'.length) as CarwashLevel
    return update($, washAtom, (): CarwashWash => ({ ...wash, level }))
  }
  if (wash.kind === 'compose' && key === 'note') return update($, washAtom, (): CarwashWash => ({ ...wash, note: value ?? '' }))
  if (wash.kind === 'compose' && key.startsWith('keep-')) {
    const id = key.slice('keep-'.length)
    const keep = wash.keep.includes(id) ? wash.keep.filter((k) => k !== id) : [...wash.keep, id]
    return update($, washAtom, (): CarwashWash => ({ ...wash, keep }))
  }
  if (wash.kind === 'review' && key.startsWith('section-')) {
    const name = key.slice('section-'.length)
    const open = wash.open.includes(name) ? wash.open.filter((n) => n !== name) : [...wash.open, name]
    return update($, washAtom, (): CarwashWash => ({ ...wash, open }))
  }
  if ((wash.kind === 'review' || wash.kind === 'waiting') && key === 'clear') {
    // Your press, your decision: /clear, and Carwash starts the fresh session
    // with the brief. The old session stays in /resume.
    return runLater($, 'clear', '')
  }
  if (wash.kind === 'review' && key === 'later') return update($, washAtom, (): CarwashWash => ({ kind: 'waiting', brief: wash.brief, ...(wash.autoAt ? { autoAt: wash.autoAt } : {}) }))
  if (wash.kind === 'waiting' && key === 'view') {
    return update($, washAtom, (): CarwashWash => ({ kind: 'review', brief: wash.brief, open: wash.brief.sections.map((s) => s.name), ...(wash.autoAt ? { autoAt: wash.autoAt } : {}) }))
  }
  if (wash.kind === 'review' && key === 'copy') {
    const text = [`# ${wash.brief.title}`, ...wash.brief.sections.flatMap((s) => ['', `## ${s.name}`, ...s.lines])].join('\n')
    await $.ui.copy({ text }).catch(() => undefined)
    $.ui.toast('Carwash: brief copied.')
    return
  }
  if (wash.kind === 'review' && key === 'discard') {
    await update($, washAtom, () => IDLE)
    return runLater($, 'wash', `discard ${wash.brief.id}`)
  }
  return undefined
}

// What fills the context, from the free local estimate (no request is made).
// Fetched only while the More view is open.
async function refreshParts($: $) {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  const parts = (context.breakdown?.categories ?? []).filter((c) => c.kind === 'used').map((c) => ({ name: c.name, tokens: c.tokens }))
  await update($, partsAtom, () => parts)
}

async function toggleMore($: $) {
  const isOpen = !(await read($, openAtom))
  await update($, openAtom, () => isOpen)
  if (isOpen) await refreshParts($)
}


// After /clear or /resume the session is another one: start over from its file.
async function afterSwitch($: $) {
  await loadFromFile($)
  await refreshContext($)
  await syncWash($)
  await beat($)
}

// /carwash preview: every kind of change once, a step every 1.5 seconds, so
// the motion can be judged side by side. Then the real rows come back.
const MIN = 60_000
const PREVIEW: { context: CarwashContext; leftMs: number }[] = [
  { context: { tokens: 84_000, window: 200_000, percent: 42 }, leftMs: 42 * MIN + 30_000 },
  { context: { tokens: 84_000, window: 200_000, percent: 42 }, leftMs: 41 * MIN + 30_000 },
  { context: { tokens: 96_000, window: 200_000, percent: 48 }, leftMs: 41 * MIN },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 40 * MIN },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 10 * MIN },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 4 * MIN + 30_000 },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 42_500 },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 41_500 },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 40_500 },
  { context: { tokens: 131_000, window: 200_000, percent: 66 }, leftMs: 0 },
]
const PREVIEW_STEP_MS = 1500

function previewState(step: number): BandState | null {
  const at = PREVIEW[step]
  if (at === undefined) return null
  const cache = { at: 0, ttlMs: 60 * MIN, model: 'preview', cached: 1 }
  return { context: at.context, timer: timerNow(cache, false, 60 * MIN - at.leftMs - 10_000), wash: IDLE, nudge: true }
}

async function startPreview($: $) {
  previewing?.cancel()
  await update($, previewAtom, () => 0)
  previewing = $.clock.every(PREVIEW_STEP_MS, () => void stepPreview($))
}

async function stepPreview($: $) {
  const step = (await read($, previewAtom)) + 1
  if (step >= PREVIEW.length) {
    previewing?.cancel()
    previewing = undefined
    await update($, previewAtom, () => -1)
    return
  }
  await update($, previewAtom, () => step)
}

// Motion plays only when nothing else wants the eye: not while Claude works
// (its spinner already moves), not while you type, not while the rows are
// collapsed. Then the new value is drawn at once.
async function motionNow($: $, setting: Motion, props: { isWorking: boolean; isCollapsed: boolean }): Promise<Motion> {
  if (setting === 'off' || props.isWorking || props.isCollapsed) return 'off'
  const draft = await $.prompt.read()
  return draft.text.trim() === '' ? setting : 'off'
}

// The settings, from /config. A change there reloads this module, so they are
// read once per load.
function settingsOf(options: Record<string, unknown>): CarwashSettings {
  const motion = options.motion === 'subtle' || options.motion === 'off' ? options.motion : 'lively'
  const cost = options.cost === 'multiple' || options.cost === 'tokens' || options.cost === 'off' ? options.cost : 'dollars'
  const minutes = typeof options.warnMinutes === 'number' && Number.isFinite(options.warnMinutes) ? options.warnMinutes : 10
  const alert = options.alert === 'in-app' || options.alert === 'notification' ? options.alert : 'off'
  const ahead = typeof options.alertMinutes === 'number' && Number.isFinite(options.alertMinutes) ? options.alertMinutes : 5
  const level = options.autoWashLevel === 'light' || options.autoWashLevel === 'detailed' ? options.autoWashLevel : 'mid'
  return {
    motion,
    cost,
    warnMinutes: Math.min(30, Math.max(3, Math.round(minutes))),
    nudge: options.nudge !== false,
    alert,
    alertMinutes: Math.min(15, Math.max(1, Math.round(ahead))),
    autoWash: options.autoWash === true,
    autoWashLevel: level,
  }
}

// A setting changed from the panel: written to /config (and so to the
// person's settings file), and to the mirror the rows read, at once.
async function pick($: $, field: Field, picked: string) {
  const value = configValue(field, picked)
  try {
    const r = await $.config.set({ key: `${$.plugin.name}.${field}`, value })
    // A plugin's own config.set doesn't reach its own hooks: follow it here.
    await follow($, field, r.value)
  } catch (err) {
    $.ui.toast(`Carwash: couldn't save that setting (${errText(err)})`)
  }
}

// Put a changed setting in force: the mirror the rows read, and the timer.
async function follow($: $, field: string, value: unknown) {
  const next = settingsOf({ ...(await read($, settingsAtom)), [field]: value })
  warnMs = next.warnMinutes * 60_000
  await update($, settingsAtom, () => next)
  await relabel($)
}

async function openPanel($: $) {
  // The totals take a moment (npm Carwash reads its saved sessions), so the
  // panel opens at once and fills them in.
  if (hasNpm) $.clock.after(0, () => void refreshStats($))
  return $.ui.open({ id: PANE_ID, title: 'Carwash', focus: true, closeOnEscape: true })
}

async function refreshStats($: $) {
  const b = await runBridge($, await carwashHome($), await $.session.id(), true)
  const s = b?.stats
  if (!s) return
  await update($, statsAtom, () => ({ washes: s.washes, delivered: s.delivered, likely: s.likely, notResent: s.notResent, since: s.since }))
}

const clockText = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export const register: Register = (on, options) => {
  const loaded = settingsOf(options as Record<string, unknown>)
  warnMs = loaded.warnMinutes * 60_000

  on('session.start', async ($, e, next) => {
    const r = await next(e)
    hasNpm = await $.fs.exists(`${await carwashHome($)}/install.json`).catch(() => false)
    // A fresh process has no cache in its state; a reload keeps it.
    if ((await read($, cacheAtom)) === null) await loadFromFile($)
    else await relabel($)
    await refreshContext($)
    await syncWash($)
    await update($, settingsAtom, () => loaded)
    // Starting a session counts as being here.
    const started = await $.clock.now()
    if ((await read($, lastPromptAtom)) === 0) await update($, lastPromptAtom, () => started)
    if ((await $.store.get('autoWashConsent')) === true) await update($, consentAtom, () => true)
    await $.command.register({ name: 'carwash', description: 'Context Carwash: settings and this session’s cache record', argumentHint: 'preview' })
    heartbeat?.cancel()
    heartbeat = $.clock.every(HEARTBEAT_EVERY_MS, () => void beat($))
    // The rows may already be up: tell the status line now, not in 30 seconds.
    await beat($)
    return r
  })

  // Each request of the main conversation: note when it went out, then read
  // from its usage how long the cache holds. Subagents have caches of their
  // own, and errors or interruptions say nothing.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined) return yield* next(e)
    const at = await $.clock.now()
    const r = yield* next(e)
    if (r.usage !== null && r.stopReason !== null) await onStep($, at, r.usage)
    return r
  })

  // The reading changes once the reply is in. A moment later, so the rows
  // see the turn as over and the change can move.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) {
      isTurnRunning = false
      await update($, sessionAtom, (s) => ({ ...s, replies: s.replies + 1 }))
      const wash = await read($, washAtom)
      // The carried-over line stays until the first reply of the new session.
      if (wash.kind === 'arrived') await update($, washAtom, () => IDLE)
      // A wash turn ended: npm Carwash has the brief, or said why not.
      if (wash.kind === 'washing') {
        const at = await $.clock.now()
        await update($, washEndedAtom, () => at)
        $.clock.after(400, () => void syncWash($))
      }
      $.clock.after(300, () => void refreshContext($))
      if (await read($, openAtom)) $.clock.after(300, () => void refreshParts($))
    }
    return r
  })

  on('command.run', { command: 'carwash' }, async ($, e) => {
    if (e.args.trim() === 'preview') {
      const { motion } = await read($, settingsAtom)
      await startPreview($)
      return { text: `Carwash: playing each animation once (motion: ${motion}). Change it with /carwash or under /config.` }
    }
    // Opened from the person's own command, so it seats at any width.
    const { isPlaced } = await openPanel($)
    return { text: isPlaced ? 'Carwash panel opened. Esc closes it.' : 'Carwash panel: make the window wider to see it.' }
  })

  // A /wash goes in, typed or from the rows: show it being written. The other
  // verbs write no brief; look again once they're done.
  on('prompt.submit', async ($, e, next) => {
    const r = await next(e)
    // Your own prompts say you're here; the plugin's own runs don't.
    if (e.origin?.kind !== 'plugin') {
      const at = await $.clock.now()
      await update($, lastPromptAtom, () => at)
    }
    if (e.command?.name === 'wash' && !('drop' in r)) {
      const asked = washAsked(e.command.args ?? '')
      if ('level' in asked) await update($, washAtom, (): CarwashWash => ({ kind: 'washing', level: asked.level }))
      else $.clock.after(600, () => void syncWash($))
    } else if (!('drop' in r)) {
      // A message sent with the wash form open: the moment has passed.
      await closeForm($)
    }
    return r
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    const r = await next(e)
    await refreshContext($)
    return r
  })

  // A compaction replaces the conversation the cache held: hide the timer
  // until the next reply writes a new one. A subagent's compaction is its own
  // conversation, and a precompute installs nothing yet.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && !('skip' in r)) {
      await update($, cacheAtom, () => null)
      await relabel($)
    }
    return r
  }).catch(($, e, next) => next(e))

  // Each model has its own cache. A confirmed /model switch means the next
  // message starts cold, and the plugin hears it before that message goes out.
  on('config.set', { key: 'model' }, async ($, e, next) => {
    const r = await next(e)
    if (e.value !== e.previous) {
      await update($, expiredAtom, () => true)
      await relabel($)
    }
    return r
  }).catch(($, e, next) => next(e))

  // One of Carwash's own settings changed, from the panel or /config: the rows
  // follow at once. (A change in /config also reloads the module.)
  on('config.set', async ($, e, next) => {
    const r = await next(e)
    const prefix = `${$.plugin.name}.`
    if (e.key.startsWith(prefix)) await follow($, e.key.slice(prefix.length), r.value)
    return r
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const state = { settings: await read($, settingsAtom), session: await read($, sessionAtom), stats: await read($, statsAtom) }
    return drawPanel($, e, state, {
      onPick: (field, value) => pick($, field, value),
      onPreview: () => startPreview($),
      onClose: () => $.ui.close({ id: PANE_ID }),
    })
  })

  on('session.end', async ($, e, next) => {
    const r = await next(e)
    if (e.reason === 'clear' || e.reason === 'resume') {
      await update($, cacheAtom, () => null)
      await update($, expiredAtom, () => false)
      await update($, washAtom, () => IDLE)
      await update($, sessionAtom, () => NO_SESSION)
      await update($, partsAtom, () => null)
      $.clock.after(500, () => void afterSwitch($))
    }
    return r
  })

  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    const wash = await read($, washAtom)
    if (wash.kind !== 'washing' || e.props.message !== null) return next(e)
    return next({ ...e, props: { ...e.props, word: WASH_WORDS[e.props.mode] } })
  })

  // The line that closes a wash turn: "Washed for 14s". A line drawn within a
  // few seconds of a wash ending is that turn's, and keeps the word when it is
  // drawn again later.
  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const lines = await read($, washLinesAtom)
    let isWash = lines.includes(e.requestId)
    if (!isWash) {
      const ended = await read($, washEndedAtom)
      isWash = ended > 0 && (await $.clock.now()) - ended < 3000
      if (isWash) $.clock.after(0, () => void update($, washLinesAtom, (l) => [...l, e.requestId].slice(-20)))
    }
    return isWash ? next({ ...e, props: { ...e.props, word: 'Washed' } }) : next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) isTurnRunning = true
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // A survey or question holds the band: give way.
    hasDialog = e.props.hasSurvey
    if (e.props.hasSurvey) return next(e)
    const wasShown = isShown
    isShown = !e.props.isCollapsed
    if (isShown && !wasShown) void beat($)
    // Reading the label subscribes the rows to it, so they redraw each time
    // the timer's words change, and only then.
    await read($, labelAtom)
    const now = await $.clock.now()
    const settings = await read($, settingsAtom)
    const preview = previewState(await read($, previewAtom))
    const cache = await read($, cacheAtom)
    const context = await read($, contextAtom)
    const timer = timerNow(cache, await read($, expiredAtom), now, e.props.isWorking, warnMs)
    const more = (await read($, openAtom))
      ? moreLines({ context, parts: await read($, partsAtom), cache, timer, session: await read($, sessionAtom), settings, now, clock: clockText })
      : null
    const askConsent = settings.autoWash && !(await read($, consentAtom))
    const state = preview ?? { context, timer, wash: await read($, washAtom), nudge: settings.nudge, more, hasNpm, askConsent, clock: clockText }
    const motion = await motionNow($, settings.motion, e.props)
    return drawBand($, e, state, motion, (key, value) => press($, key, value))
  })
}
