// Stand-ins for the engine beneath the plugin, shared by the plugin's tests.
// Named so that neither `claude plugin test` nor `node --test` runs it as a
// test file.
import { mock } from 'claude-code/testing'
import type { On } from 'claude-code'

export const MIN = 60_000

export const band = (bodyColumns = 75) =>
  ({
    plugin: 'carwash',
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 30,
      bodyColumns,
      scroll: { offset: 0, bodyRows: 29 },
      view: {},
    },
  }) as const

// The engine beneath the plugin: a session at 42% of a 200k window, with npm
// Carwash installed. By default it is a version with no bridge (0.2.7);
// `bridge` gives what a newer one answers, and `npm: false` removes it.
export type HostOptions = {
  context?: { tokens: number; window: number; percent: number }
  transcriptPath?: () => string
  draft?: string
  // What /context's local estimate finds, for the More view.
  parts?: { name: string; tokens: number; color: string; isDeferred: boolean; kind: 'used' | 'free' | 'buffer' | 'deferred' }[]
  npm?: boolean
  bridge?: () => object | null
  // Any other file the plugin reads, by path, from a byte offset.
  read?: (path: string, offset: number) => string
  // Sees each file the plugin writes.
  writes?: (path: string, text: string) => void
  // What $.store holds at the start.
  store?: Record<string, unknown>
}

export function host(on: On, options: HostOptions = {}) {
  const { context = { tokens: 84_000, window: 200_000, percent: 42 }, transcriptPath = () => '', draft = '', parts, npm = true, bridge, read, writes, store } = options
  mock.env(on, { HOME: '/home/t' })
  mock.store(on, store)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', (_, e) => ({
    value: { startedAt: 0, context: { ...context, ...(e.breakdown && parts ? { breakdown: { categories: parts } as any } : {}) }, rateLimits: [] },
  }))
  on('session.info', () => ({ value: { transcriptPath: transcriptPath() } }))
  on('session.id', () => ({ value: 'S1' }))
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('fs.exists', (_, e) => ({ value: npm && e.path.endsWith('/install.json') }))
  on('fs.write', (_, e) => (writes?.(e.path, e.text), { value: undefined }))
  on('fs.read', (_, e) => {
    if (e.path.endsWith('/install.json') && npm) return { value: JSON.stringify({ version: '0.3.0', node: '/usr/bin/node' }) }
    if (read) return { value: read(e.path, e.offset ?? 0) }
    throw new Error(`no such file: ${e.path}`)
  })
  on('process.run', () => {
    const answer = bridge?.() ?? null
    return answer ? { value: { exitCode: 0, stdout: `${JSON.stringify(answer)}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } : { value: { exitCode: 2, stdout: '', stderr: 'Usage: carwash <command>', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

// A main-conversation request whose reply wrote the cache for an hour.
export const WROTE_1H = {
  input_tokens: 2,
  output_tokens: 40,
  cache_read_input_tokens: 60_000,
  cache_creation_input_tokens: 24_000,
  ephemeral_5m_input_tokens: 0,
  ephemeral_1h_input_tokens: 24_000,
  model: 'claude-opus-5-5',
}

export async function* reply(usage: typeof WROTE_1H | null = WROTE_1H) {
  return { turnId: 't', index: 0, answer: 'ok', toolUses: [], stopReason: usage ? ('end_turn' as const) : null, usage }
}

export async function step($: any, agentId?: string) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 3, ...(agentId ? { agentId } : {}) })
  for await (const _ of stream) {
    // drained
  }
}

// Every word the rows show, in order, the animated numbers included (a
// Client's drawing is read inside it). Buttons are left out.
export type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
export async function textOf(ui: any, node: unknown = undefined): Promise<string> {
  const at = (node ?? (await ui.drawn())) as Node | string | null
  if (typeof at === 'string') return at
  if (at === null || typeof at !== 'object') return ''
  if (at.type === 'Button') return ''
  if (at.type === 'Client') return textOf(ui, await ui.drawn({ in: at.props?.key as string }))
  let out = ''
  for (const child of at.children ?? []) out += await textOf(ui, child)
  return out
}

export async function rowsOn($: any, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'terminal', extra: object = {}) {
  const ui = await $.ui.mount({ ...band(), surface, ...extra })
  const text = await textOf(ui)
  await ui.unmount()
  return text
}

