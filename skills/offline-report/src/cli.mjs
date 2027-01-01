import { existsSync, mkdirSync, readFileSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildReport } from './build.mjs';
import { suggest } from './diagnostics.mjs';
import { BLOCK_SCHEMAS, FRONTMATTER_SCHEMA } from './schema/blocks.mjs';

const USAGE = `offline-report: Markdown in, one self-contained HTML file out.

  offline-report build <report.md> [-o report.html] [--root dir] [--strict] [--watch]
  offline-report validate <report.md> [--root dir] [--strict] [--json]
  offline-report schema [type]          print the JSON Schema of a block type, or list the types
  offline-report init <directory>       create a starter report

  -o, --out     output file (default: the source path with an .html extension)
  --root        widest directory that src=, images and theme files may be read from
                (default: the report's own directory)
  --strict      treat warnings as errors
  --watch       rebuild when the source changes
  --json        machine-readable diagnostics

Exit codes: 0 success, 1 the report has errors, 2 wrong usage.`;

class UsageError extends Error {}

export function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const print = (text) => stdout.write(`${text}\n`);
  const complain = (text) => stderr.write(`${text}\n`);
  try {
    let parsed;
    try {
      parsed = parseArgs({
        args: argv, allowPositionals: true,
        options: {
          out: { type: 'string', short: 'o' }, root: { type: 'string' }, strict: { type: 'boolean' },
          watch: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
        },
      });
    } catch (error) {
      throw new UsageError(error.message);
    }
    const { values, positionals: [command, target, ...extra] } = parsed;
    if (values.help || command === 'help') return print(USAGE), 0;
    if (!command) throw new UsageError('no command given');
    if (extra.length) throw new UsageError(`unexpected argument "${extra[0]}"`);

    if (command === 'schema') return schema(target, print);
    if (command === 'init') return init(target, print);
    if (command !== 'build' && command !== 'validate') {
      throw new UsageError(`unknown command "${command}".${suggest(command, ['build', 'validate', 'schema', 'init'])}`);
    }
    if (!target) throw new UsageError(`"${command}" needs a report file`);
    if (!existsSync(target) || !statSync(target).isFile()) throw new UsageError(`no such file: ${target}`);

    const run = () => {
      const { html, diagnostics } = buildReport(readFileSync(target, 'utf8'), { file: target, rootDir: values.root });
      const failed = !html || (values.strict && diagnostics.warnings.length > 0);
      if (values.json) print(JSON.stringify({ ok: !failed, diagnostics: diagnostics.sorted() }, null, 2));
      else if (diagnostics.items.length) complain(diagnostics.format());
      const counts = `${diagnostics.errors.length} error${diagnostics.errors.length === 1 ? '' : 's'}, ${diagnostics.warnings.length} warning${diagnostics.warnings.length === 1 ? '' : 's'}`;
      if (failed) {
        if (!values.json) complain(`${target}: ${counts}; nothing written`);
        return 1;
      }
      if (command === 'validate') {
        if (!values.json) print(`${target}: valid (${counts})`);
        return 0;
      }
      const out = values.out ?? target.replace(/(\.[^./\\]+)?$/, '.html');
      if (path.resolve(out) === path.resolve(target)) throw new UsageError('the output would overwrite the source');
      mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      writeFileSync(out, html);
      if (!values.json) print(`${out} (${Math.ceil(Buffer.byteLength(html) / 1024)} KB, ${counts})`);
      return 0;
    };
    const code = run();
    if (values.watch && command === 'build') {
      print(`watching ${target}; press Ctrl+C to stop`);
      watchFile(target, { interval: 400 }, () => existsSync(target) && run());
      process.once('SIGINT', () => {
        unwatchFile(target);
        process.exit(0);
      });
    }
    return code;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    complain(`${error.message}\n\n${USAGE}`);
    return 2;
  }
}

function schema(type, print) {
  const all = { ...BLOCK_SCHEMAS, 'front-matter': FRONTMATTER_SCHEMA };
  if (!type) {
    for (const [name, entry] of Object.entries(all)) print(`${name.padEnd(14)}${entry.description}`);
    return 0;
  }
  const name = type.replace(/^block:/, '');
  if (!all[name]) throw new UsageError(`unknown block type "${type}".${suggest(name, Object.keys(all))}`);
  print(JSON.stringify(all[name], null, 2));
  return 0;
}

function init(directory, print) {
  if (!directory) throw new UsageError('"init" needs a directory');
  const file = path.join(directory, 'report.md');
  if (existsSync(file)) throw new UsageError(`${file} already exists`);
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, readFileSync(new URL('../template/report.md', import.meta.url)));
  print(`${file}\nNext: offline-report build ${file}`);
  return 0;
}
