// Keeps the skill and the README true: links, commands and sizes.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, overview } from '../skills/offline-report/src/cli.mjs';
import { outline } from '../skills/offline-report/src/outline.mjs';
import { BLOCK_SCHEMAS } from '../skills/offline-report/src/schema/blocks.mjs';
import { VERSION } from '../skills/offline-report/src/version.mjs';
import { build, SKILL } from './helpers.mjs';

const ROOT = new URL('../', import.meta.url);
const read = (url) => readFileSync(url, 'utf8');
const skill = read(new URL('SKILL.md', SKILL));
const readme = read(new URL('README.md', ROOT));
const run = (...argv) => {
  let out = '';
  const code = main(argv, { stdout: { write: (text) => (out += text) }, stderr: { write: (text) => (out += text) } });
  return { code, out };
};

test('SKILL.md meets the skill format and stays short', () => {
  const [, header] = skill.match(/^---\n([\s\S]*?)\n---\n/);
  const fields = Object.fromEntries(header.split('\n').map((line) => line.match(/^([a-z-]+): (.*)$/).slice(1)));
  assert.equal(fields.name, 'offline-report');
  assert.ok(fields.description.length <= 1024, `${fields.description.length} characters`);
  assert.doesNotMatch(fields.description, /[<>]|: /);
  assert.ok(skill.length < 6000, `${skill.length} characters; move detail to references/`);
  for (const name of readdirSync(new URL('references/', SKILL))) {
    if (name !== 'blocks.md') assert.ok(skill.includes(`(references/${name})`), `SKILL.md does not point to ${name}`);
  }
  for (const type of Object.keys(BLOCK_SCHEMAS)) assert.ok(skill.includes(`| \`${type}\` |`), type);
});

test('links in the README and the skill lead somewhere', () => {
  for (const [text, base] of [[readme, ROOT], [skill, SKILL]]) {
    for (const [, target] of text.replace(/`[^`\n]+`(?!\])/g, '').matchAll(/\]\((?!https?:|#)([^)#]+)/g)) assert.ok(existsSync(new URL(target, base)), target);
  }
});

test('commands and options in the documentation exist', () => {
  const texts = [readme, skill, ...['authoring.md', 'recipes.md', 'blocks.md'].map((name) => read(new URL(`references/${name}`, SKILL)))];
  const known = new Set([...overview().matchAll(/^ {2}([a-z][a-z-]+)/gm)].map((match) => match[1]));
  let seen = 0;
  for (const text of texts) {
    for (const [line, command, rest] of text.matchAll(/(?:^|`)offline-report ([a-z][a-z-]+)([^\n`#]*)/gm)) {
      assert.ok(known.has(command), line);
      for (const [flag] of rest.matchAll(/--[a-z-]+/g)) assert.ok(run(command, '--help').out.includes(flag), line);
      seen++;
    }
  }
  assert.ok(seen > 10);
  for (const script of ['check', 'eval']) {
    const help = spawnSync(process.execPath, [fileURLToPath(new URL(`scripts/${script}.mjs`, ROOT)), '--help'], { encoding: 'utf8' }).stdout;
    for (const [line, rest] of readme.matchAll(new RegExp(`scripts/${script}\\.mjs([^\\n#]*)`, 'g'))) {
      for (const [flag] of rest.matchAll(/--[a-z-]+/g)) assert.ok(help.includes(flag), line);
    }
  }
});

test('schema and example cover every block', () => {
  for (const [type, schema] of Object.entries(BLOCK_SCHEMAS)) {
    const text = outline(schema);
    const names = [];
    const used = Object.entries(schema.$defs ?? {}).filter(([name]) => text.includes(`\n<${name}>`));
    JSON.stringify({ ...schema, $defs: Object.fromEntries(used) }, (key, value) => {
      if (key === 'properties') names.push(...Object.keys(value));
      return value;
    });
    for (const name of names) assert.match(text, new RegExp(`^\\s*${name}\\*?: `, 'm'), `${type}.${name}`);
    assert.doesNotMatch(text, /undefined|\[object/);
    assert.equal(run('schema', type).out.trim(), text);
    assert.deepEqual(JSON.parse(run('schema', type, '--json').out), schema);
    assert.match(run('example', type).out, new RegExp(`^\`\`\`block:${type}\\n[\\s\\S]*\n\`\`\`\n$`));
  }
  assert.equal(run('schema', 'block:graph').code, 0);
  assert.equal(run('example', 'grahp').code, 2);
});

test('versions agree', () => {
  assert.equal(JSON.parse(read(new URL('package.json', ROOT))).version, VERSION);
  assert.ok(build('# A\n').html.length > 0);
});
