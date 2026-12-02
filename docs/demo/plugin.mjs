// Plays the README's plugin demo: the rows above the prompt, the /wash form,
// the brief with its buttons, and the fresh session it starts. The rows are
// drawn by the plugin's own code (bandRows in plugin/hooks/band.tsx, built
// with esbuild); the conversation around them is scripted so the recording is
// the same every time. Recorded with VHS: `vhs docs/demo/plugin.tape` from the
// repo root.
//
//   node docs/demo/plugin.mjs build   build the plugin's rows code only
//   node docs/demo/plugin.mjs         play (builds first if needed)

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const built = join(tmpdir(), 'carwash-plugin-demo', 'band.mjs');

function build() {
  mkdirSync(join(tmpdir(), 'carwash-plugin-demo'), { recursive: true });
  execFileSync(
    'npx',
    ['-y', 'esbuild@0.24.0', join(root, 'plugin/hooks/band.tsx'), '--bundle', '--format=esm', '--platform=node', '--external:claude-code', `--outfile=${built}`, '--log-level=warning'],
    { stdio: 'inherit' },
  );
}

if (process.argv[2] === 'build') {
  build();
  process.exit(0);
}
if (!existsSync(built)) build();
const { bandRows } = await import(pathToFileURL(built).href);

const COLUMNS = 100;
// The engine keeps five cells at the right end of the rows for its [-].
const BODY = COLUMNS - 5;
// The terminal's height, so nothing scrolls off the top.
const SCREEN = process.stdout.rows || 34;

const dim = (s) => `\x1b[2m${s}\x1b[22m`;
const bold = (s) => `\x1b[1m${s}\x1b[22m`;
const inverse = (s) => `\x1b[7m${s}\x1b[27m`;
const rgb = (hex, s) => {
  const n = parseInt(hex.slice(1), 16);
  return `\x1b[38;2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}m${s}\x1b[39m`;
};
const ACCENT = '#d77757';
const PLACEHOLDER = '#999999';
const accent = (s) => rgb(ACCENT, s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const len = (s) => [...s].length;

// What the rows are drawn from, as the plugin's render hook passes it.
const MIN = 60_000;
const timer = (text, leftMs) => ({ kind: 'timer', tone: 'plain', text, leftMs, ttlMs: 60 * MIN });
const state = {
  caption: '',
  lines: [],
  input: '',
  cursor: false,
  band: {
    context: { tokens: 131_000, window: 200_000, percent: 66 },
    timer: timer('38m', 38 * MIN),
    wash: { kind: 'idle' },
    nudge: true,
    more: null,
    hasNpm: true,
  },
  // The button being pressed, drawn inverted, as a click shows it.
  pressing: null,
  // The text field has the focus.
  typing: false,
};

// One item of a row, as the terminal draws it.
function itemText(i) {
  if ('spacer' in i) return '';
  if ('button' in i) {
    const label = i.plain ? i.label : `[ ${i.label} ]`;
    if (state.pressing === (i.id ?? i.button)) return inverse(label);
    if (i.isDim) return dim(label);
    return i.isHot ? accent(label) : label;
  }
  if ('field' in i) {
    if (state.typing) return `${i.value}▌  ${dim(`⏎ ${i.submitLabel}`)}`;
    return i.value ? i.value : rgb(PLACEHOLDER, i.placeholder);
  }
  if (i.bar) {
    const cells = i.bar.colors.map((c, n) => (n < i.bar.lit ? rgb(c, '█') : '')).join('');
    return `[${cells}${dim('░'.repeat(i.bar.colors.length - i.bar.lit))}]`;
  }
  let s = i.text;
  if (i.color) s = rgb(i.color, s);
  return i.isDim ? dim(s) : s;
}

function itemWidth(i) {
  if ('spacer' in i) return 0;
  if ('button' in i) return len(i.label) + (i.plain ? 0 : 4);
  if ('field' in i) return state.typing ? len(i.value) + 3 + len(`⏎ ${i.submitLabel}`) : len(i.value || i.placeholder);
  return len(i.text);
}

function rowText(items, width = BODY) {
  const used = items.reduce((n, i) => n + itemWidth(i), 0);
  return items.map((i) => ('spacer' in i ? ' '.repeat(Math.max(0, width - used)) : itemText(i))).join('');
}

function band() {
  const rows = bandRows({ ...state.band, surface: 'terminal', isFullscreen: true, columns: BODY, maxRows: 18 });
  const reading = rows.reading;
  const pad = ' '.repeat(Math.max(0, BODY + 1 - reading.reduce((n, i) => n + itemWidth(i), 0)));
  return [`${rowText(reading)}${pad}${dim('[-]')}`, ...rows.lines.map((l) => rowText(l))];
}

function draw() {
  const rule = dim('─'.repeat(COLUMNS));
  const rows = band();
  const head = ['', `  ${accent(state.caption)}`, ''];
  const prompt = [rule, `${dim('>')} ${state.input}${state.cursor ? '▌' : ''}`, rule];
  // The rows push the conversation up, as they do above the real prompt.
  const room = SCREEN - head.length - rows.length - prompt.length - 1;
  const talk = state.lines.slice(Math.max(0, state.lines.length - room)).map((l) => `  ${l}`);
  const gap = Array.from({ length: Math.max(0, room - talk.length) }, () => '');
  process.stdout.write(`\x1b[H\x1b[2J${[...head, ...gap, ...talk, '', ...rows, ...prompt].join('\n')}`);
}

async function type(text, into = 'input') {
  if (into === 'input') state.cursor = true;
  for (const ch of text) {
    if (into === 'input') state.input += ch;
    else state.band.wash = { ...state.band.wash, note: state.band.wash.note + ch };
    draw();
    await sleep(65);
  }
  await sleep(350);
  state.cursor = false;
}

async function submit() {
  state.lines.push(`${dim('>')} ${state.input}`);
  state.input = '';
  draw();
  await sleep(300);
}

// A click: the button shows pressed for a moment, then what it does.
async function press(key, then) {
  state.pressing = key;
  draw();
  await sleep(280);
  state.pressing = null;
  then();
  draw();
}

async function say(lines, gap = 160) {
  for (const l of lines) {
    state.lines.push(l);
    draw();
    await sleep(gap);
  }
}

const BRIEF = {
  id: 'a41c7e',
  title: 'Fix login token refresh',
  level: 'detailed',
  tokens: 3400,
  used: 131_000,
  sections: [
    { name: 'Core', lines: ['- Objective: stop logouts when two tabs refresh the token at once', '- State: race fixed in src/auth/session.ts; 2 of 3 auth tests pass'] },
    { name: 'Keep', lines: ['- Exact error: TokenExpiredError: jwt expired (refresh.ts:88)', '- Retry numbers: 3 tries, backoff 200ms → 800ms'] },
    { name: 'Pitfalls', lines: ['- A mutex around refresh deadlocked on logout: avoid it'] },
    { name: 'Next', lines: ['- Make refresh.test.ts › retries once pass, then run the full suite'] },
  ],
};

process.stdout.write('\x1b[?25l');

// 1. Hours into a session: the rows above the prompt.
state.caption = 'The Carwash plugin: the meter and a live cache timer, above the prompt';
state.lines = [
  `${accent('●')} Fixed the token refresh race in ${bold('src/auth/session.ts')}.`,
  `${accent('●')} Ran the auth tests: 2 of 3 pass. ${dim('refresh.test.ts › retries once')} still fails.`,
  `${accent('●')} Tried a mutex first, dropped it: it deadlocked on logout.`,
];
draw();
await sleep(2600);

// 2. /wash opens the form.
state.caption = 'Click /wash: pick how detailed, tick what to keep';
await press('wash', () => {
  state.band.wash = { kind: 'compose', level: 'mid', keep: [], note: '' };
});
await sleep(1600);
await press('level-detailed', () => {
  state.band.wash = { ...state.band.wash, level: 'detailed' };
});
await sleep(900);
await press('keep-errors', () => {
  state.band.wash = { ...state.band.wash, keep: ['errors'] };
});
await sleep(700);
state.typing = true;
await type('the retry numbers', 'note');
state.typing = false;
draw();
await sleep(500);

// 3. Wash now writes the brief.
state.caption = 'Wash now: Claude writes the brief';
const args = 'detailed keep the exact error messages; the retry numbers';
await press('wash-now', () => {
  state.band.wash = { kind: 'washing', level: 'detailed' };
  state.band.timer = { kind: 'working' };
  state.lines.push('', `${dim('>')} /wash ${args}`, '');
});
for (const word of ['Washing', 'Rinsing', 'Drying']) {
  state.lines.push(accent(`✻ ${word}…`));
  draw();
  await sleep(900);
  state.lines.pop();
}
state.lines.push(dim('✻ Washed for 14s'));

// 4. The brief, with its buttons above and below it.
state.caption = 'Read the brief, then start fresh with it';
state.band.timer = timer('59m', 59 * MIN);
state.band.wash = { kind: 'review', brief: BRIEF, open: BRIEF.sections.map((s) => s.name) };
draw();
await sleep(4200);

// 5. A fresh session that starts from the brief.
await press('clear', () => {
  state.caption = 'A fresh session, with the brief already loaded';
  state.lines = [];
  state.band.context = { tokens: 14_000, window: 200_000, percent: 7 };
  state.band.timer = { kind: 'none' };
  state.band.wash = { kind: 'arrived', title: BRIEF.title, level: BRIEF.level, tokens: BRIEF.tokens, used: BRIEF.used };
});
await sleep(1600);
await type('where were we?');
await submit();
state.band.timer = { kind: 'working' };
draw();
await sleep(500);
await say([
  `${accent('●')} Fixing the login token refresh. The race in session.ts is fixed and 2 of 3`,
  `  tests pass. Next: ${bold('refresh.test.ts › retries once')}, which still fails with`,
  `  ${dim('TokenExpiredError: jwt expired')}. I'll keep the 3 retries (200ms → 800ms) and skip`,
  '  the mutex, since it deadlocked on logout. Start on that test?',
], 200);
state.band.wash = { kind: 'idle' };
state.band.context = { tokens: 16_000, window: 200_000, percent: 8 };
state.band.timer = timer('59m', 59 * MIN);
draw();
await sleep(1200);

state.caption = bold('Works in the terminal, the desktop app and VS Code');
draw();
// Hold the last frame past the end of the recording.
await sleep(10_000);
process.stdout.write('\x1b[?25h');
