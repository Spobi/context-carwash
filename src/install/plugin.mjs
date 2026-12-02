import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from '../files.mjs';
import { carwashHome, sessionsDir } from '../paths.mjs';
import { isNewer } from './update.mjs';

// The Claude Code plugin: rows above the prompt with the meter, a live cache
// timer and buttons, in the terminal, the desktop app and VS Code. It lives in
// this repository's plugin/ folder and is installed through Claude Code's own
// plugin commands, never copied by this installer. The npm package stays the
// base: /wash, its hooks and the status line.

export const MARKETPLACE = 'Spobi/context-carwash';
export const PLUGIN_ID = 'carwash@context-carwash';
// The first Claude Code that loads the plugin's hooks module.
export const PLUGIN_MIN_CLAUDE = '2.1.281';
export const PLUGIN_INSTALL_LINE = `claude plugin marketplace add ${MARKETPLACE} && claude plugin install ${PLUGIN_ID}`;

// Run the claude command: { status, stdout, stderr }.
export function claudeRun(args, { env = process.env, platform = process.platform } = {}) {
  const r = spawnSync('claude', args, { env, encoding: 'utf8', timeout: 120_000, shell: platform === 'win32', windowsHide: true });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// "2.1.332 (Claude Code)" is new enough for the plugin.
export function claudeTakesPlugin(version) {
  const v = /\d+\.\d+\.\d+/.exec(version ?? '')?.[0];
  return Boolean(v) && (v === PLUGIN_MIN_CLAUDE || isNewer(v, PLUGIN_MIN_CLAUDE));
}

export function pluginInstalled(run = claudeRun) {
  const r = run(['plugin', 'list']);
  return r.status === 0 && r.stdout.includes(PLUGIN_ID);
}

// Add this repository as a plugin marketplace, then install the plugin from
// it. True once it is installed.
export function installPlugin(run = claudeRun) {
  const added = run(['plugin', 'marketplace', 'add', MARKETPLACE]);
  if (added.status !== 0 && !/already/i.test(added.stdout + added.stderr)) return false;
  return run(['plugin', 'install', PLUGIN_ID]).status === 0;
}

// Remove the plugin, then the marketplace the installer added for it. True
// once the plugin is gone.
export function uninstallPlugin(run = claudeRun) {
  const removed = run(['plugin', 'uninstall', PLUGIN_ID]);
  if (removed.status !== 0) return false;
  run(['plugin', 'marketplace', 'remove', 'context-carwash']);
  return true;
}

const ago = (ms) => {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
};

// For `carwash doctor`: when the plugin's rows were last up (its heartbeat),
// and how its own cache timer has done.
export function pluginRow(env = process.env, now = Date.now()) {
  let newest = 0;
  try {
    for (const name of readdirSync(sessionsDir(env))) {
      if (!name.endsWith('.band.json')) continue;
      newest = Math.max(newest, statSync(join(sessionsDir(env), name)).mtimeMs);
    }
  } catch {
    // no sessions folder yet
  }
  if (!newest) return `not seen (optional, adds a live timer and buttons above the prompt: ${PLUGIN_INSTALL_LINE})`;
  const checks = readJson(join(carwashHome(env), 'plugin-checks.json'));
  const checked = Number.isFinite(checks?.checked) ? checks.checked : 0;
  const missed = Number.isFinite(checks?.missed) ? checks.missed : 0;
  const timer = !checked ? '' : missed ? ` · its timer: cache gone after ${missed} of ${checked} pauses it called warm` : ` · its timer: right after all ${checked} pauses checked`;
  return `rows last up ${ago(now - newest)}${timer}`;
}
