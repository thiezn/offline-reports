import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { buildReport } from './build.mjs';
import { suggest } from './diagnostics.mjs';
import { hasInstalledSkill, InstallError, installSkill, pull, setup, system, uninstall } from './install.mjs';
import { outline } from './outline.mjs';
import { BLOCK_SCHEMAS, FRONTMATTER_SCHEMA } from './schema/blocks.mjs';
import { VERSION } from './version.mjs';

class UsageError extends Error {}

const ROOT = { type: 'string', value: '<dir>', about: "Widest directory that datasets, images and themes may be read from. Default: the report's own directory" };
const STRICT = { type: 'boolean', about: 'Treat warnings as errors' };
const JSON_OUT = { type: 'boolean', about: 'Print diagnostics as JSON' };
const DRY = { type: 'boolean', about: 'Show what would happen and change nothing' };
const TYPES = Object.keys(BLOCK_SCHEMAS);

const COMMANDS = {
  init: {
    group: 'Write reports', args: '<directory>', summary: 'Create a small starter report',
    about: 'Creates <directory>/report.md. An existing report is never overwritten.',
    examples: ['offline-report init incident-42'], run: init,
  },
  build: {
    group: 'Write reports', args: '<report.md>', summary: 'Turn a report into one HTML file',
    about: 'Checks the report and writes a self-contained HTML file. With any error, nothing is written.',
    options: {
      out: { type: 'string', short: 'o', value: '<file>', about: 'Output file. Default: the report path, ending in .html' },
      root: ROOT, strict: STRICT, watch: { type: 'boolean', short: 'w', about: 'Build again whenever report.md changes' }, json: JSON_OUT,
    },
    examples: ['offline-report build report.md', 'offline-report build report.md -o public/index.html --watch'], run: compile,
  },
  validate: {
    group: 'Write reports', args: '<report.md>', summary: 'Check a report without writing anything',
    about: 'Reports every mistake with its line and, where possible, a suggested fix.',
    options: { root: ROOT, strict: STRICT, json: JSON_OUT },
    examples: ['offline-report validate report.md --strict'], run: compile,
  },
  schema: {
    group: 'Look things up', args: '[type]', summary: 'Show the properties of a block type',
    about: `Without a type, lists them all. Types: ${[...TYPES, 'front-matter'].join(', ')}.`,
    options: { json: { type: 'boolean', about: 'Print the full JSON Schema, for editors and other tools' } },
    examples: ['offline-report schema graph', 'offline-report schema chart --json'], run: schema,
  },
  example: {
    group: 'Look things up', args: '<type>', summary: 'Print a working example of a block type',
    about: `Types: ${TYPES.join(', ')}.`,
    examples: ['offline-report example sequence'], run: example,
  },
  setup: {
    group: 'Install', args: '', summary: 'Make the offline-report command available everywhere',
    about: 'Links the command into ~/.local/bin. If that folder is not on PATH, adds it in the startup file of your shell (bash, zsh, fish or ~/.profile). Safe to run again.',
    options: {
      'no-modify-path': { type: 'boolean', about: 'Leave shell files alone and print the line to add' },
      force: { type: 'boolean', about: 'Replace a file of the same name made by something else' }, 'dry-run': DRY,
    },
    examples: ['offline-report setup --dry-run'],
    run: ({ values, at, print }) => printAll(setup(at, { force: values.force, dryRun: values['dry-run'], modifyPath: !values['no-modify-path'] }), print),
  },
  'install-skill': {
    group: 'Install', args: '', summary: 'Install the skill for Claude Code or another agent',
    about: 'Copies the skill to ~/.claude/skills (or $CLAUDE_CONFIG_DIR/skills), so that every project can use it. Run again to refresh the copy. Copies with local changes are not overwritten.',
    options: {
      project: { type: 'string', value: '<dir>', about: 'Install into <dir>/.claude/skills, for that project only' },
      dir: { type: 'string', value: '<dir>', about: 'Install into another skills folder, for other agents' },
      force: { type: 'boolean', about: 'Overwrite local changes or an unknown folder' }, 'dry-run': DRY,
    },
    examples: ['offline-report install-skill', 'offline-report install-skill --project .', 'offline-report install-skill --dir ~/.agents/skills'],
    run: ({ values, at, print }) => {
      if (values.project !== undefined && values.dir !== undefined) throw new UsageError('use either --project or --dir, not both');
      return printAll(installSkill(at, { project: values.project, dir: values.dir, force: values.force, dryRun: values['dry-run'], version: VERSION }), print);
    },
  },
  update: {
    group: 'Install', args: '', summary: 'Fetch the newest version and refresh the installed skill',
    about: 'Runs "git pull --ff-only" in the clone that the command comes from, then refreshes the skill in ~/.claude/skills if it was installed there. Skills installed with --project or --dir need install-skill again.',
    examples: ['offline-report update'],
    run: ({ at, print }) => {
      const { before, after } = pull(at);
      print(before === after ? `offline-report ${VERSION} is up to date` : 'offline-report was updated');
      // The files on disk may be newer than the code in memory, so a new process does the copying.
      if (!hasInstalledSkill(at)) return 0;
      return spawnSync(process.execPath, [at.target, 'install-skill'], { stdio: 'inherit' }).status ?? 1;
    },
  },
  uninstall: {
    group: 'Install', args: '', summary: 'Remove the command, its PATH lines and the installed skill',
    about: 'Undoes setup and install-skill. Your reports, the clone and skills installed with --project or --dir stay.',
    options: { force: { type: 'boolean', about: 'Also remove a skill with local changes' }, 'dry-run': DRY },
    examples: ['offline-report uninstall --dry-run'],
    run: ({ values, at, print }) => printAll(uninstall(at, { force: values.force, dryRun: values['dry-run'] }), print),
  },
};

const HELP = { help: { type: 'boolean', short: 'h', about: 'Show this help' } };

function wrap(text, width) {
  const lines = [''];
  for (const word of text.split(' ')) {
    if (lines.at(-1) && lines.at(-1).length + word.length >= width) lines.push('');
    lines[lines.length - 1] += `${lines.at(-1) ? ' ' : ''}${word}`;
  }
  return lines;
}

function columns(rows) {
  const width = Math.max(...rows.map(([name]) => name.length)) + 3;
  return rows.map(([name, about]) => `  ${name.padEnd(width)}${wrap(about, 78 - width).join(`\n${' '.repeat(width + 2)}`)}`).join('\n');
}

export function overview() {
  const groups = [...new Set(Object.values(COMMANDS).map((command) => command.group))];
  return [
    `offline-report ${VERSION}`, 'Turns Markdown and data into one interactive HTML report that works offline.', '',
    'Usage: offline-report <command> [options]',
    ...groups.flatMap((group) => ['', `${group}:`, columns(Object.entries(COMMANDS).filter(([, command]) => command.group === group).map(([name, { args, summary }]) => [`${name} ${args}`.trim(), summary]))]),
    '', 'Options:', columns([['-h, --help', 'Show help, also for one command: offline-report build --help'], ['-v, --version', 'Show the version']]),
    '', 'Exit codes: 0 success, 1 the report has errors or a step failed, 2 wrong usage.',
  ].join('\n');
}

function helpFor(name) {
  const { args, about, options = {}, examples } = COMMANDS[name];
  const rows = Object.entries({ ...options, ...HELP }).map(([key, { short, value, about: text }]) => [`${short ? `-${short}, ` : '    '}--${key}${value ? ` ${value}` : ''}`, text]);
  return [
    ...wrap(about, 80), '', `Usage: offline-report ${name}${args ? ` ${args}` : ''} [options]`, '', 'Options:', columns(rows), '', 'Examples:', ...examples.map((line) => `  ${line}`),
  ].join('\n');
}

export function main(argv, { stdout = process.stdout, stderr = process.stderr, at = system() } = {}) {
  const print = (text) => stdout.write(`${text}\n`);
  const complain = (text) => stderr.write(`${text}\n`);
  let name;
  try {
    const [first, ...rest] = argv;
    if (first === undefined) throw new UsageError('no command given');
    if (first === '--version' || first === '-v') return print(VERSION), 0;
    if (first === '--help' || first === '-h' || (first === 'help' && !rest.length)) return print(overview()), 0;
    const wanted = first === 'help' ? rest[0] : first;
    if (!Object.hasOwn(COMMANDS, wanted)) throw new UsageError(`unknown command "${wanted}".${suggest(wanted, Object.keys(COMMANDS))}`);
    name = wanted;
    if (first === 'help') return print(helpFor(name)), 0;

    const command = COMMANDS[name];
    const options = { ...command.options, ...HELP };
    let parsed;
    try {
      parsed = parseArgs({ args: rest, allowPositionals: true, options: Object.fromEntries(Object.entries(options).map(([key, { type, short }]) => [key, { type, ...(short ? { short } : {}) }])) });
    } catch (error) {
      const flag = error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && error.message.match(/'(-[^']*)'/)?.[1];
      throw new UsageError(flag ? `"${name}" has no option "${flag}".${suggest(flag, Object.keys(options).map((key) => `--${key}`))}` : error.message);
    }
    const { values, positionals } = parsed;
    if (values.help) return print(helpFor(name)), 0;
    const allowed = command.args ? 1 : 0;
    if (positionals.length > allowed) throw new UsageError(`unexpected argument "${positionals[allowed]}"`);
    if (command.args.startsWith('<') && !positionals.length) throw new UsageError(`"${name}" needs ${command.args}`);
    return command.run({ name, target: positionals[0], values, print, complain, at });
  } catch (error) {
    // Problems with files and permissions are the user's to solve, so they need no stack trace.
    if (error instanceof InstallError || (error.syscall && error.code)) return complain(error.message), 1;
    if (!(error instanceof UsageError)) throw error;
    complain(`${error.message}\n${name ? `See: offline-report ${name} --help` : `\n${overview()}`}`);
    return 2;
  }
}

const printAll = (lines, print) => (lines.forEach((line) => print(line)), 0);

function compile({ name: command, target, values, print, complain }) {
  if (!existsSync(target) || !statSync(target).isFile()) throw new UsageError(`no such file: ${target}`);
  const plural = (list, noun) => `${list.length} ${noun}${list.length === 1 ? '' : 's'}`;
  const run = () => {
    const { html, diagnostics } = buildReport(readFileSync(target, 'utf8'), { file: target, rootDir: values.root });
    const failed = !html || (values.strict && diagnostics.warnings.length > 0);
    if (values.json) print(JSON.stringify({ ok: !failed, diagnostics: diagnostics.sorted() }, null, 2));
    else if (diagnostics.items.length) complain(diagnostics.format());
    const counts = `${plural(diagnostics.errors, 'error')}, ${plural(diagnostics.warnings, 'warning')}`;
    if (failed) {
      if (!values.json) complain(`${target}: ${counts}${command === 'build' ? '; nothing written' : ''}`);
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
  if (values.watch) {
    print(`watching ${target}; press Ctrl+C to stop`);
    watchFile(target, { interval: 400 }, () => existsSync(target) && run());
    process.once('SIGINT', () => {
      unwatchFile(target);
      process.exit(0);
    });
  }
  return code;
}

function blockType(type, types) {
  const name = type.replace(/^block:/, '');
  if (!types.includes(name)) throw new UsageError(`unknown block type "${type}".${suggest(name, types)}`);
  return name;
}

function schema({ target, values, print }) {
  const all = { ...BLOCK_SCHEMAS, 'front-matter': FRONTMATTER_SCHEMA };
  if (!target) print(columns(Object.entries(all).map(([name, entry]) => [name, entry.description])));
  else {
    const entry = all[blockType(target, Object.keys(all))];
    print(values.json ? JSON.stringify(entry, null, 2) : outline(entry));
  }
  return 0;
}

function example({ target, print }) {
  const name = blockType(target, TYPES);
  const reference = readFileSync(new URL('../references/blocks.md', import.meta.url), 'utf8');
  print(reference.match(new RegExp(`^\`\`\`block:${name}\\n[\\s\\S]*?^\`\`\`$`, 'm'))[0]);
  return 0;
}

function init({ target, print }) {
  const file = path.join(target, 'report.md');
  if (existsSync(file)) throw new UsageError(`${file} already exists`);
  mkdirSync(target, { recursive: true });
  writeFileSync(file, readFileSync(new URL('../template/report.md', import.meta.url)));
  print(`${file}\nNext: offline-report build ${file}`);
  return 0;
}
