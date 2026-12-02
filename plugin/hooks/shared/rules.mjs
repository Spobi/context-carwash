// The rules the status line and the Claude Code plugin share, so the two can
// never disagree about the cache timer, the colours or when the context is
// getting full.
//
// This file imports nothing and touches no Node API: the plugin runs it in an
// environment without Node. plugin/hooks/shared/rules.mjs is a copy that
// scripts/sync-plugin.mjs writes, and a test fails if the two differ. Edit this
// one, then run `node scripts/sync-plugin.mjs`.
//
// The rule throughout: never show the cache as warm when it might not be.

// ---------- the cache timer ----------

// Taken off every lifetime, so the timer is never ahead of the real cache
// between two redraws.
export const SAFETY_MS = 10_000;

// Two replies this far apart are compared: did the cache really survive the
// pause? Closer ones are steps of one turn, which say nothing about the timer.
export const CHECK_GAP_MS = 60_000;

export const TTL_MS = { '5m': 5 * 60_000, '1h': 60 * 60_000 };

// The last stretch, when the timer turns amber and then red: the last 10
// minutes of the one-hour cache, the last 2 of the five-minute one.
export const warnWindow = (ttlMs) => (ttlMs >= 60 * 60_000 ? 10 * 60_000 : 2 * 60_000);

// Model ids as Claude Code writes them, minus a context-size tag such as [1m].
export const sameModel = (a, b) => String(a).replace(/\[[^\]]*\]$/, '').toLowerCase() === String(b).replace(/\[[^\]]*\]$/, '').toLowerCase();

const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const time = (iso) => (typeof iso === 'string' ? Date.parse(iso) : NaN);
const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    // a line still being written, or not JSON
    return null;
  }
};

// The shortest lifetime a request asked for, or null when it says nothing.
// A breakpoint with no ttl gets the API's default, five minutes.
export function requestTtl(cacheControl) {
  if (!Array.isArray(cacheControl) || !cacheControl.length) return null;
  let shortest = null;
  for (const entry of cacheControl) {
    const ttl = entry?.value?.ttl ?? '5m';
    if (!TTL_MS[ttl]) return '5m';
    if (!shortest || TTL_MS[ttl] < TTL_MS[shortest]) shortest = ttl;
  }
  return shortest;
}

// The lifetime a model request's cache got, from the usage the API reported:
// anything written for five minutes makes it five minutes. A request that only
// read the cache renewed it for the lifetime of the last write (lastTtl).
// Null when nothing says: then the timer hides.
/** @param {any} usage @param {string | null} [lastTtl] @returns {'5m' | '1h' | null} */
export function usageTtl(usage, lastTtl = null) {
  if (!usage || typeof usage !== 'object') return null;
  const wrote5m = count(usage.ephemeral_5m_input_tokens ?? usage.cache_creation?.ephemeral_5m_input_tokens);
  const wrote1h = count(usage.ephemeral_1h_input_tokens ?? usage.cache_creation?.ephemeral_1h_input_tokens);
  if (wrote5m) return '5m';
  if (wrote1h) return '1h';
  if (count(usage.cache_read_input_tokens) && TTL_MS[lastTtl]) return lastTtl;
  return null;
}

// A real main-conversation reply in a session file: not a subagent's, and not
// an error Claude Code wrote in place of one (those have no tokens).
function asReply(d) {
  if (d?.type !== 'assistant' || d.isSidechain === true || d.agentId || d.isApiErrorMessage) return null;
  const message = d.message;
  const usage = message?.usage;
  if (!usage || typeof usage !== 'object' || message.model === '<synthetic>') return null;
  const read = count(usage.cache_read_input_tokens);
  const written = count(usage.cache_creation_input_tokens);
  if (!read && !written && !count(usage.input_tokens)) return null;
  const t = time(d.timestamp);
  if (!Number.isFinite(t)) return null;
  return {
    t,
    uuid: d.uuid,
    parentUuid: d.parentUuid,
    group: message.id ?? d.requestId ?? d.uuid,
    requestRef: typeof d.requestRef === 'string' ? d.requestRef : null,
    model: typeof message.model === 'string' ? message.model : null,
    asked: d.promptCacheRequested,
    read,
    written,
    wrote5m: count(usage.cache_creation?.ephemeral_5m_input_tokens) > 0,
    wrote1h: count(usage.cache_creation?.ephemeral_1h_input_tokens) > 0,
  };
}

// The lifetime a session-file reply's cache got. Anything written for five
// minutes makes it five minutes, whatever was asked for.
function lifetime(reply, asked) {
  if (reply.wrote5m) return '5m';
  if (asked) return asked;
  if (TTL_MS[reply.asked]) return reply.asked;
  return reply.wrote1h ? '1h' : '5m';
}

// A compaction after the reply replaced the conversation the cache held: the
// next message writes a new, smaller one. Nothing to time until it does.
function finish(found) {
  return found.compactAt !== null && found.compactAt > found.at ? null : found;
}

// What resolveLines returns when the answer lies further back than the lines go.
export const MORE = Symbol('read further back');

// The last cache write the end of a session file shows: { key, at, ttlMs,
// model, method, cached, read, compactAt }, null when there is nothing to
// time, or MORE when `complete` is false and the answer may lie further back.
//
// Claude Code writes an api-request record as it sends each request, and each
// reply points back to its request (requestRef). For older versions that write
// no such records, the stand-in is the time of the entry the reply answers,
// which was written just before the request went out.
export function resolveLines(lines, complete) {
  const requests = new Map();
  const firsts = new Map();
  let reply = null;
  let compactAt = -Infinity;
  let sawRequests = false;
  for (const line of lines) {
    if (!line) continue;
    const isRequest = /"type":"api-request"[,}]/.test(line);
    const isReply = line.includes('"type":"assistant"');
    const isCompact = line.includes('"compact_boundary"');
    if (!isRequest && !isReply && !isCompact) continue;
    const d = parse(line);
    if (!d) continue;
    if (d.type === 'api-request' && typeof d.id === 'string') {
      sawRequests = true;
      requests.set(d.id, { at: time(d.timestamp), model: d.params?.model, ttl: requestTtl(d.cacheControl) });
    } else if (d.type === 'system' && d.subtype === 'compact_boundary') {
      const t = time(d.timestamp);
      if (Number.isFinite(t) && t > compactAt) compactAt = t;
    } else {
      const r = asReply(d);
      if (!r) continue;
      const first = firsts.get(r.group);
      if (!first || r.t < first.t) firsts.set(r.group, r);
      if (!reply || r.t >= reply.t) reply = r;
    }
  }
  if (!reply) return complete ? null : MORE;

  const cached = reply.read + reply.written;
  // Caching is off (or this reply was too small to cache): nothing to time.
  if (!cached) return null;
  const base = { model: reply.model, cached, read: reply.read, compactAt: Number.isFinite(compactAt) ? compactAt : null };

  const request = reply.requestRef ? requests.get(reply.requestRef) : null;
  if (request && Number.isFinite(request.at)) {
    const ttl = lifetime(reply, request.ttl);
    return finish({ ...base, key: reply.requestRef, at: request.at, ttlMs: TTL_MS[ttl], model: typeof request.model === 'string' ? request.model : reply.model, method: 'requests' });
  }
  if (reply.requestRef && !complete) return MORE;
  if (sawRequests && reply.requestRef) return null;

  const first = firsts.get(reply.group) ?? reply;
  const needle = typeof first.parentUuid === 'string' ? `"uuid":"${first.parentUuid}"` : null;
  if (!needle) return null;
  const parentLine = lines.find((line) => line.includes(needle));
  if (!parentLine) return complete ? null : MORE;
  const at = time(parse(parentLine)?.timestamp);
  if (!Number.isFinite(at) || at > first.t) return null;
  return finish({ ...base, key: reply.group, at, ttlMs: TTL_MS[lifetime(reply, null)], method: 'replies' });
}

// Time left on a cache record { at, ttlMs, model }: { leftMs, ttlMs }, leftMs
// at or below zero once it has expired, or null when there is nothing to time.
// Each model has its own cache, so a different current model means expired.
/**
 * @param {{ at: number, ttlMs: number, model?: string | null } | null | undefined} found
 * @param {number} now
 * @param {string} [currentModel]
 * @returns {{ leftMs: number, ttlMs: number } | null}
 */
export function timeLeft(found, now, currentModel) {
  if (!found || !Number.isFinite(found.at) || !Number.isFinite(found.ttlMs)) return null;
  if (typeof currentModel === 'string' && currentModel && found.model && !sameModel(currentModel, found.model)) return { leftMs: 0, ttlMs: found.ttlMs };
  const leftMs = Math.min(found.at + found.ttlMs - SAFETY_MS - now, found.ttlMs - SAFETY_MS);
  return { leftMs, ttlMs: found.ttlMs };
}

// How the timer reads: { tone, text }. tone is 'plain', 'amber' (the first
// half of the last stretch), 'red' (the second half) or 'expired'. Minutes
// round down. In the last minute the status line says "<1m", which is all it
// can say between its redraws; the plugin, which has a clock, counts seconds.
// warnMs moves the one-hour cache's last stretch (the plugin's setting); the
// five-minute cache always keeps its two minutes.
/**
 * @param {{ leftMs: number, ttlMs: number } | null | undefined} timer
 * @param {{ seconds?: boolean, warnMs?: number }} [options]
 * @returns {{ tone: 'plain' | 'amber' | 'red' | 'expired', text: string } | null}
 */
export function timerView(timer, { seconds = false, warnMs } = {}) {
  if (!timer || !Number.isFinite(timer.leftMs) || !Number.isFinite(timer.ttlMs)) return null;
  if (timer.leftMs <= 0) return { tone: 'expired', text: 'expired' };
  const minutes = Math.floor(timer.leftMs / 60_000);
  let text;
  if (minutes >= 1) text = `${minutes}m`;
  else if (seconds) text = `0:${String(Math.max(1, Math.floor(timer.leftMs / 1000))).padStart(2, '0')}`;
  else text = '<1m';
  const stretch = timer.ttlMs >= 60 * 60_000 && Number.isFinite(warnMs) && warnMs > 0 ? warnMs : warnWindow(timer.ttlMs);
  if (timer.leftMs > stretch) return { tone: 'plain', text };
  return { tone: timer.leftMs > stretch / 2 ? 'amber' : 'red', text };
}

// ---------- the context meter ----------

// From this share of the window on, the meter turns red and says "getting
// full". Display only: nothing is triggered by it.
export const FULL_AT = 60;
export const FULL = 'getting full';

// Percent used -> colour, green to red at FULL_AT, then darker. Values between
// anchors are interpolated.
const ANCHORS = [
  [0, [0x17, 0x6b, 0x42]],
  [35, [0xa9, 0xa9, 0x1d]],
  [48, [0xd9, 0x79, 0x26]],
  [FULL_AT, [0xc4, 0x3d, 0x32]],
  [85, [0x74, 0x1a, 0x22]],
  [100, [0x74, 0x1a, 0x22]],
];

export function colorAt(pct) {
  const p = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  for (let i = 1; i < ANCHORS.length; i++) {
    const [hi, hiRgb] = ANCHORS[i];
    if (p <= hi) {
      const [lo, loRgb] = ANCHORS[i - 1];
      const t = hi === lo ? 0 : (p - lo) / (hi - lo);
      return loRgb.map((c, k) => Math.round(c + (hiRgb[k] - c) * t));
    }
  }
  return ANCHORS[ANCHORS.length - 1][1];
}

export const AMBER = [0xd9, 0x79, 0x26];
export const RED = [0xc4, 0x3d, 0x32];
export const GREY = [0x8a, 0x8a, 0x8a];

export const hex = (rgb) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;

// 850 -> "850", 1360 -> "1.4k", 136000 -> "136k", 1000000 -> "1M"
export function formatTokens(n) {
  const trim = (s) => s.replace(/\.0$/, '');
  if (n < 999.5) return String(Math.round(n));
  if (n < 99_950) return `${trim((n / 1000).toFixed(1))}k`;
  if (n < 999_500) return `${Math.round(n / 1000)}k`;
  return `${trim((n / 1_000_000).toFixed(1))}M`;
}

// ---------- the words ----------

// What /wash does, said plainly, longest first. The full form needs a wide
// window, the long one fits about half a Mac screen, and the middle one keeps
// the /clear step in an 80-column window, the Terminal.app default.
export const HINTS = [
  'to compress & save context, then /clear keeps compressed context',
  'to compress & save context, then /clear',
  'to compress, then /clear',
  'to compress',
];

// In the cache's last stretch the invitation says why now: a wash then reads
// the conversation from the cache, and after it expires the next message
// writes the whole conversation to the cache again.
export const NUDGES = ["now while it's still cheap", 'now'];

// ---------- brief levels ----------

// Each level's brief may take this share of the context in use.
export const LEVELS = [
  { name: 'light', share: 0.01 },
  { name: 'mid', share: 0.03 },
  { name: 'detailed', share: 0.1 },
];

export const DEFAULT_LEVEL = 'mid';

// The most tokens a brief at this level may take, or null when usage is unknown.
/** @param {string} level @param {number | null | undefined} used @returns {number | null} */
export function capFor(level, used) {
  const share = LEVELS.find((l) => l.name === level)?.share;
  return share && used ? Math.round(used * share) : null;
}

// ---------- the heartbeat ----------

// The plugin rewrites its heartbeat at least this often while its rows are
// up, and the status line steps aside only while the heartbeat is younger than
// HEARTBEAT_STALE_MS. A plugin that stops, breaks or is removed lets it go
// stale, and the status line's meter comes back by itself.
export const HEARTBEAT_EVERY_MS = 30_000;
export const HEARTBEAT_STALE_MS = 90_000;
