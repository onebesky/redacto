/* global console, process */
// Fails when an installed dependency has a license outside the allowlist.
// Run with: npm run check:licenses
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// Permissive licenses, plus MPL-2.0, which is fine for build tools we do not modify or ship.
const ALLOWED = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'MPL-2.0',
  'Python-2.0',
  'Unlicense',
]);

const allowed = (license) =>
  license
    .replace(/[()]/g, '')
    .split(/\s+OR\s+/)
    .some((option) => option.split(/\s+AND\s+/).every((part) => ALLOWED.has(part.trim())));

function* packages(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.name.startsWith('@')) {
      yield* packages(path);
      continue;
    }
    const manifest = join(path, 'package.json');
    if (!existsSync(manifest)) continue;
    yield JSON.parse(readFileSync(manifest, 'utf8'));
    yield* packages(join(path, 'node_modules'));
  }
}

const counts = new Map();
const problems = [];
for (const pkg of packages('node_modules')) {
  if (!pkg.name || !pkg.version) continue;
  const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNKNOWN');
  counts.set(license, (counts.get(license) ?? 0) + 1);
  if (!allowed(license)) problems.push(`${pkg.name}@${pkg.version}: ${license}`);
}

for (const [license, count] of [...counts].sort((a, b) => b[1] - a[1])) {
  console.log(`${String(count).padStart(4)}  ${license}`);
}
if (problems.length > 0) {
  console.error(`\nLicenses that are not on the allowlist:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('\nAll dependency licenses are on the allowlist.');
