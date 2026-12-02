// Brief presets: each cap is a share of the context currently in use. They
// live in statusline/rules.mjs, shared with the Claude Code plugin.
import { DEFAULT_LEVEL, LEVELS, capFor } from './statusline/rules.mjs';

export { DEFAULT_LEVEL, LEVELS, capFor };

export const isLevel = (name) => LEVELS.some((l) => l.name === name);

// There is no tokenizer here, so a brief's size is estimated from its length.
// The divisor leans low (more tokens per character) so the estimate errs
// towards over the cap, not under it.
export const CHARS_PER_TOKEN = 3.5;

export const estimateTokens = (text) => Math.ceil(text.length / CHARS_PER_TOKEN);
