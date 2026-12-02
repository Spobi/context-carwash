import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { readJson, writePrivateJson } from '../files.mjs';
import { cacheChecksPath } from '../paths.mjs';
import { loadCacheNote, saveCacheNote } from '../wash/session.mjs';
import { CHECK_GAP_MS, MORE, SAFETY_MS, requestTtl, resolveLines, sameModel, timeLeft } from './rules.mjs';

export { CHECK_GAP_MS, SAFETY_MS, requestTtl };

// How long Claude's prompt cache for this conversation is likely to stay warm,
// read from the end of the session file. The rules themselves (lifetimes,
// what a reply means, the safety margin) are in rules.mjs, shared with the
// Claude Code plugin; this file reads the file and keeps the self-check.
//
// The cache's lifetime counts from when a request is sent, not from when its
// reply ends, so a long reply eats into it. The rule throughout: never show
// the cache as warm when it might not be. An unreadable file, a reply that
// cannot be tied to a send time, or a reply that used no cache at all hides
// the timer rather than guessing.

const FIRST_READ = 256 * 1024;
export const MAX_READ = 8 * 1024 * 1024;
const RECENT_MISSES = 5;

const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function readTail(fd, size, bytes) {
  const start = Math.max(0, size - bytes);
  const buffer = Buffer.alloc(size - start);
  let filled = 0;
  while (filled < buffer.length) {
    const n = readSync(fd, buffer, filled, buffer.length - filled, start + filled);
    if (!n) break;
    filled += n;
  }
  let text = buffer.subarray(0, filled).toString('utf8');
  // The first line is cut unless the read began at the start of the file.
  if (start > 0) {
    const newline = text.indexOf('\n');
    text = newline === -1 ? '' : text.slice(newline + 1);
  }
  return { lines: text.split('\n'), whole: start === 0 };
}

// The last cache write this session file shows: { key, at, ttlMs, model,
// method, cached, read, compactAt }, or null. Reads only the end of the file,
// going further back only when it has to, and never more than MAX_READ.
export function readCache(file, { maxBytes = MAX_READ } = {}) {
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    for (let bytes = Math.min(FIRST_READ, maxBytes); ; bytes *= 4) {
      const window = Math.min(bytes, maxBytes);
      const { lines, whole } = readTail(fd, size, window);
      const found = resolveLines(lines, whole || window >= maxBytes);
      if (found !== MORE) return found;
      if (whole || window >= maxBytes) return null;
    }
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

export const timerOff = (env = process.env) => Boolean(env.CARWASH_NO_CACHE_TIMER) && env.CARWASH_NO_CACHE_TIMER !== '0';

export function readChecks(env = process.env) {
  const data = readJson(cacheChecksPath(env));
  return data && typeof data === 'object' ? data : null;
}

// The self-check. When a reply comes in after a pause that the timer said the
// cache would survive, the reply shows whether it really did: it read most of
// what was cached before, or it wrote it all again. Misses are kept for
// `carwash doctor`, so a timer that is wrong in real use gets noticed.
export function checkCache(env, before, after, now = Date.now()) {
  if (!after) return;
  const checks = readChecks(env) ?? {};
  let changed = checks.method !== after.method;
  checks.method = after.method;
  const comparable =
    before &&
    before.key !== after.key &&
    after.at - before.at >= CHECK_GAP_MS &&
    after.at <= before.at + before.ttlMs - SAFETY_MS &&
    before.cached > 0 &&
    before.model &&
    sameModel(before.model, after.model) &&
    !(after.compactAt !== null && after.compactAt > before.at);
  if (comparable) {
    changed = true;
    checks.checked = count(checks.checked) + 1;
    if (after.read < before.cached / 2) {
      checks.missed = count(checks.missed) + 1;
      const miss = { at: new Date(now).toISOString(), pausedMin: Math.round((after.at - before.at) / 60_000), ttlMin: before.ttlMs / 60_000, expected: before.cached, read: after.read };
      checks.misses = [...(Array.isArray(checks.misses) ? checks.misses : []), miss].slice(-RECENT_MISSES);
    }
  }
  if (changed) writePrivateJson(cacheChecksPath(env), checks);
}

// What the status line shows: { leftMs, ttlMs }, leftMs at or below zero once
// the cache has expired, or null to show nothing. The session file is read
// again only when it has changed since the last redraw.
export function cacheTimer(payload, { env = process.env, now = Date.now(), read = readCache } = {}) {
  if (timerOff(env)) return null;
  const file = payload?.transcript_path;
  const sessionId = payload?.session_id;
  if (typeof file !== 'string' || !file) return null;
  let stat;
  try {
    stat = statSync(file);
  } catch {
    return null;
  }
  const note = loadCacheNote(env, sessionId);
  let found;
  if (note && note.file === file && note.size === stat.size && note.mtimeMs === stat.mtimeMs) {
    found = note.found ?? null;
  } else {
    found = read(file);
    try {
      checkCache(env, note?.file === file ? note.found : null, found, now);
    } catch {
      // the timer still works without its check
    }
    saveCacheNote(env, sessionId, { file, size: stat.size, mtimeMs: stat.mtimeMs, found });
  }
  // Each model has its own cache: after a switch the next message starts cold.
  return timeLeft(found, now, payload?.model?.id);
}
