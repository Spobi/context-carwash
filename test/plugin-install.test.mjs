import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PLUGIN_ID, claudeTakesPlugin, installPlugin, pluginInstalled, pluginRow, uninstallPlugin } from '../src/install/plugin.mjs';
import { main } from '../src/cli.mjs';

test('the plugin needs Claude Code 2.1.281 or newer', () => {
  assert.equal(claudeTakesPlugin('2.1.332 (Claude Code)'), true);
  assert.equal(claudeTakesPlugin('2.1.281'), true);
  assert.equal(claudeTakesPlugin('2.1.272 (Claude Code)'), false);
  assert.equal(claudeTakesPlugin(null), false);
  assert.equal(claudeTakesPlugin('not a version'), false);
});

test('adding the plugin adds the marketplace, then installs from it', () => {
  const calls = [];
  const run = (args) => (calls.push(args.join(' ')), { status: 0, stdout: '', stderr: '' });
  assert.equal(installPlugin(run), true);
  assert.deepEqual(calls, ['plugin marketplace add Spobi/context-carwash', `plugin install ${PLUGIN_ID}`]);
  // A marketplace added before is fine.
  const again = (args) => (args[1] === 'marketplace' ? { status: 1, stdout: '', stderr: 'already added' } : { status: 0, stdout: '', stderr: '' });
  assert.equal(installPlugin(again), true);
  const broken = () => ({ status: 1, stdout: '', stderr: 'no network' });
  assert.equal(installPlugin(broken), false);
});

test('whether the plugin is installed comes from claude plugin list', () => {
  assert.equal(pluginInstalled(() => ({ status: 0, stdout: `  ❯ ${PLUGIN_ID}\n    Version: 0.3.0`, stderr: '' })), true);
  assert.equal(pluginInstalled(() => ({ status: 0, stdout: 'No plugins installed', stderr: '' })), false);
  assert.equal(pluginInstalled(() => ({ status: 1, stdout: '', stderr: '' })), false);
});

test("doctor's plugin row: its last heartbeat and its own timer's record", () => {
  const home = mkdtempSync(join(tmpdir(), 'carwash-plugin-'));
  const env = { CARWASH_HOME: home };
  const now = Date.now();
  assert.match(pluginRow(env, now), /^not seen \(optional/);
  mkdirSync(join(home, 'sessions'));
  const beat = join(home, 'sessions', 'S1.band.json');
  writeFileSync(beat, '{}');
  utimesSync(beat, new Date(now - 3 * 60_000), new Date(now - 3 * 60_000));
  assert.equal(pluginRow(env, now), 'rows last up 3 min ago');
  writeFileSync(join(home, 'plugin-checks.json'), JSON.stringify({ checked: 12, missed: 0 }));
  assert.equal(pluginRow(env, now), 'rows last up 3 min ago · its timer: right after all 12 pauses checked');
  writeFileSync(join(home, 'plugin-checks.json'), JSON.stringify({ checked: 12, missed: 1 }));
  assert.match(pluginRow(env, now), /cache gone after 1 of 12 pauses/);
});

test('removing the plugin removes it, then its marketplace entry', () => {
  const calls = [];
  const run = (args) => (calls.push(args.join(' ')), { status: 0, stdout: '', stderr: '' });
  assert.equal(uninstallPlugin(run), true);
  assert.deepEqual(calls, [`plugin uninstall ${PLUGIN_ID}`, 'plugin marketplace remove context-carwash']);
  assert.equal(uninstallPlugin(() => ({ status: 1, stdout: '', stderr: '' })), false);
});

test('uninstall lists the plugin, asks once, and removes both', async () => {
  const home = mkdtempSync(join(tmpdir(), 'carwash-uninstall-'));
  const env = { ...process.env, CARWASH_HOME: join(home, 'carwash'), CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex'), CARWASH_NO_UPDATE_CHECK: '1' };
  delete env.CARWASH_NO_PLUGIN_OFFER;
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true });
  const calls = [];
  const runClaude = (args) => (calls.push(args.join(' ')), { status: 0, stdout: args[1] === 'list' ? `  ❯ ${PLUGIN_ID}` : '', stderr: '' });
  let out = '';
  const stdout = { write: (t) => (out += t) };
  const status = await main(['uninstall', '--yes'], { env, stdout, claude: () => '2.1.332 (Claude Code)', runClaude });
  assert.equal(status, 0);
  assert.match(out, /the Carwash plugin in Claude Code \(carwash@context-carwash\)/);
  assert.match(out, /Uninstalled\./);
  assert.deepEqual(calls, ['plugin list', `plugin uninstall ${PLUGIN_ID}`, 'plugin marketplace remove context-carwash']);
});
