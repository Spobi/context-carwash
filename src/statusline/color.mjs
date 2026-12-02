// Meter colours. Display only: no colour or threshold triggers anything.
import { colorAt } from './rules.mjs';

// Percent used -> colour: the ramp lives in rules.mjs, shared with the plugin.
export { colorAt };

// 'truecolor' | '256' | 'none'
export function colorDepth(env = process.env) {
  if (env.NO_COLOR || env.TERM === 'dumb') return 'none';
  if (/^(truecolor|24bit)$/i.test(env.COLORTERM ?? '')) return 'truecolor';
  if (['iTerm.app', 'vscode', 'ghostty', 'WezTerm'].includes(env.TERM_PROGRAM) || env.WT_SESSION) return 'truecolor';
  return '256';
}

// Nearest colour in the xterm 256-colour palette (6x6x6 cube or grey ramp).
export function rgbTo256([r, g, b]) {
  const steps = [0, 95, 135, 175, 215, 255];
  const nearest = (v) => steps.reduce((best, s, i) => (Math.abs(s - v) < Math.abs(steps[best] - v) ? i : best), 0);
  const [ri, gi, bi] = [nearest(r), nearest(g), nearest(b)];
  const cube = [steps[ri], steps[gi], steps[bi]];
  const greyIndex = Math.min(23, Math.max(0, Math.round(((r + g + b) / 3 - 8) / 10)));
  const grey = 8 + greyIndex * 10;
  const dist = (c) => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
  return dist([grey, grey, grey]) < dist(cube) ? 232 + greyIndex : 16 + 36 * ri + 6 * gi + bi;
}

// Wrap text in a foreground colour, restoring the default foreground after.
export function paint(text, rgb, depth) {
  if (depth === 'none' || !text) return text;
  const open = depth === 'truecolor' ? `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m` : `\x1b[38;5;${rgbTo256(rgb)}m`;
  return `${open}${text}\x1b[39m`;
}
