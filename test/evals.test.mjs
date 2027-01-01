import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCases } from '../evals/cases.mjs';
import { compare, findRun, prune, readHistory, sameMachine, writeHistory } from '../evals/history.mjs';
import { countCrossings } from '../evals/measure.mjs';
import { build } from './helpers.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/eval.mjs', import.meta.url));
const machine = { cpu: 'x', cores: 4, platform: 'linux-x64', node: '22' };
const run = (day, entry = {}, more = {}) => ({ id: `run${day}`, time: `2026-01-0${day}T00:00:00.000Z`, version: '1', commit: 'c', machine, cases: { a: { input: 'i', html_bytes: 100000, build_ms: 100, crossings: 2, ...entry } }, skill: {}, ...more });

function temporary(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'offline-report-evals-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return path.join(dir, 'history.json');
}

test('the history survives a round trip, one run per line', (t) => {
  const file = temporary(t);
  assert.deepEqual(readHistory(file), []);
  for (const runs of [[], [run(1)], [run(1), run(2)]]) {
    writeHistory(file, runs);
    assert.deepEqual(readHistory(file), runs);
  }
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 4);
  writeFileSync(file, '{"version":1,"runs":[');
  assert.throws(() => readHistory(file), /not valid JSON/);
});

test('pruning by count and date, sparing labelled runs', () => {
  const runs = [run(1, {}, { label: 'base' }), run(2), run(3), run(4)];
  const ids = (options) => prune(runs, options).kept.map((entry) => entry.id);
  assert.deepEqual(ids({ keep: 2 }), ['run1', 'run3', 'run4']);
  assert.deepEqual(ids({ keep: 0 }), ['run1']);
  assert.deepEqual(ids({ keep: 2, labelled: true }), ['run3', 'run4']);
  assert.deepEqual(ids({ before: '2026-01-03T00:00:00.000Z' }), ['run1', 'run3', 'run4']);
  assert.deepEqual(ids({ keep: 2, before: '2026-01-04T00:00:00.000Z' }), ['run1', 'run4']);
  assert.equal(prune(runs, { keep: 1 }).dropped.length, 2);
  assert.equal(findRun(runs, 'base').id, 'run1');
  assert.equal(findRun(runs, 'last').id, 'run4');
  assert.equal(findRun(runs, 'nope'), undefined);
});

test('comparison flags real changes only', () => {
  const verdict = (entry, metric, timed = true) => compare(run(2, entry), run(1), timed ? run(1) : undefined).find((row) => row.metric === metric).verdict;
  assert.equal(verdict({ html_bytes: 101000 }, 'html_bytes'), 'same');
  assert.equal(verdict({ html_bytes: 110000 }, 'html_bytes'), 'worse');
  assert.equal(verdict({ html_bytes: 80000 }, 'html_bytes'), 'better');
  assert.equal(verdict({ html_bytes: 200000, input: 'other' }, 'html_bytes'), null);
  assert.equal(verdict({ crossings: 3 }, 'crossings'), 'worse');
  assert.equal(verdict({ build_ms: 120 }, 'build_ms'), 'same');
  assert.equal(verdict({ build_ms: 200 }, 'build_ms'), 'worse');
  assert.ok(!sameMachine(run(1), run(1, {}, { machine: { ...machine, node: '20' } })));
});

test('times are not compared without a run from the same machine', () => {
  const rows = compare(run(2, { build_ms: 900 }), run(1), undefined);
  assert.equal(rows.find((row) => row.metric === 'build_ms').verdict, null);
  assert.equal(rows.find((row) => row.metric === 'html_bytes').verdict, 'same');
});

test('crossings are counted once, and shared ends do not count', () => {
  const edge = (...points) => ({ points });
  assert.equal(countCrossings([edge([0, 5], [10, 5]), edge([5, 0], [5, 10])]), 1);
  assert.equal(countCrossings([edge([0, 0], [10, 0]), edge([10, 0], [10, 10])]), 0);
});

test('every case builds cleanly, and generated cases are stable', () => {
  const cases = loadCases();
  assert.ok(cases.length >= 10);
  assert.deepEqual(loadCases().map((item) => item.input), cases.map((item) => item.input));
  for (const item of cases.filter(({ file }) => !file)) {
    const { messages, warnings } = build(item.source);
    assert.deepEqual([item.name, messages, warnings], [item.name, '', []]);
  }
});

test('the command: list, compare, prune, delete and mistakes', (t) => {
  const file = temporary(t);
  const evaluate = (...args) => spawnSync(process.execPath, [SCRIPT, ...args, '--history', file], { encoding: 'utf8' });
  writeHistory(file, [run(1), run(2, {}, { label: 'base' }), run(3, { html_bytes: 150000 })]);
  assert.match(evaluate('list').stdout, /run1[\s\S]*base[\s\S]*run3/);
  const compared = evaluate('compare', 'run1');
  assert.equal(compared.status, 1);
  assert.match(compared.stdout, /worse +a, file: 97\.7 KB -> 146\.5 KB/);
  assert.equal(evaluate('compare', 'run1', 'base').status, 0);
  evaluate('prune', '--keep', '1', '--dry-run');
  assert.equal(readHistory(file).length, 3);
  evaluate('prune', '--keep', '1');
  assert.deepEqual(readHistory(file).map((entry) => entry.id), ['run2', 'run3']);
  evaluate('delete', 'base');
  assert.deepEqual(readHistory(file).map((entry) => entry.id), ['run3']);
  for (const args of [['prune'], ['prune', '--keep', 'x'], ['delete', 'zz'], ['wat'], ['--case', 'zz'], ['--save', '--case', 'minimal'], ['--nope']]) assert.equal(evaluate(...args).status, 2, args.join(' '));
  assert.equal(evaluate('--case', 'minimal', '--no-browser').status, 0);
  assert.equal(readHistory(file).length, 1, 'an unsaved run changes nothing');
});
