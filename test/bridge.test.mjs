import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BRIDGE_SCHEMA, bridge } from '../src/bridge.mjs';
import { startWash } from '../src/wash/session.mjs';
import { addRecord, claim } from '../src/wash/store.mjs';

const BIN = fileURLToPath(new URL('../bin/carwash.mjs', import.meta.url));
const home = () => ({ CARWASH_HOME: mkdtempSync(join(tmpdir(), 'carwash-bridge-')) });
const brief = (sessionId, extra = {}) => ({
  level: 'mid',
  title: 'Retry logic',
  tokens: 2100,
  used: 180_000,
  source: { sessionId },
  owner: { pid: 1, start: null, sessionId },
  brief: '# Carwash brief: Retry logic\n\n## Core\n- Objective: x',
  ...extra,
});

test('the bridge says nothing about a session that has not washed', () => {
  const env = home();
  const out = bridge({ env, sessionId: 'S1' });
  assert.equal(out.schema, BRIDGE_SCHEMA);
  assert.deepEqual({ ...out, version: null }, { schema: BRIDGE_SCHEMA, version: null, washing: null, briefWaiting: null, carriedOver: null, stats: null });
});

test("a wash in progress, then this session's waiting brief, with its text", () => {
  const env = home();
  startWash(env, 'S1', { promptId: 'P', level: 'light', cap: 1800, used: 180_000, startedAt: Date.now(), rewrites: 0 });
  assert.deepEqual(bridge({ env, sessionId: 'S1' }).washing, { level: 'light' });
  const record = addRecord(env, brief('S1'));
  const waiting = bridge({ env, sessionId: 'S1' }).briefWaiting;
  assert.equal(waiting.id, record.id);
  assert.equal(waiting.title, 'Retry logic');
  assert.equal(waiting.tokens, 2100);
  assert.match(waiting.brief, /## Core/);
  // Another session's brief is not this one's.
  assert.equal(bridge({ env, sessionId: 'S2' }).briefWaiting, null);
});

test('the new session after /clear sees the brief it started with', () => {
  const env = home();
  const record = addRecord(env, brief('S1'));
  claim(env, record, 'S2');
  const out = bridge({ env, sessionId: 'S2' });
  assert.equal(out.briefWaiting, null);
  assert.equal(out.carriedOver.id, record.id);
  assert.equal(out.carriedOver.used, 180_000);
  assert.equal('brief' in out.carriedOver, false);
  assert.equal(bridge({ env, sessionId: 'S1' }).carriedOver, null);
});

test('a malformed session id is never used to look anything up', () => {
  const env = home();
  addRecord(env, brief('../x'));
  for (const id of ['../x', '', null, 'a/b']) assert.equal(bridge({ env, sessionId: id }).briefWaiting, null);
});

test('carwash bridge prints one line of JSON', () => {
  const env = { ...process.env, ...home() };
  const run = spawnSync(process.execPath, [BIN, 'bridge', '--json', '--session', 'S1'], { env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim().split('\n').length, 1);
  assert.equal(JSON.parse(run.stdout).schema, BRIDGE_SCHEMA);
  const withStats = JSON.parse(spawnSync(process.execPath, [BIN, 'bridge', '--json', '--stats'], { env, encoding: 'utf8' }).stdout);
  assert.equal(withStats.stats.washes, 0);
});
