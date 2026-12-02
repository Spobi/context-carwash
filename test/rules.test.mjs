import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FULL_AT, SAFETY_MS, colorAt, hex, timeLeft, timerView, usageTtl } from '../src/statusline/rules.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;

test('a request that wrote for five minutes gets five minutes, whatever else it wrote', () => {
  assert.equal(usageTtl({ ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 900 }), '5m');
  assert.equal(usageTtl({ cache_creation: { ephemeral_5m_input_tokens: 10 } }), '5m');
  assert.equal(usageTtl({ ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 900 }), '1h');
});

test('a request that only read the cache renews the last write, or says nothing', () => {
  assert.equal(usageTtl({ cache_read_input_tokens: 40_000, ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 }, '1h'), '1h');
  assert.equal(usageTtl({ cache_read_input_tokens: 40_000 }, '5m'), '5m');
  assert.equal(usageTtl({ cache_read_input_tokens: 40_000 }, null), null);
  assert.equal(usageTtl({ cache_read_input_tokens: 40_000 }, 'forever'), null);
  // No cache read or write at all: nothing to time.
  assert.equal(usageTtl({ input_tokens: 900 }, '1h'), null);
  assert.equal(usageTtl(null, '1h'), null);
});

test('time left counts from the send time, less the safety margin', () => {
  const found = { at: 1_000_000, ttlMs: HOUR, model: 'claude-opus-5-5' };
  assert.deepEqual(timeLeft(found, 1_000_000 + 18 * MIN, 'claude-opus-5-5'), { leftMs: 42 * MIN - SAFETY_MS, ttlMs: HOUR });
  // A clock behind the send time never shows more than a whole lifetime.
  assert.deepEqual(timeLeft(found, 0, 'claude-opus-5-5'), { leftMs: HOUR - SAFETY_MS, ttlMs: HOUR });
  // Another model has its own cache: expired.
  assert.deepEqual(timeLeft(found, 1_000_000, 'claude-sonnet-5-5'), { leftMs: 0, ttlMs: HOUR });
  // A context-size tag is the same model.
  assert.equal(timeLeft(found, 1_000_000, 'claude-opus-5-5[1m]').leftMs > 0, true);
  assert.equal(timeLeft(null, 0), null);
  assert.equal(timeLeft({ at: NaN, ttlMs: HOUR }, 0), null);
});

test('the timer reads in minutes, then the status line says <1m and the plugin counts seconds', () => {
  const at = (leftMs, ttlMs = HOUR, options) => timerView({ leftMs, ttlMs }, options);
  assert.deepEqual(at(42 * MIN + 59_000), { tone: 'plain', text: '42m' });
  assert.deepEqual(at(10 * MIN + 1), { tone: 'plain', text: '10m' });
  assert.deepEqual(at(10 * MIN), { tone: 'amber', text: '10m' });
  assert.deepEqual(at(5 * MIN + 1), { tone: 'amber', text: '5m' });
  assert.deepEqual(at(5 * MIN), { tone: 'red', text: '5m' });
  assert.deepEqual(at(42_400), { tone: 'red', text: '<1m' });
  assert.deepEqual(at(42_400, HOUR, { seconds: true }), { tone: 'red', text: '0:42' });
  assert.deepEqual(at(200, HOUR, { seconds: true }), { tone: 'red', text: '0:01' });
  assert.deepEqual(at(0), { tone: 'expired', text: 'expired' });
  assert.deepEqual(at(-5), { tone: 'expired', text: 'expired' });
  // The five-minute cache's last stretch is two minutes.
  assert.deepEqual(at(2 * MIN + 1, 5 * MIN), { tone: 'plain', text: '2m' });
  assert.deepEqual(at(2 * MIN, 5 * MIN), { tone: 'amber', text: '2m' });
  assert.deepEqual(at(MIN, 5 * MIN), { tone: 'red', text: '1m' });
  assert.equal(timerView(null), null);
  // The plugin's warning setting moves the one-hour stretch, never the five-minute one.
  assert.deepEqual(at(20 * MIN, HOUR, { warnMs: 20 * MIN }), { tone: 'amber', text: '20m' });
  assert.deepEqual(at(10 * MIN, HOUR, { warnMs: 20 * MIN }), { tone: 'red', text: '10m' });
  assert.deepEqual(at(2 * MIN, 5 * MIN, { warnMs: 20 * MIN }), { tone: 'amber', text: '2m' });
});

test('the meter is red from the point it says "getting full"', () => {
  assert.equal(FULL_AT, 60);
  assert.deepEqual(colorAt(FULL_AT), [0xc4, 0x3d, 0x32]);
  assert.equal(hex(colorAt(FULL_AT)), '#c43d32');
  assert.equal(hex([0, 10, 255]), '#000aff');
});
