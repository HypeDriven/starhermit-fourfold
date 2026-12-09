import { readFileSync, writeFileSync } from 'node:fs';

// The platform evaluates a single script. Bundle the shipped rules verbatim
// before the server entry so hosted matches use the same move validation.
const files = ['js/rng.js', 'js/rules.js', 'tools/server-entry.js'];
export function buildServer() {
  return '// Generated from ' + files.join(', ') + '.\n' +
    files.map((name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8').trimEnd()).join('\n\n') + '\n';
}
export function writeServer() {
  writeFileSync(new URL('../score-script.js', import.meta.url), buildServer());
}
