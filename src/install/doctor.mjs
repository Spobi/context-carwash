import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, homedir, release } from 'node:os';
import { join, sep } from 'node:path';
import { readJson } from '../files.mjs';
import { errorLogPath, errorsSeenPath, installRecordPath, settingsPath, skillDir } from '../paths.mjs';
import { refreshLedger, totals } from '../stats/ledger.mjs';
import { readChecks, timerOff } from '../statusline/cache.mjs';
import { pluginRow } from './plugin.mjs';
import { formatTokens } from '../statusline/render.mjs';
import { readyRecords } from '../wash/store.mjs';
import { codexDetected, codexHooksCheck, codexSkillInstalled } from './codex.mjs';
import { commandProgram, isCarwashCommand, isCarwashHook, recallRule } from './install.mjs';
import { UPDATE_COMMAND } from './notice.mjs';
import { readSettings, resolveSettingsFile } from './settings.mjs';
import { isNewer } from './update.mjs';

// `carwash doctor`: everything needed to tell what is wrong, in one block
// that can be pasted into an issue. It reads, and changes only one thing:
// the status line stops mentioning errors once they have been shown here.

export const ISSUES_URL = 'https://github.com/Spobi/context-carwash/issues/new';
const HOOK_EVENTS = ['SessionStart', 'Stop', 'UserPromptExpansion'];
const RECENT_ERRORS = 3;
const ERROR_LINES = 8;

const tilde = (text) => text.split(homedir() + sep).join(`~${sep}`);

// Claude Code's own version, or null if `claude` is not on PATH.
export function claudeVersion({ env = process.env, platform = process.platform } = {}) {
  try {
    const result = spawnSync('claude', ['--version'], { env, encoding: 'utf8', timeout: 5000, shell: platform === 'win32', windowsHide: true });
    const out = (result.stdout ?? '').trim();
    return result.status === 0 && out ? out.split('\n')[0] : null;
  } catch {
    return null;
  }
}

// Codex's own version, or null if `codex` is not on PATH.
export function codexVersion({ env = process.env, platform = process.platform } = {}) {
  try {
    const result = spawnSync('codex', ['--version'], { env, encoding: 'utf8', timeout: 5000, shell: platform === 'win32', windowsHide: true });
    const out = (result.stdout ?? '').trim();
    return result.status === 0 && out ? out.split('\n')[0] : null;
  } catch {
    return null;
  }
}

// Whether doctor has anything to say about Codex: it is set up here, or an
// install covered it.
export const codexInScope = (env = process.env, record = readJson(installRecordPath(env))) => Boolean(record?.codex) || codexDetected(env);

// The last few entries of the error log, newest last. Each entry starts with
// the time it was written; a stack trace follows on the next lines.
export function recentErrors(env = process.env) {
  let text;
  try {
    text = readFileSync(errorLogPath(env), 'utf8');
  } catch {
    return [];
  }
  const entries = text.split(/^(?=\d{4}-\d\d-\d\dT)/m).map((entry) => entry.trimEnd()).filter(Boolean);
  return entries.slice(-RECENT_ERRORS).map((entry) => {
    const lines = tilde(entry).split('\n');
    return lines.length > ERROR_LINES ? [...lines.slice(0, ERROR_LINES), '    …'].join('\n') : lines.join('\n');
  });
}

function settingsCheck(env) {
  const file = resolveSettingsFile(settingsPath(env));
  let data;
  try {
    data = readSettings(file).data;
  } catch {
    return { readable: false };
  }
  const groups = (event) => (Array.isArray(data?.hooks?.[event]) ? data.hooks[event] : []);
  const hooks = Object.fromEntries(HOOK_EVENTS.map((event) => [event, groups(event).some((group) => Array.isArray(group?.hooks) && group.hooks.some((hook) => isCarwashHook(hook?.command)))]));
  const hookCommands = HOOK_EVENTS.flatMap((event) => groups(event).flatMap((group) => (Array.isArray(group?.hooks) ? group.hooks.map((hook) => hook?.command) : [])));
  const ours = [data?.statusLine?.command, ...hookCommands].filter((command) => isCarwashCommand(command) || isCarwashHook(command));
  const allow = data?.permissions?.allow;
  const settingsEnv = data?.env && typeof data.env === 'object' ? data.env : {};
  return {
    readable: true,
    statusLine: isCarwashCommand(data?.statusLine?.command),
    hooks,
    recall: Array.isArray(allow) && allow.includes(recallRule(env)),
    nodes: [...new Set(ours.map(commandProgram).filter(Boolean))],
    timerOff: timerOff(settingsEnv),
  };
}

// How the cache timer reads the session file, and how its self-check has gone:
// each time a reply came after a pause the timer said the cache would survive,
// whether the reply really did read from the cache.
export function cacheTimerRow(env, offInSettings = false) {
  if (timerOff(env) || offInSettings) return 'off (CARWASH_NO_CACHE_TIMER is set)';
  const checks = readChecks(env);
  const how = { requests: 'on, timed from when each request was sent', replies: 'on, timed from replies (this Claude Code writes no request times)' }[checks?.method] ?? 'on, not shown yet';
  const checked = Number.isFinite(checks?.checked) ? checks.checked : 0;
  const missed = Number.isFinite(checks?.missed) ? checks.missed : 0;
  if (!checked) return how;
  if (!missed) return `${how} · right after all ${checked} pauses checked`;
  const last = Array.isArray(checks.misses) ? checks.misses[checks.misses.length - 1] : null;
  const detail = last ? ` (last: ${last.pausedMin} min pause, read ${formatTokens(last.read ?? 0)} of ~${formatTokens(last.expected ?? 0)})` : '';
  return `${how} · cache gone after ${missed} of ${checked} pauses it called warm${detail}`;
}

// The Node that Carwash's commands start. Install writes its path into the
// settings, so if that Node is removed later (version managers such as nvm
// keep one folder per version), nothing of Carwash runs, not even the part
// that would log an error. Plain `node` (Windows) is looked up on PATH.
function nodeRow(nodes) {
  const missing = nodes.find((node) => /[\\/]/.test(node) && !existsSync(node));
  if (missing) return `MISSING: ${tilde(missing)} · to fix: ${UPDATE_COMMAND}`;
  return nodes.length ? `ok (${nodes.map(tilde).join(', ')})` : null;
}

const date = (iso) => {
  const time = Date.parse(iso ?? '');
  return Number.isFinite(time) ? new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
};

// `running` is this copy's version, which under npx may differ from the copy
// installed in ~/.carwash/app. `newest` is what npm said just now: { latest,
// warning } or null. `claude` and `codex` are the tools' versions, or null;
// `codex` is only asked for when Codex is in scope.
export function doctorReport({ env = process.env, now = Date.now(), running, newest, claude, codex = null, platform = process.platform }) {
  const row = (label, value) => `  ${label.padEnd(18)}${value}`;
  const record = readJson(installRecordPath(env));
  const installed = typeof record?.version === 'string' ? record.version : null;
  const out = ['Context Carwash doctor', ''];

  if (installed) {
    const when = date(record.installedAt);
    out.push(row('Installed', `${installed}${when ? ` (first installed ${when})` : ''}`));
  } else {
    out.push(row('Installed', 'no (run: npx context-carwash install)'));
  }
  if (running && running !== installed) out.push(row('This copy', running));
  if (env.CARWASH_NO_UPDATE_CHECK) out.push(row('Newest on npm', 'not checked (CARWASH_NO_UPDATE_CHECK is set)'));
  else if (!newest) out.push(row('Newest on npm', 'could not check (offline?)'));
  else out.push(row('Newest on npm', `${newest.latest}${installed && isNewer(newest.latest, installed) ? ` · to update: ${UPDATE_COMMAND}` : ''}`));
  if (newest?.warning) out.push(row('Warning', newest.warning));

  out.push(row('Node', process.version));
  out.push(row('System', `${platform} ${release()} ${arch()}`));
  out.push(row('Claude Code', claude ?? 'not found on PATH'));
  const withCodex = codexInScope(env, record);
  if (withCodex) out.push(row('Codex', codex ?? 'not found on PATH'));

  if (installed) {
    const yes = (ok) => (ok ? 'ok' : 'MISSING');
    // Installs from before Codex support do not list their tools: Claude Code.
    const tools = Array.isArray(record.tools) ? record.tools : ['claude'];
    const nodes = [];
    if (tools.includes('claude')) {
      const check = settingsCheck(env);
      if (!check.readable) {
        out.push(row('Settings', `could not read ${tilde(settingsPath(env))}`));
      } else {
        out.push(row('Status line', yes(check.statusLine)));
        out.push(row('Cache timer', cacheTimerRow(env, check.timerOff)));
        out.push(row('Plugin', pluginRow(env, now)));
        out.push(row('Hooks', HOOK_EVENTS.map((event) => `${event} ${yes(check.hooks[event])}`).join(' · ')));
        out.push(row('Session search', check.recall ? 'ok' : `MISSING: Claude will ask before searching an old session · to fix: ${UPDATE_COMMAND}`));
        nodes.push(...check.nodes);
      }
      out.push(row('/wash command', yes(existsSync(join(skillDir(env), 'SKILL.md')))));
    }
    if (tools.includes('codex')) {
      const check = codexHooksCheck(env);
      if (!check.readable) {
        out.push(row('Codex hooks', `could not read ${tilde(check.file)}`));
      } else {
        const events = Object.keys(check.hooks);
        out.push(row('Codex hooks', events.map((event) => `${event} ${yes(check.hooks[event])}`).join(' · ')));
        const present = events.filter((event) => check.hooks[event]);
        if (present.length) {
          const trusted = present.every((event) => check.trusted[event]);
          out.push(row('Codex trust', trusted ? 'ok' : 'not yet: start Codex and choose "Trust all and continue" when it asks about new hooks'));
        }
        nodes.push(...check.nodes.map(commandProgram).filter(Boolean));
      }
      out.push(row('$wash command', yes(codexSkillInstalled(env))));
    }
    const node = nodeRow([...new Set(nodes)]);
    if (node) out.push(row('Node for Carwash', node));
    let waiting = '?';
    let written = '?';
    try {
      waiting = String(readyRecords(env, now).length);
    } catch {
      // unreadable store
    }
    try {
      written = String(totals(refreshLedger(env, { now })).washes);
    } catch {
      // unreadable ledger
    }
    out.push(row('Briefs waiting', waiting));
    out.push(row('Briefs written', written));
  }

  const errors = recentErrors(env);
  out.push('');
  if (!errors.length) out.push(`Errors: none logged.`);
  else out.push(`Last ${errors.length === 1 ? 'error' : `${errors.length} errors`} (from ${tilde(errorLogPath(env))}):`, '', ...errors.map((entry) => entry.replace(/^/gm, '  ')));
  out.push('', `Something wrong? Open an issue and paste everything above: ${ISSUES_URL}`);
  out.push('Issues are public, so look it over first: error details can include folder names.');
  return out.join('\n');
}

// The status line has said "hit an error" until now; this was the look.
export function markErrorsSeen(env = process.env) {
  try {
    writeFileSync(errorsSeenPath(env), `${new Date().toISOString()}\n`, { mode: 0o600 });
  } catch {
    // nowhere to note it
  }
}
