// Measures this repository and writes data/. Run it before rebuilding the report:
//   node examples/codebase-health/collect.mjs && npm run build:examples
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const skill = path.join(root, 'skills/offline-report/src');
const out = (name, text) => writeFileSync(fileURLToPath(new URL(`data/${name}`, import.meta.url)), text);

const files = readdirSync(skill, { recursive: true }).filter((name) => name.endsWith('.mjs')).map((name) => name.split(path.sep).join('/')).sort();
const source = new Map(files.map((name) => [name, readFileSync(path.join(skill, name), 'utf8')]));

/** Blanks comments and string contents, so that only code is counted. Template literals keep their expressions. */
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$|'(?:\\.|[^'\\\n])*'/gm, (match) => (match[0] === "'" ? "''" : ''));

// Coverage of the modules that run in Node; browser modules are exercised by test/browser.test.mjs instead.
const lcov = spawnSync(process.execPath, ['--test', '--experimental-test-coverage', '--test-reporter=lcov', 'test/source.test.mjs', 'test/layout.test.mjs', 'test/build.test.mjs', 'test/docs.test.mjs', 'test/install.test.mjs', 'test/redact.test.mjs'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const coverage = new Map();
for (const record of lcov.split('end_of_record')) {
  const file = record.match(/^SF:(.*)$/m)?.[1];
  const found = Number(record.match(/^LF:(\d+)$/m)?.[1]);
  const hit = Number(record.match(/^LH:(\d+)$/m)?.[1]);
  if (!file || !found) continue;
  const name = path.relative(skill, path.resolve(root, file)).split(path.sep).join('/');
  if (source.has(name)) coverage.set(name, (100 * hit) / found);
}

const imports = [];
for (const [name, text] of source) {
  for (const [, target] of text.matchAll(/^import[\s\S]*?from '(\.[^']+)'/gm)) imports.push([name, path.posix.join(path.posix.dirname(name), target)]);
}

const rows = files.map((name) => {
  const code = strip(source.get(name));
  const browser = name.startsWith('runtime/');
  const covered = browser ? undefined : coverage.get(name);
  return {
    path: `src/${name}`,
    area: name.includes('/') ? name.split('/')[0] : 'core',
    lines: code.split('\n').filter((line) => line.trim()).length,
    branches: (code.match(/\b(?:if|for|while|case|catch)\b|&&|\|\||\?\?|\?(?![.?])/g) ?? []).length,
    coverage: covered === undefined ? '' : covered.toFixed(1),
    used_by: imports.filter(([, to]) => to === name).length,
    uses: imports.filter(([from]) => from === name).length,
    status: covered === undefined ? 'neutral' : covered >= 90 ? 'success' : covered >= 75 ? 'info' : 'warning',
  };
});
const columns = Object.keys(rows[0]);
out('files.csv', `${[columns, ...rows.map((row) => columns.map((column) => row[column]))].map((line) => line.join(',')).join('\n')}\n`);

const areas = [...new Set(rows.map((row) => row.area))].map((area) => {
  const own = rows.filter((row) => row.area === area);
  const sum = (key) => own.reduce((total, row) => total + row[key], 0);
  return [area, own.length, sum('lines'), sum('branches'), (100 * sum('branches') / sum('lines')).toFixed(1)];
}).sort((a, b) => b[2] - a[2]);
out('areas.csv', `id,files,lines,branches,density\n${areas.map((line) => line.join(',')).join('\n')}\n`);

/** Copies a real excerpt, from a line that contains `from` to the next line that equals `to`. */
const excerpt = (name, from, to) => {
  const lines = source.get(name).split('\n');
  const start = lines.findIndex((line) => line.includes(from));
  const end = lines.findIndex((line, i) => i >= start && line === to);
  if (start < 0 || end < 0) throw new Error(`excerpt not found: ${name}, ${from}`);
  return lines.slice(start, end + 1).join('\n');
};
const ci = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8').trim();
out('code.snippets', [
  `=== build javascript src/build.mjs\n${excerpt('build.mjs', 'export function buildReport', '}')}`,
  `=== validate javascript src/schema/validator.mjs\n${excerpt('schema/validator.mjs', 'export function validate', '}')}`,
  `=== resolve javascript src/shared/pointer.mjs\n${excerpt('shared/pointer.mjs', 'export function parseRef', '}')}`,
  `=== layout javascript src/layout/layered.mjs\n${excerpt('layout/layered.mjs', 'export function isotonic', '}')}`,
  `=== bundle javascript src/bundle.mjs\n${excerpt('bundle.mjs', 'export function bundleScript', '}')}`,
  `=== embed javascript src/page.mjs\n${excerpt('page.mjs', 'export const embedJson', '')}`,
  `=== ci yaml .github/workflows/ci.yml\n${ci}`,
].join('\n\n') + '\n');
console.log(`${rows.length} modules, ${coverage.size} with coverage`);
