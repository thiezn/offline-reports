#!/usr/bin/env node
// Runs everything that should pass before a change is pushed: unit tests, browser tests, examples and evals.
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, HOW_TO_INSTALL } from './chromium.mjs';

const HELP = `Runs the full test and eval suite.

Usage: node scripts/check.mjs [options] [-- <eval options>]

Options:
  --quick             Skip the evals
  --require-browser   Fail, instead of skipping, when there is no browser
  --verbose           Show the output of steps that pass
  -h, --help          Show this help

Eval options go after "--", for example: node scripts/check.mjs -- --save
Exit codes: 0 everything passed, 1 something failed, 2 wrong usage.`;

const split = process.argv.indexOf('--');
const evalArgs = split < 0 ? [] : process.argv.slice(split + 1);
let values;
try {
  ({ values } = parseArgs({
    args: process.argv.slice(2, split < 0 ? undefined : split),
    options: { quick: { type: 'boolean' }, 'require-browser': { type: 'boolean' }, verbose: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  }));
} catch (error) {
  console.error(`${error.message}\n\n${HELP}`);
  process.exit(2);
}
if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const LIMIT = 10 * 60 * 1000;
let failed = false;

function step(name, args, { always = false } = {}) {
  const started = performance.now();
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(process.execPath, args, { cwd: root, timeout: LIMIT });
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => (output += text));
    const finish = (ok, reason) => {
      if (!ok) failed = true;
      const count = output.match(/^ℹ pass (\d+)/m)?.[1];
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}${count ? `, ${count} passed` : ''} (${((performance.now() - started) / 1000).toFixed(1)} s)${reason ? `: ${reason}` : ''}`);
      if (!ok || always || values.verbose) {
        // For failing tests, only the list of failures that ends the output.
        const failures = values.verbose ? -1 : output.indexOf('failing tests:');
        console.log(output.slice(Math.max(failures, 0)).trimEnd().replace(/^/gm, '  '));
      }
      resolve();
    };
    child.on('error', (error) => finish(false, error.message));
    child.on('close', (code, signal) => finish(code === 0, signal ? `stopped after ${LIMIT / 60000} minutes` : ''));
  });
}

const unit = readdirSync(new URL('../test/', import.meta.url)).filter((name) => name.endsWith('.test.mjs') && name !== 'browser.test.mjs').map((name) => `test/${name}`);
const steps = [step('unit tests', ['--test', '--test-reporter=spec', ...unit]), step('examples are current', ['scripts/build-examples.mjs', '--check'])];
if (chromium) steps.push(step('browser tests', ['--test', '--test-reporter=spec', 'test/browser.test.mjs']));
else {
  failed ||= Boolean(values['require-browser']);
  console.log(`${values['require-browser'] ? 'FAILED' : 'SKIPPED'} browser tests: no browser. To add one: ${HOW_TO_INSTALL}`);
}
await Promise.all(steps);

// Alone, because tests running at the same time would distort the times.
if (values.quick) console.log('SKIPPED evals: --quick');
else if (failed) console.log('SKIPPED evals: fix the failures above first');
else await step('evals', ['scripts/eval.mjs', ...evalArgs], { always: true });

console.log(failed ? '\nFailed' : `\nPassed${chromium ? '' : ', without a browser'}`);
process.exitCode = failed ? 1 : 0;
