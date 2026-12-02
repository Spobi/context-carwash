#!/usr/bin/env node
// Keeps the Claude Code plugin (plugin/) in step with the npm package.
//
//   node scripts/sync-plugin.mjs            copy src/statusline/rules.mjs into the plugin
//   node scripts/sync-plugin.mjs --version  also give plugin.json the package's version
//   node scripts/sync-plugin.mjs --check    change nothing; exit 1 if anything is out of step
//
// `npm version` runs it with --version (the "version" script in package.json),
// so a release bumps both numbers in the same commit. test/plugin-sync.test.mjs
// fails when the two drift apart.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
export const RULES = root('src/statusline/rules.mjs');
export const RULES_COPY = root('plugin/hooks/shared/rules.mjs');
export const MANIFEST = root('plugin/.claude-plugin/plugin.json');
const PACKAGE = root('package.json');

// What is out of step, in words; empty when nothing is.
export function drift() {
  const problems = [];
  let copy = null;
  try {
    copy = readFileSync(RULES_COPY, 'utf8');
  } catch {
    // missing: reported below
  }
  if (copy !== readFileSync(RULES, 'utf8')) problems.push('plugin/hooks/shared/rules.mjs differs from src/statusline/rules.mjs');
  const version = JSON.parse(readFileSync(PACKAGE, 'utf8')).version;
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (manifest.version !== version) problems.push(`plugin.json is at ${manifest.version}, package.json at ${version}`);
  return problems;
}

function sync({ withVersion }) {
  writeFileSync(RULES_COPY, readFileSync(RULES, 'utf8'));
  if (withVersion) {
    const version = JSON.parse(readFileSync(PACKAGE, 'utf8')).version;
    const text = readFileSync(MANIFEST, 'utf8');
    const manifest = JSON.parse(text);
    if (manifest.version !== version) {
      // Only the number changes, so the rest of the file keeps its layout.
      writeFileSync(MANIFEST, text.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${version}"`));
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const problems = drift();
    for (const p of problems) console.error(p);
    process.exit(problems.length ? 1 : 0);
  }
  sync({ withVersion: args.includes('--version') });
  const left = drift().filter((p) => args.includes('--version') || !p.startsWith('plugin.json'));
  if (left.length) {
    for (const p of left) console.error(p);
    process.exit(1);
  }
}
