// Rebuilds every examples/*/report.html. With --check, fails if one is out of date.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport } from '../skills/offline-report/src/build.mjs';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));
const check = process.argv.includes('--check');
for (const name of readdirSync(examples).sort()) {
  const source = path.join(examples, name, 'report.md');
  if (!existsSync(source)) continue;
  const target = path.join(examples, name, 'report.html');
  const { html, diagnostics } = buildReport(readFileSync(source, 'utf8'), { file: source });
  if (diagnostics.items.length) console.error(diagnostics.format());
  const stale = !html || !existsSync(target) || readFileSync(target, 'utf8') !== html;
  if (!html || (check && stale)) process.exitCode = 1;
  else if (!check && stale) writeFileSync(target, html);
  console.log(`${name}: ${!html ? 'failed' : stale ? (check ? 'out of date' : 'rebuilt') : 'up to date'}`);
}
