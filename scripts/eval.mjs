#!/usr/bin/env node
// Measures the compiler and its reports, and compares the result with earlier runs in evals/history.json.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCases } from '../evals/cases.mjs';
import { compare, findRun, KEEP, prune, readHistory, sameMachine, writeHistory } from '../evals/history.mjs';
import { measureBuild, measurePage, measureSkill, METRICS } from '../evals/measure.mjs';
import { VERSION } from '../skills/offline-report/src/version.mjs';
import { chromium, HOW_TO_INSTALL } from './chromium.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const HELP = `Measures build time, file size, diagram quality and page speed, and compares with earlier runs.

Usage: node scripts/eval.mjs [command] [options]

Commands:
  run                  Measure now and compare with the last saved run (default)
  list                 Show the saved runs
  compare <a> [<b>]    Compare two saved runs; <b> defaults to the last one
  prune                Delete old runs: needs --keep, --before or both
  delete <run>...      Delete runs by id or label

Options for run:
  --save               Add the run to the history. Keeps the newest ${KEEP} unlabelled runs
  --label <name>       Save, and name the run. Labelled runs are not pruned
  --against <run>      Compare with this run instead of the last one
  --case <name>        Measure only this case; can be repeated, cannot be saved
  --no-browser         Skip the page measurements
  --json               Print the run as JSON

Options for prune:
  --keep <n>           Keep only the newest n unlabelled runs
  --before <date>      Delete runs from before this date, such as 2025-06-01
  --labelled           Let --keep and --before delete labelled runs too
  --dry-run            Show what would be deleted

Other:
  --history <file>     Use another history file. Default: evals/history.json
  -h, --help           Show this help

<run> is an id, a label, or "last". Times are compared only between runs on the same kind of machine.
Exit codes: 0 no regressions, 1 a regression or a broken report, 2 wrong usage.`;

class Usage extends Error {}

const show = (metric, value) => {
  if (value === undefined) return '-';
  const { unit } = METRICS[metric];
  return unit === 'KB' ? `${(value / 1024).toFixed(1)} KB` : `${value}${unit && ` ${unit}`}`;
};
const MARK = { better: ' (better)', worse: ' (WORSE)' };

function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => (column ? cell.padStart(widths[column]) : cell.padEnd(widths[column]))).join('  ').trimEnd()).join('\n');
}

function printComparison(run, rows) {
  for (const section of ['cases', 'skill']) {
    const entries = Object.keys(run[section] ?? {});
    const metrics = Object.keys(METRICS).filter((metric) => entries.some((name) => run[section][name][metric] !== undefined));
    if (!metrics.length) continue;
    console.log(`\n${table([[section === 'cases' ? 'report' : 'skill text', ...metrics.map((metric) => METRICS[metric].label)], ...entries.map((name) => [name, ...metrics.map((metric) => {
      const row = rows.find((entry) => entry.name === name && entry.metric === metric);
      return `${show(metric, run[section][name][metric])}${MARK[row?.verdict] ?? ''}`;
    })])])}`);
  }
  const notable = rows.filter((row) => row.verdict === 'worse' || row.verdict === 'better');
  if (notable.length) console.log('');
  for (const row of notable) console.log(`${row.verdict.padEnd(6)} ${row.name}, ${METRICS[row.metric].label}: ${show(row.metric, row.before)} -> ${show(row.metric, row.now)}`);
  const changed = [...new Set(rows.filter((row) => row.changedInput).map((row) => row.name))];
  if (changed.length) console.log(`\nNot compared, because their content changed: ${changed.join(', ')}`);
}

const describe = (run) => `${run.id}${run.label ? ` "${run.label}"` : ''} (version ${run.version}, commit ${run.commit})`;

function commit() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return git('rev-parse', '--short=10', 'HEAD') + (git('status', '--porcelain', '--', 'skills') ? '+changes' : '');
  } catch {
    return 'unknown';
  }
}

async function measure({ only, withBrowser, progress }) {
  const all = loadCases();
  const unknown = only.filter((name) => !all.some((item) => item.name === name));
  if (unknown.length) throw new Usage(`unknown case "${unknown[0]}"; there are: ${all.map((item) => item.name).join(', ')}`);
  const time = new Date().toISOString();
  const run = {
    id: time.slice(0, 19).replace(/[-:]/g, ''), time, version: VERSION, commit: commit(),
    machine: { cpu: os.cpus()[0]?.model ?? 'unknown', cores: os.cpus().length, platform: `${process.platform}-${process.arch}`, node: process.versions.node.split('.')[0] },
    cases: {}, skill: measureSkill(),
  };
  const broken = [];
  const dir = mkdtempSync(path.join(os.tmpdir(), 'offline-report-eval-'));
  const browser = withBrowser ? await chromium.launch() : null;
  try {
    // One at a time: measurements that share the processor would disturb each other.
    for (const item of all.filter(({ name }) => !only.length || only.includes(name))) {
      progress(item.name);
      const built = measureBuild(item, dir);
      const page = browser && built.output ? await measurePage(browser, built.output) : { metrics: {}, problems: [] };
      run.cases[item.name] = { input: item.input, ...built.metrics, ...page.metrics };
      for (const problem of [...built.problems, ...page.problems]) broken.push(`${item.name}: ${problem}`);
    }
  } finally {
    await browser?.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return { run, broken };
}

const need = (runs, wanted) => {
  const run = findRun(runs, wanted);
  if (!run) throw new Usage(`no saved run "${wanted}"; see: node scripts/eval.mjs list`);
  return run;
};

async function main() {
  const { values, positionals } = (() => {
    try {
      return parseArgs({
        allowPositionals: true,
        options: {
          save: { type: 'boolean' }, label: { type: 'string' }, against: { type: 'string' }, case: { type: 'string', multiple: true, default: [] },
          'no-browser': { type: 'boolean' }, json: { type: 'boolean' }, keep: { type: 'string' }, before: { type: 'string' }, labelled: { type: 'boolean' },
          'dry-run': { type: 'boolean' }, history: { type: 'string' }, help: { type: 'boolean', short: 'h' },
        },
      });
    } catch (error) {
      throw new Usage(error.message);
    }
  })();
  if (values.help) return console.log(HELP), 0;
  const [command = 'run', ...args] = positionals;
  const file = values.history ?? path.join(root, 'evals/history.json');
  const runs = readHistory(file);

  if (command === 'run') {
    if (args.length) throw new Usage(`unexpected argument "${args[0]}"`);
    const saving = values.save || values.label !== undefined;
    if (saving && values.case.length) throw new Usage('a run with --case is incomplete and cannot be saved');
    if (saving && (values['no-browser'] || !chromium)) throw new Usage(`a saved run needs the page measurements.${chromium ? ' Leave out --no-browser.' : ` Install a browser first: ${HOW_TO_INSTALL}`}`);
    if (values.label !== undefined && (!values.label || values.label === 'last' || runs.some((run) => run.label === values.label || run.id === values.label))) throw new Usage(`the label "${values.label}" is taken or reserved`);
    const against = values.against ? need(runs, values.against) : undefined;
    const withBrowser = Boolean(chromium) && !values['no-browser'];
    const { run, broken } = await measure({ only: values.case, withBrowser, progress: (name) => process.stderr.isTTY && process.stderr.write(`\r\x1b[Kmeasuring ${name}`) });
    if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
    const base = against ?? runs.at(-1);
    const timed = against ? (sameMachine(against, run) ? against : undefined) : runs.findLast((earlier) => sameMachine(earlier, run));
    const rows = compare(run, base, timed);
    if (values.json) console.log(JSON.stringify({ run, broken, comparison: rows }, null, 2));
    else {
      console.log(base ? `Compared with ${describe(base)}` : 'No earlier run to compare with');
      if (base && !timed) console.log('Times are not compared: no such run on this kind of machine.');
      else if (timed && timed !== base) console.log(`Times compared with ${describe(timed)}, the last on this kind of machine`);
      if (!withBrowser) console.log(`Page measurements skipped${chromium ? '' : `: no browser. To add one: ${HOW_TO_INSTALL}`}`);
      printComparison(run, rows);
      for (const problem of broken) console.log(`BROKEN ${problem}`);
    }
    if (saving) {
      if (broken.length) console.error('\nNot saved: some reports are broken.');
      else {
        if (values.label) run.label = values.label;
        const { kept, dropped } = prune([...runs, run], { keep: KEEP });
        writeHistory(file, kept);
        console.error(`\nSaved as ${describe(run)}${dropped.length ? `; dropped ${dropped.length} old` : ''}`);
      }
    }
    const worse = rows.filter((row) => row.verdict === 'worse').length;
    if (!values.json) console.log(`\n${broken.length || worse ? `${worse} regressions, ${broken.length} problems` : 'No regressions'}`);
    return broken.length || worse ? 1 : 0;
  }

  if (command === 'list') {
    if (!runs.length) console.log('No saved runs. Add one with: node scripts/eval.mjs --save');
    else console.log(table([['id', 'label', 'version', 'commit', 'node', 'total build', 'total size'], ...runs.map((run) => {
      const total = (metric) => Math.round(Object.values(run.cases).reduce((sum, entry) => sum + (entry[metric] ?? 0), 0));
      return [run.id, run.label ?? '', run.version, run.commit, run.machine.node, show('build_ms', total('build_ms')), show('html_bytes', total('html_bytes'))];
    })]));
    return 0;
  }

  if (command === 'compare') {
    if (args.length < 1 || args.length > 2) throw new Usage('compare needs one or two runs');
    const [before, now] = [need(runs, args[0]), need(runs, args[1] ?? 'last')];
    console.log(`${describe(before)} -> ${describe(now)}`);
    const comparable = sameMachine(before, now);
    if (!comparable) console.log('Times are not compared: the runs are from different kinds of machine.');
    const rows = compare(now, before, comparable ? before : undefined);
    printComparison(now, rows);
    return rows.some((row) => row.verdict === 'worse') ? 1 : 0;
  }

  if (command === 'prune' || command === 'delete') {
    let result;
    if (command === 'prune') {
      if (args.length) throw new Usage(`unexpected argument "${args[0]}"; to delete one run use: delete ${args[0]}`);
      if (values.keep === undefined && values.before === undefined) throw new Usage('prune needs --keep or --before');
      if (values.keep !== undefined && !/^\d+$/.test(values.keep)) throw new Usage('--keep needs a whole number');
      if (values.before !== undefined && !(/^\d{4}-\d{2}-\d{2}/.test(values.before) && Date.parse(values.before))) throw new Usage('--before needs a date such as 2025-06-01');
      result = prune(runs, { keep: values.keep === undefined ? undefined : Number(values.keep), before: values.before && new Date(values.before).toISOString(), labelled: values.labelled });
    } else {
      if (!args.length) throw new Usage('delete needs a run');
      const dropped = args.map((wanted) => need(runs, wanted));
      result = { dropped: runs.filter((run) => dropped.includes(run)), kept: runs.filter((run) => !dropped.includes(run)) };
    }
    for (const run of result.dropped) console.log(`${values['dry-run'] ? 'would delete' : 'deleted'} ${describe(run)}`);
    if (!values['dry-run'] && result.dropped.length) writeHistory(file, result.kept);
    console.log(`${result.kept.length} runs ${values['dry-run'] ? 'would remain' : 'remain'}`);
    return 0;
  }
  throw new Usage(`unknown command "${command}"`);
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Usage ? `${error.message}\nSee: node scripts/eval.mjs --help` : error.message);
  process.exitCode = error instanceof Usage ? 2 : 1;
}
