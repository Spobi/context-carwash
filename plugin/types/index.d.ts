// What the Carwash plugin keeps in $.state, for its rows above the prompt.

// The last main-conversation cache write: when the request went out, how
// long the cache holds from then, which model it belongs to, and how much
// was cached (for the self-check).
export type CarwashCache = {
  at: number
  ttlMs: number
  model: string
  cached: number
}

// The live context window, as the status line has it.
export type CarwashContext = {
  tokens: number | null
  window: number | null
  percent: number | null
}

// The settings, as /config holds them (plugin.json's userConfig).
export type CarwashSettings = {
  motion: 'lively' | 'subtle' | 'off'
  cost: 'dollars' | 'multiple' | 'tokens' | 'off'
  warnMinutes: number
  nudge: boolean
  alert: 'off' | 'in-app' | 'notification'
  alertMinutes: number
  autoWash: boolean
  autoWashLevel: CarwashLevel
}

// This session so far: replies, and pauses the self-check could judge.
export type CarwashSession = { replies: number; checked: number; missed: number }

// The totals behind `carwash stats`, from npm Carwash's bridge.
export type CarwashStats = { washes: number; delivered: number; likely: number; notResent: number; since: string | null }

// What fills the context, from the free local estimate /context makes.
export type CarwashPart = { name: string; tokens: number }

export type CarwashLevel = 'light' | 'mid' | 'detailed'

// A brief as the rows show it: its size and its sections, from npm Carwash's
// bridge. The text stays in npm Carwash's store.
export type CarwashBrief = {
  id: string
  title: string
  level: string | null
  tokens: number | null
  used: number | null
  sections: { name: string; lines: string[] }[]
}

// Where a wash stands in this session.
export type CarwashWash =
  | { kind: 'idle' }
  // The wash form: how detailed, what it must keep, and anything else in your
  // own words.
  | { kind: 'compose'; level: CarwashLevel; keep: string[]; note: string }
  | { kind: 'washing'; level: string; autoAt?: number }
  | { kind: 'review'; brief: CarwashBrief; open: string[]; autoAt?: number }
  | { kind: 'waiting'; brief: CarwashBrief; autoAt?: number }
  | { kind: 'arrived'; title: string; level: string | null; tokens: number | null; used: number | null }

declare module 'claude-code' {
  interface PluginState {
    carwash: {
      // Null while there is nothing to time: no reply yet, a compaction, a
      // reply that used no cache, or a lifetime nothing reported.
      cache: Shaped<CarwashCache | null>
      // A model switch since the last request: the next message starts cold.
      isExpired: boolean
      context: Shaped<CarwashContext | null>
      // What the timer reads now ("42m", "0:42", "expired"), so the rows redraw
      // only when it changes.
      label: string
      // Where a wash stands: the wash form, writing, a brief to review.
      wash: Shaped<CarwashWash>
      // npm Carwash answers `carwash bridge`, so the rows can follow a wash.
      hasBridge: boolean
      // How detailed the last brief was, offered first next time.
      lastLevel: CarwashLevel
      // When the last wash turn ended, so the line closing it can say "Washed".
      washEndedAt: number
      // The turn-closing lines that closed a wash, by their message id.
      washLines: string[]
      // Your last prompt, the last auto-wash, and the cache window already
      // alerted about (its send time), for the away rules.
      lastPromptAt: number
      lastAutoAt: number
      alertedFor: number
      // You agreed to auto-wash (kept across sessions in $.store too).
      isConsented: boolean
      // The wash totals, fetched when the panel opens.
      stats: Shaped<CarwashStats | null>
      // Which step of /carwash preview is showing, or -1 for the real rows.
      preview: number
      // The More view is open.
      isOpen: boolean
      session: Shaped<CarwashSession>
      parts: Shaped<CarwashPart[] | null>
      // The settings in force: written from /config at each load, and at once
      // when the panel changes one (that change reloads nothing).
      settings: Shaped<CarwashSettings>
    }
  }
}
