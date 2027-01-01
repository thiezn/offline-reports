import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { bundleScript, bundleStyles } from '../skills/offline-report/src/bundle.mjs';
import { main } from '../skills/offline-report/src/cli.mjs';
import { BLOCK_SCHEMAS } from '../skills/offline-report/src/schema/blocks.mjs';
import { contrast, resolveTheme, THEME_NAMES, themeCss } from '../skills/offline-report/src/theme.mjs';
import { block, build, dataset, embedded, SKILL } from './helpers.mjs';

const ROWS = dataset('id=rows format=csv', 'id,name,n\na,Alpha,1\nb,Beta,2\nc,Alpha,3');
const scratch = (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'offline-report-'));
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
};

test('Markdown: the supported constructs', () => {
  const { html, messages } = build(`# One {#start icon=shield}

Text with **bold**, *em*, \`a < b\`, ~~gone~~ and [a link](https://example.com).

- a
  1. nested
- [x] done

> [!WARNING] Careful
> body

\`\`\`js
const a = 1 < 2;
\`\`\`

## Section

| A | B |
|---|--:|
| x | 1 |
`);
  assert.equal(messages, '');
  for (const part of ['<strong>bold</strong>', '<em>em</em>', '<code>a &lt; b</code>', '<del>gone</del>', 'id="start"', 'data-status="warning"', 'id="section"', 'href="https://example.com"']) assert.ok(html.includes(part), part);
});

test('images are embedded, framed, and weighed', (t) => {
  const dir = scratch(t);
  const at = { file: path.join(dir, 'report.md') };
  const bytes = Buffer.from('not really a picture');
  writeFileSync(path.join(dir, 'a.webp'), bytes);
  const uri = `data:image/webp;base64,${bytes.toString('base64')}`;
  const alone = build('![A "shot"](a.webp "Seen <b>here</b>")', at);
  assert.equal(alone.messages, '');
  assert.deepEqual(alone.warnings, []);
  assert.ok(alone.html.includes(`<figure class="image"><button type="button" class="image-zoom" title="Enlarge"><img src="${uri}" alt="A &quot;shot&quot;"></button><figcaption>Seen &lt;b&gt;here&lt;/b&gt;</figcaption></figure>`));
  assert.ok(build('Text ![icon](a.webp) text.', at).html.includes(`<p>Text <img src="${uri}" alt="icon"> text.</p>`), 'plain inside a sentence');
  assert.ok(build(`![x](${uri})`, at).html.includes(uri));
  assert.match(build('![](a.webp)', at).warnings[0].message, /no description/);

  writeFileSync(path.join(dir, 'big.png'), Buffer.alloc(300 * 1024));
  const big = build('![x](big.png)', at);
  assert.equal(big.warnings.length, 1);
  assert.match(big.warnings[0].message, /"big\.png" adds 401 KB/);
  assert.match(build('![x](big.png)\n\n![x](big.png)\n\n![x](big.png)', at).warnings.at(-1).message, /the images add 1201 KB/);

  for (const [src, problem] of [['gone.png', /file not found/], ['https://example.com/a.png', /must be a local/], ['a.bmp', /must be a local/], ['../outside.png', /not found|outside/]]) {
    assert.match(build(`![x](${src})`, at).messages, problem, src);
  }
});

test('hostile content stays inert everywhere', () => {
  const evil = '</script><script>alert(1)</script><img src=x onerror=alert(1)>';
  const { html, messages } = build(`---
title: "${evil}"
subtitle: "${evil}"
---

# ${evil}

${evil} [x](javascript:void) ${'`'}${evil}${'`'}

| ${evil} |
|---|
| ${evil} |

${block('graph', { id: 'g', title: evil, nodes: [{ id: 'a', label: evil, description: evil, payloads: [{ text: evil }, 'snip#p'] }] })}
${block('table', { id: 't', data: 'rows' })}
${dataset('id=rows', JSON.stringify([{ id: 1, v: evil }]))}
${dataset('id=snip format=snippets', `=== p html ${evil}\n${evil}`)}
`.replace('[x](javascript:void)', ''));
  assert.equal(messages, '');
  assert.equal(html.match(/<script/g).length, 2);
  assert.equal(html.match(/<\/script>/g).length, 2);
  assert.ok(!html.includes('<img'));
  assert.equal(embedded(html).datasets.rows[0].v ?? embedded(html).datasets.rows.value?.[0].v, evil);
});

test('script links are refused', () => {
  for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd']) {
    const { errors, html } = build(`# A\n\n[x](${href})`);
    assert.ok(errors.length === 1 || !html.includes(`href="${href}`), href);
  }
});

test('the page is self-contained and its policy matches its script', () => {
  const { html } = build(`# A\n\n${block('table', { id: 't', data: 'rows' })}${ROWS}`);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.ok(html.includes(`'sha256-${createHash('sha256').update(script).digest('base64')}'`));
  assert.match(html, /default-src 'none'/);
  assert.ok(!/(?:src|href)="(?!#|data:)/.test(html));
  assert.ok(!/@import|url\((?!["']?data:)/.test(html));
  assert.ok(!/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|eval)\s*\(/.test(script));
});

test('the bundle parses and declares every name once', () => {
  new vm.Script(bundleScript());
  assert.equal((bundleStyles().match(/{/g) ?? []).length, (bundleStyles().match(/}/g) ?? []).length);
});

test('the skill imports nothing but itself and Node built-ins', () => {
  const root = fileURLToPath(SKILL);
  for (const file of readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.mjs'))) {
    for (const [, name] of readFileSync(path.join(root, file), 'utf8').matchAll(/^import[\s\S]*?from '([^']+)'/gm)) {
      assert.ok(name.startsWith('.') || (name.startsWith('node:') && builtinModules.includes(name.slice(5))), `${file}: ${name}`);
    }
  }
});

test('builds are reproducible', () => {
  const source = readFileSync(new URL('template/report.md', SKILL), 'utf8');
  assert.equal(build(source).html, build(source).html);
});

test('examples and the starter build without warnings, and the committed HTML is current', () => {
  const examples = new URL('../examples/', import.meta.url);
  const names = readdirSync(examples);
  assert.ok(names.length >= 5);
  for (const name of names) {
    const file = fileURLToPath(new URL(`${name}/report.md`, examples));
    const { html, errors, warnings } = build(readFileSync(file, 'utf8'), { file });
    assert.deepEqual([...errors, ...warnings], [], name);
    assert.ok(html === readFileSync(new URL(`${name}/report.html`, examples), 'utf8'), `${name}/report.html is out of date; run npm run build:examples`);
  }
  assert.deepEqual(build(readFileSync(new URL('template/report.md', SKILL), 'utf8')).warnings, []);
});

test('the examples in the documentation build', () => {
  const blocks = build(readFileSync(new URL('references/blocks.md', SKILL), 'utf8'));
  assert.deepEqual([blocks.messages, blocks.warnings], ['', []]);
  const types = new Set(Object.values(embedded(blocks.html).blocks).map((model) => model.kind));
  for (const type of Object.keys(BLOCK_SCHEMAS)) assert.ok(types.has(type), `references/blocks.md has no ${type}`);
  const minimal = readFileSync(new URL('SKILL.md', SKILL), 'utf8').match(/````markdown\n([\s\S]*?)````/)[1];
  const report = build(minimal);
  assert.deepEqual([report.messages, report.warnings], ['', []]);
});

test('errors point at the exact source line', () => {
  const body = '---\ntitle: T\n---\n\n# A\n\n```block:graph\n{\n  "id": "g",\n  "nodes": [\n    { "id": "a", "label": "A" }\n  ],\n  "edges": [\n    { "from": "a", "to": "missing" }\n  ]\n}\n```\n';
  const { html, errors } = build(body);
  assert.equal(html, null);
  assert.equal(errors.length, 1);
  assert.equal(body.split('\n')[errors[0].line - 1].trim(), '{ "from": "a", "to": "missing" }');
});

test('mistakes an author makes are all caught', () => {
  const nodes = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
  const cases = {
    'unknown dataset': [block('table', { id: 't', data: 'rowz' }), /rows/],
    'unknown column': [block('table', { id: 't', data: 'rows', columns: [{ field: 'nmae' }] }), /name/],
    'unknown series field': [block('chart', { id: 'c', type: 'bar', data: 'rows', x: 'id', series: [{ field: 'm' }] }), /"m"/],
    'text in a series': [block('chart', { id: 'c', type: 'bar', data: 'rows', x: 'id', series: [{ field: 'name' }] }), /name/],
    'unknown focus': [block('graph', { id: 'g', nodes, steps: [{ title: 'x', focus: ['c'] }] }), /"c"/],
    'unknown row key': [block('table', { id: 't', data: 'rows', steps: [{ title: 'x', focus: ['zz'] }] }), /zz/],
    'bad snippet': [block('payload', { id: 'p', items: ['rows#zz'] }), /zz/],
    'duplicate node': [block('graph', { id: 'g', nodes: [nodes[0], nodes[0]] }), /"a"/],
    'duplicate block id': [block('graph', { id: 'g', nodes }) + block('graph', { id: 'g', nodes }), /"g"/],
    'group cycle': [block('graph', { id: 'g', groups: [{ id: 'x', label: 'x', parent: 'y' }, { id: 'y', label: 'y', parent: 'x' }], nodes: [{ id: 'a', label: 'A', group: 'x' }] }), /x|y/],
    'manual without at': [block('graph', { id: 'g', layout: { type: 'manual' }, nodes }), /at/],
    'unknown actor': [block('sequence', { id: 's', actors: [{ id: 'a', label: 'A' }], items: [{ type: 'message', id: 'm', from: 'a', to: 'q', label: 'x' }] }), /"q"/],
    'playthrough without its block': [block('playthrough', { id: 'p', stage: ['nope'], steps: [{ title: 'x', focus: { nope: [] } }] }), /nope/],
    'unknown block type': [block('sequnce', { id: 's' }), /sequence/],
    'broken link': ['[x](#nowhere)', /nowhere/],
    'bad expression': ['{{rows | sum:zzz}}', /zzz/],
    'unclosed container': [':::tabs\n== A\ntext', /clos/],
  };
  for (const [name, [body, expected]] of Object.entries(cases)) {
    const { html, messages } = build(`# A\n\n${body}\n\n${ROWS}`);
    assert.equal(html, null, name);
    assert.match(messages, expected, name);
  }
});

test('one mistake gives one error, not a cascade', () => {
  const { errors } = build(`# A\n\n${block('table', { id: 't', data: 'rows', bogus: 1 })}\n\n[x](#t)\n\n${block('playthrough', { id: 'p', stage: ['t'], steps: [{ title: 'x', focus: { t: ['a'] } }] })}${ROWS}`);
  assert.equal(errors.length, 1, errors.map((e) => e.message).join('\n'));
});

test('expressions compute from datasets', () => {
  const { html, messages } = build(`# A\n\nS {{rows | sum:n}} W {{rows | where:name=Alpha | count}} K {{rows#b/name}} F {{rows | avg:n | number:1}}.\n\n${ROWS}`);
  assert.equal(messages, '');
  assert.match(html.replace(/<[^>]+>/g, ''), /S 6 W 2 K Beta F 2\.0\./);
});

test('only referenced datasets are embedded', () => {
  const { html } = build(`# A\n\n${block('table', { id: 't', data: 'rows' })}${ROWS}${dataset('id=private', '{"secret": "do-not-ship"}')}`);
  assert.ok(!html.includes('do-not-ship'));
});

test('state changes in a playthrough reach the graph it stages', () => {
  const { html, messages } = build(`# A\n\n${block('graph', { id: 'g', nodes: [{ id: 'a', label: 'A' }] })}${block('playthrough', { id: 'p', stage: ['g'], steps: [{ title: 'x', focus: { g: ['a'] }, set: { g: { a: { label: 'Renamed' } } } }] })}`);
  assert.equal(messages, '');
  assert.deepEqual(embedded(html).blocks.p.steps[0].set.g.a.lines, ['Renamed']);
});

test('files outside the report root cannot be read, also through links', (t) => {
  const dir = scratch(t);
  mkdirSync(path.join(dir, 'report'));
  writeFileSync(path.join(dir, 'outside.json'), '[{"id": 1}]');
  symlinkSync(path.join(dir, 'outside.json'), path.join(dir, 'report', 'link.json'));
  const file = path.join(dir, 'report', 'report.md');
  for (const src of ['../outside.json', 'link.json', '/etc/hostname']) {
    const body = `# A\n\n${block('table', { id: 't', data: 'd' })}${dataset(`id=d src=${src}`, '')}`;
    assert.match(build(body, { file }).messages, /outside the report root|not found/, src);
  }
  const body = `# A\n\n${block('table', { id: 't', data: 'd' })}${dataset('id=d src=../outside.json', '')}`;
  assert.equal(build(body, { file, rootDir: dir }).messages, '');
});

test('every theme is legible in both modes', () => {
  for (const name of THEME_NAMES) {
    const css = themeCss(resolveTheme(name));
    const sets = [...css.matchAll(/{([^{}]*--surface:[^{}]*)}/g)].map(([, body]) => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[\da-f]{6})/gi)].map(([, key, value]) => [key, value])));
    assert.ok(sets.length >= 2, name);
    for (const set of sets) {
      for (const key of ['ink', 'ink-2', 'accent']) {
        if (set[key] && set.surface) assert.ok(contrast(set[key], set.surface) >= 4.5, `${name}: ${key} ${set[key]} on ${set.surface}`);
      }
    }
  }
});

test('a theme file cannot smuggle in CSS', () => {
  assert.throws(() => resolveTheme({ accent: 'red;} body{background:url(//evil)' }));
});

test('command line: exit codes, output and schema', (t) => {
  const dir = scratch(t);
  const run = (...argv) => {
    let out = '';
    let err = '';
    const code = main(argv, { stdout: { write: (x) => (out += x) }, stderr: { write: (x) => (err += x) } });
    return { code, out, err };
  };
  assert.equal(run().code, 2);
  assert.equal(run('biuld', 'x').code, 2);
  assert.match(run('biuld', 'x').err, /build/);
  assert.equal(run('build', path.join(dir, 'none.md')).code, 2);
  assert.equal(run('init', dir).code, 0);
  assert.equal(run('init', dir).code, 2);
  const file = path.join(dir, 'report.md');
  assert.equal(run('validate', file).code, 0);
  assert.equal(run('build', file).code, 0);
  assert.match(readFileSync(path.join(dir, 'report.html'), 'utf8'), /^<!doctype html>/);
  writeFileSync(file, '---\ntitle: T\n---\n\n# A\n\n[x](#gone)\n');
  const { code, out } = run('validate', file, '--json');
  assert.equal(code, 1);
  const report = JSON.parse(out);
  assert.equal(report.ok, false);
  assert.equal(report.diagnostics[0].line, 7);
  for (const type of Object.keys(BLOCK_SCHEMAS)) assert.equal(JSON.parse(run('schema', type, '--json').out).title, `block:${type}`);
  assert.equal(run('schema', 'nope').code, 2);
});
