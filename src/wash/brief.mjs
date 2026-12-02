import { isNewer } from '../install/update.mjs';
import { CHARS_PER_TOKEN, capFor } from '../levels.mjs';
import { RECALL_DAYS } from '../paths.mjs';
import { colorAt, paint } from '../statusline/color.mjs';
import { formatTokens } from '../statusline/render.mjs';
import { toolInfo, toolOf } from '../tools.mjs';

// The wording around a brief: what Claude is told when writing one, how its
// reply is recognised, and what the user and the next session are shown. Also
// the places Carwash explains itself: the first-run welcome, what is new after
// an update, and /wash help.
// Wording that names the tool or its commands takes the tool's id (see
// tools.mjs); Claude Code is the default.

// Every brief opens with this heading. It is how a reply is known to be a
// brief, and where anything written before it is cut off.
const HEADING = /^[ \t]*#{1,6}[ \t]*Carwash brief[ \t]*[:—–-][ \t]*(.*)$/im;

const TITLE_LENGTH = 60;

// A one-line title that is safe to print in a terminal.
export function cleanTitle(raw) {
  const title = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/[`*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[<"'[(]+|[>"'\])]+$/g, '');
  const chars = Array.from(title);
  return chars.length > TITLE_LENGTH ? `${chars.slice(0, TITLE_LENGTH - 1).join('')}…` : title;
}

// Pull the brief out of Claude's reply to /wash: { text, title }, or null if
// the reply is not a brief.
export function parseReply(message) {
  if (typeof message !== 'string') return null;
  const found = HEADING.exec(message);
  if (!found) return null;
  let text = message.slice(found.index).trim();
  // A reply wrapped whole in a code fence leaves its closing fence behind.
  if ((text.match(/^[ \t]*```/gm) ?? []).length % 2 === 1) text = text.replace(/\n[ \t]*```+[ \t]*$/, '').trim();
  if (!text.slice(found[0].length).trim()) return null;
  return { text, title: cleanTitle(found[1]) || 'Untitled' };
}

export function formatAge(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

const ageOf = (record, now) => formatAge(now - Date.parse(record.createdAt));
const sizeOf = (record) => `${record.level} ~${formatTokens(record.tokens)}`;

// a3f9c2 "Fix login redirect" (mid ~1.1k, 14h ago)
export const describe = (record, now) => `${record.id} "${record.title}" (${sizeOf(record)}, ${ageOf(record, now)})`;

// Sent to Claude alongside the /wash prompt: the size limit for this brief,
// and the user's note on what it must keep, if they wrote one.
export function budgetNote(level, cap, used, note = '') {
  const kept = note ? ` The user's note on what this brief must keep: ${note}` : '';
  if (!cap) {
    return `Carwash: level ${level}. The size of this session is not known yet, so there is no token ceiling for this brief. Keep to the ${level} scope and keep it short.${kept}`;
  }
  const chars = Math.max(100, Math.round((cap * CHARS_PER_TOKEN) / 100) * 100);
  return (
    `Carwash: level ${level}. This session is using about ${formatTokens(used)} tokens, so the ceiling for this brief is ${cap} tokens, ` +
    `which is roughly ${chars} characters. That is a limit, not a target: stop as soon as the brief is complete.${kept}`
  );
}

// Sent to Claude when its brief came out over the cap.
export function retryNote(level, cap, tokens, hasNote = false) {
  const keep = hasNote ? ', the Core section, and everything in Kept on request' : ' and the Core section';
  return (
    `Carwash: that brief is about ${tokens} tokens, over the ${cap}-token ceiling for ${level}. Send it again shortened to fit. ` +
    `Keep the "# Carwash brief:" heading${keep}, cut the least useful detail first, and reply with the brief alone.`
  );
}

const nextStep = (tool) => `${toolInfo(tool).afterClear} This is not a normal clear: your brief carries over. Old session stays in /resume.`;

// Shown to the user once a brief has been saved.
export function readyMessage(record, tool = toolOf(record)) {
  let size = sizeOf(record);
  if (record.overCap) size += `, which is over the ${formatTokens(record.cap)} cap even after asking for a shorter one`;
  else if (record.cap) size += ` of ${formatTokens(record.cap)} cap`;
  return `Brief ready ✓ ${size}. ${nextStep(tool)}`;
}

// One line on how the repository differs from when the brief was written, or
// null if it has not moved (or there is no way to tell).
export function stalenessLine(source, current) {
  if (!source || !current) return null;
  if (source.worktree && current.worktree && source.worktree !== current.worktree) {
    return `This brief was written in a different folder: ${source.worktree}.`;
  }
  const short = (sha) => sha.slice(0, 7);
  const moved = [];
  if (source.head && current.head && source.head !== current.head) moved.push(`HEAD ${short(source.head)}→${short(current.head)}`);
  if (source.head && current.head && source.branch !== current.branch) {
    moved.push(`branch ${source.branch ?? 'detached'}→${current.branch ?? 'detached'}`);
  }
  if (source.dirty === true && current.dirty === false) moved.push('the uncommitted changes are gone');
  if (source.dirty === false && current.dirty === true) moved.push('there are new uncommitted changes');
  return moved.length ? `Repo changed since this brief: ${moved.join(', ')}.` : null;
}

// Shown to the user when a fresh session starts with a brief. The old
// session's size is the reading /wash was sized from, when there was one.
export function loadedMessage(record, now, stale, tool = 'claude') {
  const before = Number.isFinite(record.used) && record.used > 0 ? `, down from ~${formatTokens(record.used)} in the old session` : '';
  const loaded = `Loaded your Carwash brief (${sizeOf(record)}, ${ageOf(record, now)})${before}.${stale ? ` ${stale}` : ''}`;
  if (!toolInfo(tool).meter && !toolInfo(tool).replyMeter) return loaded;
  return `${loaded} That size is the brief alone; the meter also counts ${toolInfo(tool).name}'s own baseline.`;
}

const METER_CELLS = 15;
// From this share of the window on, the meter says so in words.
const FULL_AT = 75;

// The meter as one line, for a tool that shows it after each reply rather than
// in its status line: the tokens in use, a bar for how full the window is, and
// what to do about it. `size` may be unknown, and then there is no bar. The
// bar's cells and "getting full" take the status line's colours at `depth`
// ('none' for plain text).
export function replyMeterMessage({ used, size }, tool = 'codex', depth = 'none') {
  const parts = [`session context ~${formatTokens(used)}`];
  const pct = size ? Math.min(100, (used / size) * 100) : null;
  if (pct !== null) {
    const filled = Math.round((pct / 100) * METER_CELLS);
    let cells = '';
    for (let i = 0; i < filled; i++) cells += paint('█', colorAt(((i + 0.5) / METER_CELLS) * 100), depth);
    parts.push(`[${cells}${'░'.repeat(METER_CELLS - filled)}]`);
  }
  const hint = `${toolInfo(tool).wash} to compress, then /clear`;
  parts.push(pct !== null && pct >= FULL_AT ? `${paint('getting full', colorAt(pct), depth)} · ${hint}` : hint);
  return parts.join('  ');
}

// Shown once, at the first session after install.
export function welcomeMessage(tool = 'claude') {
  if (tool === 'codex') {
    return [
      'Context Carwash installed ✓ (shown once)',
      '  • After each reply: tokens in use, and how full the context is',
      '  • Getting full? $wash, then /clear and send your next message. You start fresh, right where you left off',
      '  • Something the brief must keep? Name it: $wash keep the exact error',
      '  • Nothing runs on its own · $wash help for options',
    ].join('\n');
  }
  return [
    'Context Carwash installed ✓ (shown once)',
    '  • Status line: tokens in use, and how full the context is',
    '  • Getting full? /wash, then /clear. You start fresh, right where you left off',
    '  • Something the brief must keep? Name it: /wash keep the exact error',
    '  • Nothing runs on its own · /wash help for options',
  ].join('\n');
}

// What a release brings that someone updating should hear about, in the
// tool's own command, or null where it does not apply to that tool. Most
// releases add nothing here.
const WHATS_NEW = [
  ['0.2.4', (wash) => `Name what a brief must keep: ${wash} keep the exact error. It gets its own section and is never cut to save space.`],
  ['0.2.7', (wash, tool) => (tool === 'claude' ? "Cache timer: the status line shows how long Claude's cache of this conversation stays warm (cache 42m). Your first message after it expires costs much more, so wash before then." : null)],
  ['0.3.0', () => 'The meter now turns red and says "getting full" from 60% of the context window, instead of 75%.'],
  ['0.3.0', (wash, tool) => (tool === 'claude' ? 'New, optional: the Carwash plugin puts the meter, a live cache timer and buttons above the prompt, in the terminal, the desktop app and VS Code. To add it: claude plugin marketplace add Spobi/context-carwash && claude plugin install carwash@context-carwash' : null)],
];

// Shown once, at the first quiet session after an update: what is new since
// `from`, or null when nothing is worth saying.
export function whatsNewMessage(from, to, tool = 'claude') {
  const { wash } = toolInfo(tool);
  const lines = WHATS_NEW.filter(([version]) => isNewer(version, from) && !isNewer(version, to))
    .map(([, line]) => line(wash, tool))
    .filter(Boolean)
    .map((line) => `  • ${line}`);
  return lines.length ? [`Context Carwash updated to ${to} ✓ (shown once)`, ...lines].join('\n') : null;
}

// What each level keeps, for /wash help.
const LEVEL_NOTES = {
  light: 'goal, where things stand, next step',
  mid: 'adds decisions, constraints, pitfalls (the default)',
  detailed: 'adds reasoning, history, test results, a checklist',
};

export const CACHE_HELP =
  "cache 42m is how long Claude's cache of this conversation stays warm. Until then each message reads the conversation from the cache cheaply. The first message after it expires writes it all to the cache again, which on a big conversation costs dozens of times as much. In the last 10 minutes the timer turns amber, then red, and the hint says /wash now while it's still cheap.";

// /wash help. `used` is this session's reading, when known, so each level can
// show the most tokens its brief may take here.
export function helpMessage(used, footer = null, tool = 'claude') {
  const { wash, model, meter, replyMeter } = toolInfo(tool);
  const row = (args, note) => `  ${wash} ${args.padEnd(16)}${note}`;
  const level = (name) => {
    const cap = capFor(name, used);
    return row(name, `${LEVEL_NOTES[name]}${cap ? `, up to ${formatTokens(cap)} tokens` : ''}`);
  };
  const intro = meter
    ? `${wash} compresses this conversation into a short brief. Your next /clear then starts a fresh session that begins with it, and the old session stays in /resume.`
    : `${wash} compresses this conversation into a short brief. Your next /clear then starts a fresh session, and the brief loads with the first message you send there. The old session stays in /resume.`;
  return [
    intro,
    '',
    level('light'),
    level('mid'),
    level('detailed'),
    row('discard', 'drop the brief; /clear is a normal clear again'),
    row('load [id]', 'make a waiting brief the one /clear uses'),
    '',
    `Add a note to name what the brief must keep: ${wash} keep the exact error, or ${wash} detailed keep the test names.`,
    '',
    ...(meter
      ? [
          "The status line shows how many tokens this conversation is using, and the bar shows how close that is to the model's limit.",
          CACHE_HELP,
        ]
      : []),
    ...(replyMeter ? ["The line after each reply shows how many tokens this conversation is using, and the bar shows how close that is to the model's limit. It is shown to you only and costs no tokens."] : []),
    `Writing a brief is an ordinary ${model} reply, so it uses tokens. help, discard and load do not.`,
    `The old conversation is also saved as plain text for ${RECALL_DAYS} days, so the fresh session can search it for an exact detail the brief left out.`,
    ...(footer ? ['', footer] : []),
  ].join('\n');
}

// Shown to the user when briefs are waiting but none was loaded.
export function pointerMessage(records, now, why, tool = 'claude') {
  const one = records.length === 1;
  const listed = records.slice(0, 3).map((record) => describe(record, now));
  if (records.length > 3) listed.push(`and ${records.length - 3} more`);
  return (
    `Carwash: ${one ? 'a brief is' : `${records.length} briefs are`} waiting for this folder. ` +
    `${one ? 'It was not' : 'None was'} loaded because ${why}. ${listed.join(' · ')}. ` +
    `To use ${one ? 'it' : 'one'}: ${toolInfo(tool).wash} load ${one ? records[0].id : '<id>'}, then /clear.`
  );
}

// What the fresh session's model is given. The framing is kept short: when the
// whole thing is over Claude Code's limit for hook output, only the first 2,000
// characters arrive inline, and the brief's Core section has to be among them.
// `recall` is the saved copy of the earlier conversation, when there is one.
export function composeContext(record, now, stale, recall = null) {
  const earlier = recall
    ? `The brief is a summary; the earlier conversation is saved as plain text at ${recall}. When you need an exact detail it leaves out (an error message, path, number, command, or what the user said), search that file with grep instead of guessing, writing its full path in each command rather than in a shell variable. Do not read it whole.`
    : 'The earlier conversation is not available to you.';
  return [
    '# Carwash handoff',
    '',
    `The user ran ${toolInfo(toolOf(record)).wash} in an earlier session and started this one to carry on from it. The brief below (${record.level}, written ${ageOf(record, now)}) is what that session handed over. ${earlier}`,
    'If the brief is cut off below, or a note says the full text was saved to a file, read that file in full before you reply.',
    'Check the current state of a file before acting on what the brief says about it.',
    ...(stale ? [stale] : []),
    '',
    '---',
    '',
    record.brief,
  ].join('\n');
}
