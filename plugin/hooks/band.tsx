// The two rows above the prompt, in the look of today's status line:
//
//   Current Context ~84k  42%  [█████░░░░░░░░░░]  Cache Expiration 42m
//   Click → [ /wash ] to compress & save context, then /clear
//
// Row 1 is the reading. Row 2 is the button and what it does, which changes
// with the moment: the last stretch says why now, an expired cache says what
// the next message costs in tokens, a full context says so.
import type { EngineInterface, RenderInput } from 'claude-code'

import type { CarwashContext, CarwashWash } from '../types'
import { AMBER, FULL, FULL_AT, GREY, HINTS, NUDGES, RED, capFor, colorAt, formatTokens, hex } from './shared/rules.mjs'
import type { Motion } from './flip'
import type { MoreLine } from './more'
import type { TimerNow } from './timing'
import { KEEPS } from './wash'

type $ = EngineInterface
type Band = RenderInput<'AbovePrompt'>

const BAR_CELLS = 15
const GAP = '  '

// One run of text on a row: its words and how they look. `flip` names a number
// that flips when it changes (where the surface can animate), and `bar` marks
// the context bar, which fills a cell at a time.
export type Run = {
  text: string
  color?: string
  isDim?: boolean
  flip?: 'tokens' | 'pct' | 'timer'
  bar?: { lit: number; colors: string[] }
}

const width = (runs: readonly Run[]) => runs.reduce((n, r) => n + [...r.text].length, 0)
const toneColor = (tone: string) => (tone === 'amber' ? hex(AMBER) : tone === 'red' ? hex(RED) : tone === 'expired' ? hex(GREY) : undefined)

// The % in words reads on dark and light: red from FULL_AT, amber a little
// before, the normal colour below.
const pctColor = (pct: number) => (pct >= FULL_AT ? hex(RED) : pct >= 48 ? hex(AMBER) : undefined)

// The bar: each lit cell coloured by its own position, green to red, as the
// status line draws it.
export const BAR_COLORS: string[] = Array.from({ length: BAR_CELLS }, (_, i) => hex(colorAt(((i + 0.5) / BAR_CELLS) * 100)))

export function barRun(pct: number | null): Run {
  const lit = pct === null ? 0 : Math.min(BAR_CELLS, Math.max(0, Math.round((pct / 100) * BAR_CELLS)))
  return { text: `[${'█'.repeat(lit)}${'░'.repeat(BAR_CELLS - lit)}]`, bar: { lit, colors: BAR_COLORS } }
}

// The bar as plain runs, for a surface that doesn't animate.
export function barRuns(bar: { lit: number; colors: string[] }): Run[] {
  const runs: Run[] = [{ text: '[' }]
  for (let i = 0; i < bar.lit; i++) runs.push({ text: '█', color: bar.colors[i] })
  if (bar.lit < bar.colors.length) runs.push({ text: '░'.repeat(bar.colors.length - bar.lit), isDim: true })
  runs.push({ text: ']' })
  return runs
}

// Row 1, the richest version that fits: the labels, the %, the bar and the
// timer, losing the labels first and the bar last.
export function readingRow(context: CarwashContext | null, timer: TimerNow, columns: number): Run[] {
  const tokens = context?.tokens ? `~${formatTokens(context.tokens)}` : '--'
  const pct = context?.percent ?? null
  const pctRuns: Run[] = pct === null ? [] : [{ text: GAP }, { text: `${Math.round(pct)}%`, color: pctColor(pct), flip: 'pct' }]
  const bar: Run[] = [{ text: GAP }, barRun(pct)]
  let timerRuns: Run[] = []
  let shortTimer: Run[] = []
  if (timer.kind === 'working') {
    timerRuns = [{ text: GAP }, { text: 'Cache Expiration ', isDim: true }, { text: 'in use', isDim: true }]
    shortTimer = [{ text: GAP }, { text: 'cache in use', isDim: true }]
  } else if (timer.kind === 'timer') {
    const color = toneColor(timer.tone)
    timerRuns = [{ text: GAP }, { text: 'Cache Expiration ', isDim: color === undefined, color }, { text: timer.text, color, flip: 'timer' }]
    shortTimer = [{ text: GAP }, { text: 'cache ', color }, { text: timer.text, color, flip: 'timer' }]
  }
  const label: Run = { text: 'Current Context ', isDim: true }
  const reading: Run = { text: tokens, flip: 'tokens' }
  const candidates: Run[][] = [
    [label, reading, ...pctRuns, ...bar, ...timerRuns],
    [label, reading, ...pctRuns, ...bar, ...shortTimer],
    [reading, ...pctRuns, ...bar, ...shortTimer],
    [reading, ...pctRuns, ...shortTimer],
    [reading, ...shortTimer],
  ]
  return candidates.find((c) => width(c) <= columns) ?? [reading]
}

// What row 2 says beside the button, longest first.
export function hintChoices(context: CarwashContext | null, timer: TimerNow, nudge = true): Run[][] {
  if (nudge && timer.kind === 'timer' && (timer.tone === 'amber' || timer.tone === 'red')) {
    const color = toneColor(timer.tone)
    return NUDGES.map((n: string) => [{ text: n, color }])
  }
  const isFull = (context?.percent ?? 0) >= FULL_AT
  const hints: Run[][] = HINTS.map((h: string) => (isFull ? [{ text: `${FULL} · `, color: hex(RED) }, { text: h, isDim: true }] : [{ text: h, isDim: true }]))
  if (timer.kind === 'timer' && timer.tone === 'expired' && context?.tokens) {
    const cold: Run = { text: ` · cache expired, next message re-sends ~${formatTokens(context.tokens)}`, color: hex(GREY) }
    return [...hints.slice(1).map((h) => [...h, cold]), ...hints]
  }
  return isFull ? [...hints, [{ text: FULL, color: hex(RED) }]] : hints
}

// Where a click reaches the rows: the desktop app, VS Code, the terminal's
// fullscreen layout. Phones tap. On the terminal's main screen, Claude Code's
// default, clicks never arrive, so no cue: type /wash, or ctrl+x tab then w.
export function clickCue(surface: string, isFullscreen: boolean): string {
  if (surface === 'mobile') return 'Tap →'
  if (surface === 'desktop' || surface === 'vscode') return 'Click →'
  return isFullscreen ? 'Click →' : ''
}

// A button on a row: its key (what a press names), its label, its hotkey, and
// whether it is the one to press.
export type Press = { button: string; label: string; hotkey?: string; isHot?: boolean; isDim?: boolean }
// One thing on a row: words, a button, or the room that pushes what follows
// to the right-hand end.
export type Item = Run | Press | { spacer: true }

const isPress = (i: Item): i is Press => 'button' in i
const isSpacer = (i: Item): i is { spacer: true } => 'spacer' in i

// The terminal draws a Button as "[ label ]": two cells each side.
const buttonWidth = (label: string) => label.length + 4
const itemWidth = (i: Item) => (isPress(i) ? buttonWidth(i.label) : isSpacer(i) ? 0 : [...i.text].length)
const rowWidth = (items: readonly Item[]) => items.reduce((n, i) => n + itemWidth(i), 0)
const cut = (text: string, room: number) => ([...text].length <= room ? text : `${[...text].slice(0, Math.max(0, room - 1)).join('')}…`)
const SP: Run = { text: ' ' }

// The More rows' labels take this many cells.
const MORE_LABEL = 10

export type Rows = {
  reading: Run[]
  // Everything under row 1: row 2, then any form, brief or More rows.
  lines: Item[][]
}

export type BandInput = {
  context: CarwashContext | null
  timer: TimerNow
  wash: CarwashWash
  nudge?: boolean
  more?: MoreLine[] | null
  hasNpm?: boolean
  // Auto-wash was turned on and hasn't been agreed to yet.
  askConsent?: boolean
  // "4:38 PM" for a time.
  clock?: (ms: number) => string
  surface: string
  isFullscreen: boolean
  columns: number
}

// The richest words that fit beside the buttons on a row.
function fit(before: Item[], choices: Run[][], after: Item[], columns: number): Item[] {
  const room = columns - rowWidth(before) - rowWidth(after)
  const words = choices.find((c) => width(c) <= room) ?? []
  return [...before, ...words, ...after]
}

const sizeOf = (level: string | null, tokens: number | null) => [level, tokens ? `~${formatTokens(tokens)}` : null].filter(Boolean).join(' ')

// Everything the rows show, as plain data, so tests can read it without a
// surface.
export function bandRows(input: BandInput): Rows {
  const { context, timer, wash, columns } = input
  const reading = readingRow(context, timer, columns)
  const cueText = clickCue(input.surface, input.isFullscreen)
  const cue: Item[] = cueText ? [{ text: `${cueText} ` }] : []
  const more: Item[] = [{ spacer: true }, SP, { button: 'more', label: input.more ? 'Less' : 'More', hotkey: 'm' }]
  const lines: Item[][] = []
  const washButton = (isHot: boolean, label = '/wash'): Press => ({ button: 'wash', label, hotkey: 'w', isHot })

  if (input.hasNpm === false) {
    // No npm Carwash: there is no /wash to run yet.
    lines.push(fit([...cue, { button: 'setup', label: 'set up /wash', hotkey: 'w' }, SP], [[{ text: 'copies the one install command', isDim: true }]], more, columns))
  } else if (wash.kind === 'compose') {
    const cap = capFor(wash.level, context?.tokens ?? null)
    lines.push(fit([...cue, washButton(true), SP], [[{ text: 'pick what to keep, then press /wash again' }], [{ text: 'press /wash again' }]], [SP, { button: 'cancel', label: 'cancel', hotkey: 'x', isDim: true }], columns))
    const levels: Item[] = [{ text: 'level   ', isDim: true }]
    for (const level of ['light', 'mid', 'detailed'] as const) levels.push({ button: `level-${level}`, label: level, isHot: wash.level === level }, SP)
    if (cap) levels.push(SP, { text: `up to ~${formatTokens(cap)} tokens`, isDim: true })
    lines.push(levels)
    const keeps: Item[] = [{ text: 'keep    ', isDim: true }]
    for (const k of KEEPS) keeps.push({ button: `keep-${k.id}`, label: k.name, isHot: wash.keep.includes(k.id) }, SP)
    lines.push(keeps)
  } else if (wash.kind === 'washing') {
    const cap = capFor(wash.level, context?.tokens ?? null)
    const words: Run[][] = [
      [{ text: `writing a ${wash.level} brief from the whole conversation${cap ? `, up to ~${formatTokens(cap)} tokens` : ''}…`, isDim: true }],
      [{ text: 'washing…', isDim: true }],
    ]
    lines.push(fit([], words, [], columns))
  } else if (wash.kind === 'review') {
    const b = wash.brief
    const size = sizeOf(b.level, b.tokens)
    const auto: Item[] = wash.autoAt && input.clock ? [{ text: `auto-washed at ${input.clock(wash.autoAt)} · `, isDim: true }] : []
    lines.push(fit([...auto, { text: 'Brief ready ✓ ', color: hex(colorAt(0)) }], [[{ text: `${size} · ${b.title}` }], [{ text: size }]], [], columns))
    // The buttons come first, so they stay in view however long the brief is.
    lines.push([
      { button: 'clear', label: 'Clear & start fresh', hotkey: 'c', isHot: true },
      SP,
      { button: 'later', label: 'Later', hotkey: 'l' },
      SP,
      { button: 'copy', label: 'Copy' },
      SP,
      { button: 'discard', label: 'Discard', isDim: true },
    ])
    lines.push([{ text: cut('Below is what the fresh session starts with. The old session stays in /resume.', columns), isDim: true }])
    // The brief itself, open. A section's name folds it away.
    for (const section of b.sections) {
      const isOpen = wash.open.includes(section.name)
      const count = `${section.lines.length} ${section.lines.length === 1 ? 'line' : 'lines'}`
      lines.push([{ button: `section-${section.name}`, label: `${isOpen ? '-' : '+'} ${section.name}`, isDim: !isOpen }, ...(isOpen ? [] : [SP, { text: count, isDim: true }])])
      if (isOpen) for (const line of section.lines) lines.push([{ text: `    ${cut(line, columns - 4)}` }])
    }
  } else if (wash.kind === 'waiting') {
    const b = wash.brief
    const size = sizeOf(b.level, b.tokens)
    const auto: Run[] = wash.autoAt ? [{ text: 'auto-washed while you were away · ', isDim: true }] : []
    const words: Run[][] = [
      [...auto, { text: `to start fresh with your brief (${size}). The old session stays in /resume.`, isDim: true }],
      [...auto, { text: `to start fresh with your brief (${size})`, isDim: true }],
      [{ text: `to start fresh with your brief (${size})`, isDim: true }],
      [{ text: 'to start fresh with your brief', isDim: true }],
    ]
    // View opens the brief again, with the same buttons.
    lines.push(fit([...cue, { button: 'clear', label: '/clear', hotkey: 'c', isHot: true }, SP], words, [SP, { button: 'view', label: 'View', hotkey: 'v' }, ...more], columns))
  } else if (wash.kind === 'arrived') {
    const before = wash.used
    const after = context?.tokens ?? null
    const lead: Item[] = [{ text: 'carried over ✓ ', color: hex(colorAt(0)) }]
    const facts = before && after ? `~${formatTokens(before)} → ~${formatTokens(after)} tokens` : sizeOf(wash.level, wash.tokens)
    // The title is cut before it is dropped.
    const titleRoom = columns - rowWidth([...lead, ...more]) - facts.length - 3
    const tail: Run[][] = [[{ text: `${wash.title} · ${facts}` }], ...(titleRoom >= 12 ? [[{ text: `${cut(wash.title, titleRoom)} · ${facts}` }]] : []), [{ text: facts }], []]
    lines.push(fit(lead, tail, more, columns))
  } else {
    const isHot = (timer.kind === 'timer' && timer.tone !== 'plain') || (context?.percent ?? 0) >= FULL_AT
    const choices = hintChoices(context, timer, input.nudge !== false)
    const room = columns - rowWidth([...cue, washButton(isHot), SP, ...more])
    // A narrow window drops the cue before the words.
    const keepCue = cue.length === 0 || choices.some((c) => width(c) <= room)
    lines.push(fit([...(keepCue ? cue : []), washButton(isHot), SP], choices, more, columns))
  }

  // Turning auto-wash on asks once, in plain words, before it ever runs.
  if (input.askConsent) {
    lines.push([{ text: cut('Auto-wash is on: when you have been away 10+ minutes and the cache has 3 minutes left,', columns), isDim: true }])
    lines.push([{ text: cut('Carwash runs /wash for you. It never clears, and runs once per pause.', columns), isDim: true }])
    lines.push([{ button: 'consent-yes', label: 'keep it on' }, SP, { button: 'consent-no', label: 'turn off' }])
  }

  // Each More row is cut to the width here, so it never wraps.
  if (input.more && (wash.kind === 'idle' || wash.kind === 'waiting' || wash.kind === 'arrived')) {
    for (const l of input.more) lines.push([{ text: l.label.padEnd(MORE_LABEL), isDim: true }, { text: cut(l.text, columns - MORE_LABEL) }])
  }
  return { reading, lines }
}

// What the rows draw from, read from $.state by the render hook.
export type BandState = Omit<BandInput, 'surface' | 'isFullscreen' | 'columns'>

export function drawBand($: $, e: Band, state: BandState, motion: Motion, onPress: (key: string) => unknown) {
  const rows = bandRows({ ...state, surface: e.surface, isFullscreen: e.viewport?.isFullscreen === true, columns: e.props.bodyColumns })
  // The terminal and the desktop app animate the numbers and the bar.
  // VS Code and phones draw the same words still, with no hotkeys.
  const isLively = e.surface === 'terminal' || e.surface === 'desktop'

  if (isLively) {
    const { Box, Text, Button, Client } = $.ui.resolve(e)
    const item = (i: Item) => {
      if (isSpacer(i)) return <Box flexGrow={1} />
      if (isPress(i)) {
        return (
          <Button
            key={i.button}
            label={i.label}
            onPress={() => onPress(i.button)}
            {...(i.hotkey ? { hotkey: i.hotkey } : {})}
            {...(i.isHot ? { variant: 'primary' as const } : {})}
            {...(i.isDim ? { dimColor: true } : {})}
          />
        )
      }
      if (i.bar) return <Client key="bar" module="./bar.tsx" props={{ ...i.bar, motion }} />
      if (i.flip) {
        // Plain data only: a prop left unset is left out, never undefined.
        const props = { text: i.text, motion, ...(i.color ? { color: i.color } : {}), ...(i.isDim ? { isDim: true } : {}) }
        return <Client key={i.flip} module="./flip.tsx" props={props} />
      }
      // A Text takes no key: it is found by its words.
      return (
        <Text color={i.color} dimColor={i.isDim === true}>
          {i.text}
        </Text>
      )
    }
    return (
      <Box flexDirection="column">
        <Box>{rows.reading.map(item)}</Box>
        {rows.lines.map((line) => (
          <Box>{line.map(item)}</Box>
        ))}
      </Box>
    )
  }

  const { Box, Text, Button } = $.ui.resolve(e)
  const item = (i: Item) => {
    if (isSpacer(i)) return <Text> </Text>
    if (isPress(i)) return <Button key={i.button} label={i.label} onPress={() => onPress(i.button)} {...(i.isDim ? { dimColor: true } : {})} />
    const runs = i.bar ? barRuns(i.bar) : [i]
    return runs.map((r) => (
      <Text color={r.color} dimColor={r.isDim === true}>
        {r.text}
      </Text>
    ))
  }
  return (
    <Box flexDirection="column">
      <Box>{rows.reading.flatMap(item)}</Box>
      {rows.lines.map((line) => (
        <Box>{line.flatMap(item)}</Box>
      ))}
    </Box>
  )
}
