import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MANIFEST, RULES, RULES_COPY, drift } from '../scripts/sync-plugin.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

test('the plugin runs the same timer rules as the status line', () => {
  assert.deepEqual(drift(), [], 'run: node scripts/sync-plugin.mjs');
  assert.equal(readFileSync(RULES_COPY, 'utf8'), readFileSync(RULES, 'utf8'));
});

test('the rules use nothing the plugin lacks: no imports, no Node', () => {
  const text = readFileSync(RULES, 'utf8');
  assert.doesNotMatch(text, /^\s*import\s/m);
  assert.doesNotMatch(text, /\b(require|process|Buffer|__dirname)\b/);
});

test("the rules' type declarations name exactly what the rules export", () => {
  const exported = (text, pattern) => new Set([...text.matchAll(pattern)].map((m) => m[1]));
  const names = exported(readFileSync(RULES, 'utf8'), /^export (?:const|function) ([A-Za-z_]+)/gm);
  const declared = exported(readFileSync(RULES_COPY.replace(/\.mjs$/, '.d.mts'), 'utf8'), /^export (?:const|function) ([A-Za-z_]+)/gm);
  assert.deepEqual([...declared].sort(), [...names].sort());
});

test('the plugin has the same version as the package', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(JSON.parse(readFileSync(MANIFEST, 'utf8')).version, pkg.version);
  // npm version keeps them together in the release commit.
  assert.match(pkg.scripts.version, /sync-plugin\.mjs --version/);
});

test('nothing of the plugin reaches the npm package', () => {
  const npm = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(npm.status, 0, npm.stderr);
  const files = JSON.parse(npm.stdout)[0].files.map((f) => f.path.replace(/\\/g, '/'));
  assert.ok(files.includes('bin/carwash.mjs'));
  assert.ok(files.includes('src/statusline/rules.mjs'));
  for (const path of files) {
    assert.doesNotMatch(path, /^(plugin|scripts|spikes|compact-test|\.claude-plugin)\//, path);
  }
});
