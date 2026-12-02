# Plugin Phase 0 spike findings

Run on 2026-11-24 against Claude Code 2.1.331 on macOS 27.0, Node 22.17 (and 22.23.5 for question 12). The spike plugin is in `spikes/plugin/`. It logs one JSON line per event and has a `/cwspike` command that tries each unknown once. Live sessions ran in a throwaway sandbox project through `live.sh` (Carwash 0.2.7 installed into the sandbox) plus `--plugin-dir spikes/plugin`. They were driven through a pseudo-terminal at 80×30. Model: Haiku 5.5, plus one Sonnet 5.5 request.

Nothing here was run on Linux or Windows, in the desktop app or in VS Code.

## Answers

| # | Question | Answer | Plan change |
|---|---|---|---|
| 1 | Does a plugin-run `/wash` fire Carwash's hooks? | **Yes.** `$.command.run({ command: 'wash', args: 'light' })` goes through `prompt.submit` (origin `plugin`). `UserPromptSubmit`, `UserPromptExpansion` (`command_name: wash`) and `Stop` all fire with the same `prompt_id`. Carwash wrote the wash record and the brief exactly as for a typed `/wash`, and `/clear` carried the brief into the new session. This worked from a timer and from a band button press. | None: the plan's first choice works. |
| 1a | Fallbacks | `$.prompt.submit({ text: '/wash light' })` is **refused**: "a text beginning with / would run a command as the user; run one with $.command.run". `$.prompt.fill` works. `$.command.run` awaited **inside a `command.run` hook** is refused ("it would wait on the turn this hook is holding"). Start washes from presses or timers, never from inside a command hook. | `/carwash` subcommands that wash must defer the run (a `$.clock.after`). |
| 2 | Does `turn.step` timing match the session file? Does `$.agent.list()` cover the main thread? | **Matches.** The send time noted just before `yield* next(e)` was 5–24 ms before the session file's `api-request` timestamp on all 6 requests. `$.agent.list()` was empty every time: it lists subagents only, so the main thread has no `lastRequest.cacheTtl`. | Time from `turn.step` ourselves, as planned. The lifetime comes from `ephemeral_5m/1h_input_tokens`, which every step carried. |
| 3 | Can the plugin see a `/model` switch before the next request? | **Yes.** `/model sonnet` raises `command.run` (`model`). Claude Code then shows its own "Switch model? … the full history gets re-read" dialog. When the person confirms, `config.set` fires with `key: 'model'`, `previous` and `value`, before any request goes out. | Mark the timer expired on `config.set` `model`. Claude Code now warns about the cache itself, so our band shouldn't repeat that warning. |
| 4 | Does an effort change break the cache? | **No, on Haiku 5.5.** After `/effort low` (from medium), the next request read 44,583 cached tokens. Everything cached before it was 43,092, so nothing was lost. The step after it read the cache normally too. Sonnet and Opus were not checked. | Drop "hide on effort change". Phase 1's replay should confirm it on Opus. |
| 5 | Is `Client` animation smooth in Terminal.app? | **Needs your eyes.** The flip module (`hooks/flip.tsx`) loads and draws. Its timer runs only while a digit changes. See "For you to check" below. | — |
| 6 | Desktop: `Client` in the band, clicks, `Svg` replay | Not run: you chose to test the desktop app at the end. | — |
| 7 | VS Code: `Svg` animation in the band | Not run, same reason. | — |
| 8 | Does a 6-row ticket fit? | **Yes.** On the main screen `maxRows` is the terminal's height (30 of 30). Two rows plus six more drew in full at 80×30. In fullscreen it's capped at half the terminal, prompt included. The 30-a-second redraw rate wasn't measured. | None. |
| 9 | `userConfig` booleans, `$.config.set` | **Booleans work.** `validate` accepts `"type": "boolean"`, and `$.config.set({ key: 'carwash-spike.spikeFlag', value: true })` resolved `{ value: true }`. It writes to **the person's own `~/.claude/settings.json`** under `pluginConfigs."<name>@inline"`, even in a session started with `--setting-sources project,local`. The module did **not** reload after the plugin's own `config.set`, so `options` stayed at the old value for the rest of the session. | Settings can be real booleans. After its own `config.set`, the plugin keeps the new value in `$.state`. It doesn't wait for a reload. |
| 10 | Can the plugin read `~/.carwash` and run Node? | **Yes, with no prompts.** `$.env.get('HOME')` and `CARWASH_HOME` work, `$.fs.read` read `install.json` outside the project, and `$.process.run(['node', '--version'])` ran. | None. |
| 11 | Session id, and after `/clear` | **They match.** `$.session.id()` equals the hooks' `session_id`. On `/clear`, `session.end` (`reason: clear`) and `SessionEnd` carry the old id, then `SessionStart` (`source: clear`) carries the new one. There's no plugin `session.start`, and `$.session.id()` returns the new id from then on. | The heartbeat can use the session id as planned. |
| 12 | Does `node --test` skip `plugin/**/*.test.tsx`? | **Yes.** Node 22.23.5 (the latest 22) runs `*.test.ts` files but skips `*.test.tsx`. Node 22.17 runs neither. | Plugin tests must be `.test.tsx`, as planned. |
| 13 | Do `claude plugin validate` and `claude plugin test` run signed out? | **Yes, locally.** Both passed with an empty `HOME` and no credentials. CI on Linux still needs Claude Code installed first. | Add the CI job in Phase 7. |
| 14 | Older Claude Code | **2.1.281 and newer validate the spike. 2.1.272 and older refuse the whole module** ("`session.end` is not an event"). A module that is refused doesn't load at all, so a start-up version check inside it can't run. What an old version shows on screen wasn't checked live. | The version check can't sit inside the module. Instead, the README and installer state the minimum version (2.1.281 for now, to be confirmed with the real plugin). |

## Also learned

- **Clicks in the terminal.** Claude Code's terminal starts on the main screen (`isFullscreen: false`), with a tip: "Try the fullscreen renderer for flicker-free output and mouse support · /tui fullscreen". So in a default terminal session, clicks don't reach the band. The keyboard path works: ctrl+x tab, then the button's letter. Your own settings have `"tui": "fullscreen"`, so in your Terminal.app clicks should reach it.
- The band sees `viewport: { columns, rows, isFullscreen }` and `props.bodyColumns`, `scroll`, `isWorking`, `isCollapsed`, `maxRows`. That's enough to decide the click cue and the layout.
- `/effort` writes the effort to **the person's own `~/.claude/settings.json`** under `modelSettings.<model>`, even with `--setting-sources project,local`. Future spikes should avoid `/effort` and `/config` changes, or put the settings back afterwards.
- Typing a slash command and pressing Enter at once can pick the wrong typeahead entry (`/cwspike agents` ran `/auto-mode-setup`). The driver now types the name, pauses, types the arguments, pauses, then presses Enter.
- When the engine loads the spike, it writes `spikes/plugin/.claude-plugin/types/` (with its own `.gitignore`) and `spikes/plugin/tsconfig.json`.

## For you to check (questions 5 and the click cue)

In Terminal.app, from the repo:

```
CARWASH_SPIKE_LOG=/tmp/carwash-spike.ndjson claude --plugin-dir spikes/plugin
```

1. Press `flip demo` (click it, or ctrl+x tab then `f`). The timer drops a minute every 3 seconds, and below a minute it counts seconds. Does the flip look clean, or does it flicker?
2. With the demo running, open Activity Monitor and check the `claude` process's CPU. Then stop the demo and check that CPU goes back to resting.
3. Click `tall` to check that clicks reach the band in your setup.
4. Don't press `/wash` unless you want to wash that session. It runs a real light wash.

The spike's flip uses ▀ then ▄ then the new digit, about 45 ms a frame, dim while it flips. Setting `spikeMotion` to `subtle` in `/config` skips the ▀ frame.
