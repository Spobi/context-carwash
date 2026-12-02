// The Carwash panel, opened with /carwash: this session's cache record and the
// settings, changeable in place. The same settings are rows in /config.
//
//   This session   41 replies · the cache held after all 9 pauses
//   Motion         lively
//   Cost shown as  dollars
//   Warn before    10 min
//   Nudge          on
//   [ preview animations ]  [ close ]
import type { EngineInterface, RenderInput } from 'claude-code'

import type { CarwashSession, CarwashSettings, CarwashStats } from '../types'
import { sessionLine } from './more'
import { formatTokens } from './shared/rules.mjs'

type $ = EngineInterface
type Pane = RenderInput<'Pane'>

export const PANE_ID = 'carwash'

// Each setting as the panel offers it: its /config field, its label, and the
// choices with the value /config stores for each.
export const FIELDS = [
  {
    field: 'motion',
    label: 'Motion',
    options: [
      { value: 'lively', label: 'lively' },
      { value: 'subtle', label: 'subtle' },
      { value: 'off', label: 'off' },
    ],
  },
  {
    field: 'cost',
    label: 'Cost shown as',
    options: [
      { value: 'dollars', label: 'dollars at API prices' },
      { value: 'multiple', label: 'a multiple' },
      { value: 'tokens', label: 'tokens' },
      { value: 'off', label: 'not shown' },
    ],
  },
  {
    field: 'warnMinutes',
    label: 'Warn before',
    options: [5, 10, 15, 20, 30].map((m) => ({ value: String(m), label: `${m} min` })),
  },
  {
    field: 'nudge',
    label: 'Nudge',
    options: [
      { value: 'true', label: 'on' },
      { value: 'false', label: 'off' },
    ],
  },
  {
    field: 'alert',
    label: 'Alert',
    options: [
      { value: 'off', label: 'off' },
      { value: 'in-app', label: 'in Claude Code' },
      { value: 'notification', label: 'system notification' },
    ],
  },
  {
    field: 'autoWash',
    label: 'Auto-wash',
    options: [
      { value: 'false', label: 'off' },
      { value: 'true', label: 'on (asks you first)' },
    ],
  },
] as const

export type Field = (typeof FIELDS)[number]['field']

// The value /config stores for a pick: a number, a boolean, or the word.
export function configValue(field: Field, picked: string): string | number | boolean {
  if (field === 'warnMinutes') return Number(picked)
  if (field === 'nudge' || field === 'autoWash') return picked === 'true'
  return picked
}

const shown = (settings: CarwashSettings, field: Field) => String(settings[field])

export type PanelState = { settings: CarwashSettings; session: CarwashSession; stats: CarwashStats | null }

// "23 briefs since 4 Oct · ~1.3M tokens not re-sent (at most ~1.6M)"
export function statsLine(stats: CarwashStats | null): string {
  if (stats === null) return 'counting…'
  if (stats.washes === 0) return 'no briefs yet: once you /wash and start fresh, this counts what it saved'
  const since = stats.since ? ` since ${new Date(stats.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''
  const most = stats.notResent > stats.likely ? ` (at most ~${formatTokens(stats.notResent)})` : ''
  return `${stats.washes} ${stats.washes === 1 ? 'brief' : 'briefs'}${since} · ~${formatTokens(stats.likely)} tokens not re-sent${most}`
}

export type PanelHandlers = {
  onPick: (field: Field, value: string) => unknown
  onPreview: () => unknown
  onClose: () => unknown
}

export function drawPanel($: $, e: Pane, state: PanelState, on: PanelHandlers) {
  const { Box, Text, Button, Select } = $.ui.resolve(e)
  const pad = (label: string) => label.padEnd(15)
  return (
    <Box flexDirection="column">
      <Text>
        <Text dimColor>{pad('This session')}</Text>
        {sessionLine(state.session)}
      </Text>
      <Text>
        <Text dimColor>{pad('All washes')}</Text>
        {statsLine(state.stats)}
      </Text>
      {FIELDS.map((f) => (
        <Box>
          <Text dimColor>{pad(f.label)}</Text>
          <Select key={f.field} options={f.options} value={shown(state.settings, f.field)} onSelect={(value) => on.onPick(f.field, value)} />
        </Box>
      ))}
      <Box>
        <Button key="preview" label="preview animations" hotkey="p" onPress={on.onPreview} />
        <Text> </Text>
        <Button key="close" label="close" role="dismiss" onPress={on.onClose} />
        <Text dimColor>  also under /config</Text>
      </Box>
    </Box>
  )
}
