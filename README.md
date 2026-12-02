# Context Carwash

*Long Claude Code and Codex sessions get slow and forgetful. Run it through the wash: keep what matters, drop the rest, start fresh.*

![The meter fills up, /wash writes a short brief, and after /clear a fresh session picks up where the old one stopped](docs/demo.gif)

Context Carwash adds a line to Claude Code in your terminal that:

1. **The Meter:** shows the current conversation's context size.
2. **/wash:** lets you compress your context and start a new session without losing important details. You can name anything it must keep: `/wash keep the exact error`.

It works in Codex too: see [Codex](#codex).

Pretty simple app, but I've found it helpful. Everything is local, but you can share your token savings anonymously with me if you'd like with `npx context-carwash stats --share`.

## Install

You'll need Node 18 or later.

```sh
npx context-carwash install
```

It shows you what it's going to change and asks before doing anything. Then start a new Claude Code session and you're set. If you use Codex as well, it sets that up in the same go.

When there's a new version, a line under the meter will tell you. To update, run `npx context-carwash@latest install`. Your next session after updating tells you what's new, once.

Under the hood, it adds a status line, three hooks and one read-only permission to `~/.claude/settings.json` (after whatever you already have there) and a `/wash` command in `~/.claude/skills/wash`. The permission lets Claude search `~/.carwash/recall` without asking, and nothing else. For Codex, it adds three hooks to `~/.codex/hooks.json` and a `$wash` command in `~/.codex/skills/wash`.

## The Meter

```text
session context ~84k  [██████░░░░░░░░░]  cache 42m  /wash to compress & save context, then /clear
```

The number is roughly how many tokens your conversation is using (Claude Code's estimate). The bar shows how full the context window is and changes colour as it fills up. From 60% it turns red and says `getting full`. In a narrow window the text shortens to fit. It's just a meter, so it never does anything on its own.

### The cache timer

`cache 42m` is how long Claude's cache of this conversation stays warm. While it's warm, each message reads the conversation from the cache at a twentieth of the normal input price (on Opus 5.5 and Sonnet 5.5). Once it expires, your next message writes the whole conversation to the cache again at twice the normal price. On a big conversation, that one message costs about 40 times as much as it would have a minute earlier.

The timer stays plain until the last 10 minutes (the last 2 on the five-minute cache, which API-key users get). Then it turns amber, then red, and the hint changes to `/wash now while it's still cheap`. Once it runs out it shows `cache expired` in grey until your next message.

- **Timed from when Claude Code sends each request,** not from when the reply finishes, since that's when the cache's clock starts. It rounds down and keeps a 10-second margin, so it's never ahead of the real cache.
- **A model switch shows `cache expired` right away,** because each model has its own cache. After `/compact` or `/clear` the timer hides until the next reply.
- **When in doubt, it shows nothing.** If it can't tell when the last request was sent, there's no timer rather than a guess.
- **It checks itself.** When you come back after a pause it called safe, your next reply shows whether the cache really was still there. `carwash doctor` shows how many of those checks it got right.
- **Two things it can't see:** something that resets the cache early without telling the status line (it says the cache is warm when it isn't), and Claude Code's own background requests, which can keep the cache warm longer than the timer thinks (it says expired when it isn't).
- It only shows while the line is inviting a wash, not while a brief is being written or waiting for `/clear`. It's Claude Code only. To turn it off, set `CARWASH_NO_CACHE_TIMER=1`.

## /wash

1. Type `/wash`. Claude writes a short brief: what you're working on, where things stand, and what's next. The status line switches to `Brief ready ✓`.
2. Type `/clear`. Your new session starts with the brief already loaded.

Your old conversation isn't gone. You can still find it in `/resume`, and the fresh session can search a text copy of it when it needs an exact detail the brief left out, like an error message or a file path. It only searches when it needs to, so otherwise it costs nothing extra.

| Command | What it does |
|---|---|
| `/wash` | Write a `mid` brief |
| `/wash light` | Goal, current state, next step |
| `/wash mid` | Adds constraints, decisions, state detail, pitfalls |
| `/wash detailed` | Adds rationale, history, test results, risks, a step checklist |
| `/wash keep the exact error` | Write a `mid` brief that also keeps what you name, in its own section |
| `/wash discard` | Drop the brief. `/clear` is a normal clear again |
| `/wash load [id]` | Make a waiting brief the one your next `/clear` uses |
| `/wash stats` | How much context your washes have saved |
| `/wash help` | Explain the meter and these options |

A few things worth knowing:

- A note on what to keep goes in its own section near the top of the brief and is never cut to save space. For a level other than `mid`, put the level first: `/wash detailed keep the test names`.
- If you `/clear` without a brief ready, it's just a normal clear.
- Writing a brief is a normal Claude reply, so it uses some tokens. `help`, `discard` and `load` are free.
- Bigger conversations get bigger briefs. `/wash help` shows the size limit for each level.
- Closed the terminal before you got to `/clear`? Run `claude` in the same folder and your brief loads. If there's more than one waiting, it'll list them so you can pick with `/wash load <id>`.
- Briefs expire after 48 hours. The text copy of the conversation is deleted after 7 days, or as soon as you discard the brief.

## The plugin (optional)

If you'd like the meter above the prompt instead, with a live timer and buttons, there's a Claude Code plugin. It works in the terminal, the desktop app and VS Code.

![The plugin's rows above the prompt: /wash opens a form to pick how detailed the brief is and what it must keep, Wash now writes it, the brief shows with its buttons above and below, and Clear & start fresh opens a new session that carries it over](docs/plugin.gif)

```text
Current Context ~84k  42%  [██████░░░░░░░░░]  Cache Expiration 42m
Click → [ /wash ] to compress & save context, then /clear              [ More ]
```

```sh
claude plugin marketplace add Spobi/context-carwash && claude plugin install carwash@context-carwash
```

In the desktop app: **+** → **Plugins** → **Add marketplace** `Spobi/context-carwash` → **Add plugin**. `npx context-carwash install` offers it too.

- **The timer counts down live,** in seconds in the last minute, timed from the moment each request goes out. The numbers flip when they change, and nothing moves while Claude is working or you're typing.
- **`/wash` opens a short form:** how detailed the brief should be (each choice shows its size), boxes to tick for what it must keep, a line for anything else, then `Wash now` and `Cancel` at the bottom. Nothing is spent until you press `Wash now`. Then the brief opens in full, with `Clear & start fresh` above it and again below it, or keep it for `Later`.
- **`More`** shows what fills the context, when the cache stays warm until, and what your next message costs warm and once it expires.
- **`/carwash`** opens a panel with your totals and the settings: how much motion, how cost is shown, when to warn. There's an alert before the cache expires and an auto-wash for when you're away. Both are off unless you turn them on, and auto-wash never clears.
- `Click →` shows wherever a click works. In Claude Code's default terminal view clicks don't reach the rows, so press ctrl+x tab, then `w`.

It needs the npm install above for `/wash` (it runs the same `/wash`) and Claude Code 2.1.281 or later. While its rows are up, the status line leaves out its own meter, so nothing shows twice.

## Codex

If you have Codex, `install` sets it up too. It works the same way, with a few differences:

- The command is `$wash` (Codex keeps `/` for its own commands). Same options: `$wash light`, `$wash keep the exact error`, `$wash discard`, `$wash help` and so on.
- Codex asks you to approve new hooks before it runs them. The first time you start Codex after installing, choose **Trust all and continue**.
- After `/clear`, send your next message (even just "continue"). The brief loads with it, because that's when Codex starts the new session.
- The meter shows up as a line after each reply, because Codex's status line can only show its own items:
  `session context ~70k  [████░░░░░░░░░░░]  $wash to compress, then /clear`
  The bar is in colour from Codex 0.162.0 on (plain text before that, or with `NO_COLOR`). It's shown to you only, never sent to the model, so it costs no tokens.
- A brief written in Claude Code isn't picked up by Codex on its own, and the other way round. To use one anyway, run `$wash load <id>` (or `/wash load <id>`).
- `codex exec` runs never use up a brief.

## Stats

```sh
npx context-carwash stats
```

```text
Carwash stats, since 3 Oct 2026 (12 days)

  Briefs written              7  (light 1 · mid 5 · detailed 1)
  Started fresh with one      6
  Prompts in fresh sessions   94  (410 requests to Claude)
  Context not re-sent         ~11M tokens  (at most ~21M tokens)
  Spent writing briefs        ~0.9M tokens
  Net saved                   ~10M tokens  (at most ~20M tokens)
```

Every request to Claude or Codex sends the whole conversation again. After a wash, each request starts from the small brief instead, so Carwash counts the requests you actually made and adds up the difference. Counting stops where the old conversation would have filled up and compacted on its own.

You wouldn't have kept going in the old conversation forever, so the main number only counts the first part of the prompts after each wash. That's two-thirds to begin with. Carwash then adjusts it by looking at how far your own past conversations went once they were that big, so if you usually clear around 300k, a wash at 300k counts for less. Anything the fresh conversation had to read again, like a file the old one already had open, is taken off too. "At most" counts every prompt. All of this is worked out on your computer from Claude Code's own history files, and only a few numbers per conversation are kept.

Repeated context is charged at a fraction of the price: a twentieth of the normal input price on Opus 5.5 and Sonnet 5.5, and about a tenth on most older models. So in dollars you're saving that fraction of these numbers. You can also see this inside Claude Code with `/wash stats`.

If you run `stats --share`, it shows you exactly what it would send before asking.

## Something not working?

```sh
npx context-carwash doctor
```

This checks that everything's still installed and working, and shows your versions and any recent errors. Paste the output into a [new issue](https://github.com/Spobi/context-carwash/issues/new) and I'll take a look. Issues are public and errors can include folder names, so give it a quick read first.

## Where things are kept

Your briefs, stats, error logs, the cache timer's self-check counts and the text copies of old conversations live in `~/.carwash`, and only you can read them. Nothing goes in your project folders. The text copies leave out images, so they're small: usually under a megabyte each. Nothing about you gets uploaded. Once a day, Carwash checks npm for a newer version. If you'd rather it didn't, set `CARWASH_NO_UPDATE_CHECK=1`.

## Uninstall

```sh
npx context-carwash uninstall
```

This puts `settings.json` back exactly as it was. If you added the plugin, it's listed and removed too. If you've edited the file since installing, it only removes Carwash's status line, hooks and permission and leaves your changes alone. Codex's `hooks.json` gets the same treatment. It also removes the `/wash` and `$wash` commands and deletes `~/.carwash`, including any waiting briefs, text copies and your stats.

## Platforms

Built and tested on macOS, with Claude Code and with Codex. Automated tests also run on Linux and Windows, but I haven't tried those by hand yet.

## License

MIT
