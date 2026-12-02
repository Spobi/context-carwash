// Carwash plugin, Phase 0 spike. Logs what the plugin API sees, one JSON line
// per event, to $CARWASH_SPIKE_LOG (default .carwash-spike/log-<load>.ndjson in
// the session's folder), and tries each unknown in PLUGIN-PLAN.md §11 once.
//
// /cwspike run      $.command.run({ command: 'wash', args: 'light' })      (Q1)
// /cwspike submit   $.prompt.submit({ text: '/wash light' })               (Q1)
// /cwspike fill     $.prompt.fill({ text: '/wash light' })                 (Q1)
// /cwspike now      $.command.run awaited inside the command hook          (Q1)
// /cwspike agents   log $.agent.list()                                     (Q2)
// /cwspike cfg      $.config.set the spike's boolean field                 (Q9)
// /cwspike host     read install.json, run node through $.process.run      (Q10)
// Band buttons: /wash (w), tall (t), flip demo (f).                     (Q1, Q5, Q8)
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const tall = atom({ plugin: 'carwash-spike', key: 'tall' } as const, false)
const demo = atom({ plugin: 'carwash-spike', key: 'demo' } as const, false)
const left = atom({ plugin: 'carwash-spike', key: 'left' } as const, 42 * 60 + 17)

type $ = EngineInterface

// ---------- the log ----------
const lines: string[] = []
let logPath: string | undefined
let writing: Promise<void> = Promise.resolve()
let lastBand = ''

function trim(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.length > 300 ? `${v.slice(0, 300)}… (${v.length} chars)` : v
  if (depth > 6 || v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.slice(0, 40).map(x => trim(x, depth + 1))
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, depth + 1)]))
}

async function log($: $, kind: string, data: Record<string, unknown> = {}) {
  const at = await $.clock.now()
  lines.push(JSON.stringify({ at, iso: new Date(at).toISOString(), kind, ...(trim(data) as object) }))
  if (logPath === undefined) {
    logPath = (await $.env.get('CARWASH_SPIKE_LOG')) ?? `.carwash-spike/log-${at}.ndjson`
  }
  const path = logPath
  const text = `${lines.join('\n')}\n`
  writing = writing.then(() => $.fs.write(path, text)).catch(() => undefined)
  await writing
}

const errText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err))

// ---------- Q1: the three ways to start a wash ----------
function washBy($: $, how: string) {
  // Later, outside the hook that asked, so the call is not one the turn waits on.
  $.clock.after(300, () => {
    const started = Date.now()
    const done = (r: unknown) => log($, `wash.${how}.resolved`, { ms: Date.now() - started, result: r })
    const failed = (err: unknown) => log($, `wash.${how}.rejected`, { error: errText(err) })
    if (how === 'run') void $.command.run({ command: 'wash', args: 'light' }).then(done, failed)
    if (how === 'submit') void $.prompt.submit({ text: '/wash light' }).then(done, failed)
    if (how === 'fill') void $.prompt.fill({ text: '/wash light' }).then(done, failed)
  })
}

// ---------- Q10: the npm side, from inside the plugin ----------
async function probeHost($: $) {
  const home = await $.env.get('HOME')
  const carwashHome = (await $.env.get('CARWASH_HOME')) ?? `${home}/.carwash`
  const out: Record<string, unknown> = { home, carwashHome }
  try {
    const raw = await $.fs.read(`${carwashHome}/install.json`)
    out.installJson = JSON.parse(raw)
  } catch (err) {
    out.installJsonError = errText(err)
  }
  try {
    out.nodeVersion = await $.process.run(['node', '--version'], { timeoutMs: 10_000 })
  } catch (err) {
    out.nodeError = errText(err)
  }
  await log($, 'host', out)
}

// ---------- Q5: the demo timer, a stand-in for the cache countdown ----------
let timer: { cancel: () => void } | undefined

async function setDemo($: $, isOn: boolean) {
  await update($, demo, () => isOn)
  timer?.cancel()
  timer = undefined
  if (isOn) timer = $.clock.every(3000, () => void update($, left, s => (s <= 60 ? s - 7 : s - 60)))
}

export const register: Register = (on, options) => {
  on('session.start', async ($, e, next) => {
    await log($, 'session.start', {
      input: e,
      options,
      sessionId: await $.session.id(),
      envSessionId: await $.env.get('CLAUDE_CODE_SESSION_ID'),
      surfaces: await $.session.surfaces(),
    })
    await $.command.register({
      name: 'cwspike',
      description: 'Carwash plugin spike',
      argumentHint: 'run|submit|fill|now|agents|cfg|host',
    })
    void probeHost($)
    return next(e)
  })

  on('command.run', { command: 'cwspike' }, async ($, e) => {
    const arg = e.args.trim()
    await log($, 'cwspike', { arg, presentation: e.presentation })
    if (arg === 'run' || arg === 'submit' || arg === 'fill') {
      washBy($, arg)
      return { text: `spike: starting a light wash by ${arg} in 0.3s` }
    }
    if (arg === 'now') {
      try {
        const r = await $.command.run({ command: 'wash', args: 'light' })
        await log($, 'wash.now.resolved', { result: r })
        return { text: 'spike: command.run inside the hook resolved' }
      } catch (err) {
        await log($, 'wash.now.rejected', { error: errText(err) })
        return { text: `spike: command.run inside the hook rejected: ${errText(err)}` }
      }
    }
    if (arg === 'agents') {
      const agents = await $.agent.list()
      await log($, 'agents', { agents })
      return { text: `spike: ${agents.length} agents logged` }
    }
    if (arg === 'cfg') {
      try {
        const r = await $.config.set({ key: 'carwash-spike.spikeFlag', value: !options.spikeFlag })
        await log($, 'cfg.resolved', { result: r, was: options.spikeFlag })
        return { text: `spike: spikeFlag set to ${String(!options.spikeFlag)}` }
      } catch (err) {
        await log($, 'cfg.rejected', { error: errText(err) })
        return { text: `spike: config.set rejected: ${errText(err)}` }
      }
    }
    if (arg === 'host') {
      await probeHost($)
      return { text: 'spike: host probe logged' }
    }
    return { text: 'spike: run | submit | fill | now | agents | cfg | host' }
  })

  // Every other command, to see /model, /effort, /clear, /compact and /wash go by (Q3, Q4).
  on('command.run', async ($, e, next) => {
    if (e.command !== 'cwspike') await log($, 'command.run', { command: e.command, args: e.args, origin: e.origin })
    return next(e)
  })

  on('config.set', async ($, e, next) => {
    await log($, 'config.set', { input: e })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await log($, 'prompt.submit', { input: e, sessionId: await $.session.id() })
    return next(e)
  })

  // Q1: do Carwash's settings hooks run for the plugin's wash?
  on('classic.UserPromptSubmit', async ($, e, next) => {
    await log($, 'classic.UserPromptSubmit', { input: e })
    return next(e)
  })
  on('classic.UserPromptExpansion', async ($, e, next) => {
    await log($, 'classic.UserPromptExpansion', { input: e })
    return next(e)
  })
  on('classic.Stop', async ($, e, next) => {
    const r = await next(e)
    await log($, 'classic.Stop', { input: e, result: r })
    return r
  })
  on('classic.SessionStart', async ($, e, next) => {
    await log($, 'classic.SessionStart', { input: e, sessionId: await $.session.id() })
    return next(e)
  })
  on('classic.SessionEnd', async ($, e, next) => {
    await log($, 'classic.SessionEnd', { input: e })
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    await log($, 'turn.start', { input: e, sessionId: await $.session.id() })
    return next(e)
  })

  // Q2: the moment each request goes out, against the session file's api-request time.
  on('turn.step', async function* ($, e, next) {
    const sentAt = await $.clock.now()
    const r = yield* next(e)
    await log($, 'turn.step', {
      sentAt,
      sentIso: new Date(sentAt).toISOString(),
      input: e,
      stopReason: r.stopReason,
      usage: r.usage,
      answerChars: r.answer.length,
    })
    if (e.agentId === undefined) {
      const agents = await $.agent.list()
      await log($, 'agents.afterStep', { agents })
    }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    await log($, 'turn.complete', { input: e, textChars: r.text?.length })
    return r
  })

  on('session.compact', async ($, e, next) => {
    await log($, 'session.compact', { trigger: e.trigger })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await log($, 'session.end', { reason: e.reason, sessionId: await $.session.id() })
    return next(e)
  })

  on('ui.message', async ($, e, next) => {
    await log($, 'ui.message', { input: e })
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const facts = {
      surface: e.surface,
      viewport: 'viewport' in e ? e.viewport : undefined,
      props: e.props,
    }
    const key = JSON.stringify(facts)
    if (key !== lastBand) {
      lastBand = key
      void log($, 'band', facts)
    }

    const s = await read($, left)
    const value = s >= 60 ? `${Math.floor(s / 60)}m` : `0:${String(Math.max(0, s)).padStart(2, '0')}`
    const isTall = await read($, tall)
    const isDemo = await read($, demo)
    const isFullscreen = 'viewport' in e && e.viewport?.isFullscreen === true
    const cue = e.surface === 'mobile' ? 'Tap →' : e.surface !== 'terminal' || isFullscreen ? 'Click →' : ''
    const motion = options.spikeMotion === 'subtle' || options.spikeMotion === 'off' ? options.spikeMotion : 'lively'
    const rows = isTall ? ['CACHE', 'NEXT', 'CONTEXT', 'SESSION', 'WASHES', 'END'] : []

    if (e.surface === 'terminal' || e.surface === 'desktop') {
      const { Box, Text, Button, Client } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Box>
            <Text dimColor>spike · Cache Expiration </Text>
            <Client key="flip" module="./flip.tsx" props={{ value, motion }} />
            <Text dimColor> · rows {String(e.props.maxRows)} · fullscreen {String(isFullscreen)}</Text>
          </Box>
          <Box>
            {cue === '' ? null : <Text>{cue} </Text>}
            <Button key="wash" label="/wash" hotkey="w" onPress={() => washBy($, 'run')} />
            <Text> </Text>
            <Button key="tall" label={isTall ? 'short' : 'tall'} hotkey="t" onPress={() => update($, tall, v => !v)} />
            <Text> </Text>
            <Button key="flip" label={isDemo ? 'stop flip' : 'flip demo'} hotkey="f" onPress={() => setDemo($, !isDemo)} />
          </Box>
          {rows.map(r => (
            <Text key={r} dimColor>
              {r.padEnd(9)}row for the band-height check
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text dimColor>spike · Cache Expiration {value}</Text>
        <Box>
          <Text>{cue} </Text>
          <Button key="wash" label="/wash" onPress={() => washBy($, 'run')} />
        </Box>
      </Box>
    )
  })
}
