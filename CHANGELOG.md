# Changelog

## 0.3.1

- Plugin: a clearer wash form. `/wash` opens it, and it reads top to bottom: what a wash does, how detailed the brief should be (each choice with its size, and a line on what the one picked keeps), boxes to tick for what it must keep, a line for anything else in your own words, and last, beside the prompt, `Wash now` and `Cancel`. No more pressing `/wash` a second time, and the form stays open until you wash, cancel or send a message.
- Plugin: the brief's buttons (`Clear & start fresh`, `Later`, `Copy`, `Discard`) are above the brief and again below it.
- Plugin: the auto-wash setting is now "Auto-wash: how detailed", and says what each choice keeps.

## 0.3.0

- The Carwash plugin for Claude Code (optional). Two rows above the prompt in the look of the status line: `Current Context ~84k  42%  [bar]  Cache Expiration 42m`, then `[ /wash ]` and what it does, with `More`. It works in the terminal, the desktop app and VS Code. The timer counts down live, in seconds in the last minute, timed from the moment each request goes out. The numbers flip and the bar fills when they change, and nothing moves while Claude works or you type.
- Washing from the rows: the first press of `/wash` offers the level and what to keep, the second runs it. While it writes, Claude's spinner says Washing, Rinsing, Drying. Then the brief opens in full with `Clear & start fresh` above it, beside `Later` and `Discard`: one flow from `/wash` to the fresh session. The new session shows what carried over.
- `More` shows what fills the context, when the cache is warm until, what the next message costs warm and once expired (at API prices, or as a multiple or tokens), and how the cache held this session. `/carwash` opens a panel with your totals and the settings.
- Opt-in, off by default: one alert before the cache expires, and an auto-wash that writes the brief while you're away. Auto-wash asks you first, runs once per pause and never clears.
- To add it: `claude plugin marketplace add Spobi/context-carwash && claude plugin install carwash@context-carwash`. `npx context-carwash install` offers it, `carwash doctor` shows when its rows were last up, and `npx context-carwash uninstall` lists it and removes it along with the rest. While its rows are up, the status line leaves out its own meter, and if the plugin stops, the meter comes back within 90 seconds.
- The meter turns red and says `getting full` from 60% (it was 75%), the same in the status line, Codex and the plugin.
- New for the plugin: `carwash bridge --json`. The install record now notes the Node Carwash runs with.

## 0.2.7

- Cache timer. The status line shows how long Claude's cache of this conversation stays warm: `cache 42m`. Once it expires, the next message writes the whole conversation to the cache again, which on Opus 5.5 costs about 40 times as much as reading it. The timer stays plain until the last 10 minutes (2 on the five-minute cache), turns amber and then red, and the hint changes to `/wash now while it's still cheap`. Once it runs out it says `cache expired` in grey until your next message.
- It's timed from when Claude Code sends each request, read from the end of the session file, and rounded down with a 10-second margin. A model switch shows it expired at once. After `/compact` or `/clear` it hides until the next reply. If it can't tell, it shows nothing.
- It checks itself: when a reply comes after a pause the timer said the cache would survive, the reply shows whether it did. `carwash doctor` shows the method and the result. Replayed over a month of real sessions, it called the cache warm after 433 pauses and was right every time.
- In 80 columns, `/wash to compress, then /clear` shortens to `/wash to compress` to make room for the timer.
- `CARWASH_NO_CACHE_TIMER=1` turns it off. Claude Code only; Codex is unchanged.
- `/wash help` and the README explain the timer, and `carwash preview` shows its colours.

## 0.2.5

- After you update, your next session says what's new, once, in Claude Code and in Codex. It waits for a start with nothing else to say, so it never gets in the way of a brief loading. Updating from 0.2.3 or earlier, it tells you about notes on what to keep.
- The welcome you see after installing now shows how to name what a brief must keep.
- The README shows notes in the command table, near the top, and in the Codex section.

## 0.2.4

- You can name what a brief must keep: `/wash keep the exact error and the rollback plan`. Claude puts it in a **Kept on request** section right after Core, keeps exact wording for errors, commands and paths, and cuts other sections first when the brief is too long. A note on its own gets a `mid` brief; to pick the level, put it first, as in `/wash detailed keep the test names`. The same works with `$wash` in Codex.
- A note can start with a word that is also a command: `/wash help me keep the API notes` writes a brief instead of showing help. `help` and `stats` are commands only when nothing follows them, and `load` and `discard` only with at most an id.
- Likely typos cost nothing: `/wash detaled` or `/wash discrad a3f9c2` asks "Did you mean…?" instead of writing a brief.
- `/wash help` shows how to add a note.
- Run `npx context-carwash@latest install` to get the new `/wash` instructions.

## 0.2.3

- A fresh session can now search the old conversation. When a brief is saved, Carwash keeps a text copy of the conversation in `~/.carwash/recall`, without images, and tells the fresh session where it is, so it can look up an exact error message, path or number the brief left out. The copy is deleted after 7 days, or when you discard the brief. Nothing goes in your project.
- `install` adds one permission to `~/.claude/settings.json` so Claude can search that folder without asking. It allows reading that folder and nothing else, and `uninstall` takes it out. `carwash doctor` checks it. Run `npx context-carwash@latest install` to get it.
- `carwash stats` now gives the right cached price on Claude: a twentieth of the normal input price on Opus 5.5 and Sonnet 5.5, not a tenth.

## 0.2.2

- `carwash stats` leads with a likelier saving and shows the old figure as the most it could be. It counts only the first part of the prompts after each wash, since you would have cleared the old conversation at some point anyway. That share starts at two-thirds and is learned from how far your own Claude Code conversations go, read on your machine. Output the fresh conversation had to read again, which the old one already had, is taken off.
- `stats --share` sends the likely figure as well as the full one.

## 0.2.1

- Codex support. `install` sets up Codex too when it finds it: three hooks in `~/.codex/hooks.json` and a `$wash` command in `~/.codex/skills/wash`. Codex asks you to trust the hooks once. After `/clear`, the brief loads with your next message. Codex's status line can only show its own items, so the meter is a line after each reply instead, in colour from Codex 0.162.0 on. It is shown to you only and costs no tokens.
- `carwash doctor` checks the Codex hooks, whether Codex trusts them, and `$wash`.
- `carwash stats` counts Codex sessions too.
- Claude Code works exactly as before. A brief from one tool is not picked up by the other unless you load it by id.

## 0.2.0

- README demo GIF and a one-line summary at the top.
- Fixed a test that started failing 48 hours after its fixed test date.

## 0.1.9

- Friendlier README wording.

## 0.1.8

- Shorter, clearer README.

## 0.1.7

- `carwash doctor` checks that the Node Carwash runs with is still there, and says how to fix it if not. Removing that Node, for example an old version in nvm, stops the meter and `/wash` until install is run again. The installer now says which Node that is.
- Clearer wording on when Carwash goes online, and a reminder to look over `doctor` output before posting it in a public issue.

## 0.1.6

- Update notices: once a day, a new session checks npm in the background. A line under the meter says when a newer version is out, or when the version you have carries a warning. `CARWASH_NO_UPDATE_CHECK=1` turns it off.
- `carwash doctor`: checks the install and prints versions and recent errors, ready to paste into a bug report.
- The status line says when a hook has failed, until `doctor` has shown the error.
- `/wash help` shows the version you have.

## 0.1.5

- `stats --share` sends to the Context Carwash Google Form.

## 0.1.4

- `carwash stats` and `/wash stats`: how much context `/wash` has kept from being sent again, measured from the fresh sessions' transcripts.

## 0.1.3

- An out-of-date installer hands over to the newest release.

## 0.1.2

- The installer says when a newer version is on npm.

## 0.1.1

- Shorter welcome note. Status line hints are sized to the window.

## 0.1.0

- First release on npm: the context meter, the installer and uninstaller, `/wash`, and brief delivery on `/clear`.
