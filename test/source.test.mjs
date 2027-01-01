import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDataset } from '../skills/offline-report/src/datasets.mjs';
import { suggest } from '../skills/offline-report/src/diagnostics.mjs';
import { lineAt, parseJsonWithPositions } from '../skills/offline-report/src/json-source.mjs';
import { BLOCK_SCHEMAS } from '../skills/offline-report/src/schema/blocks.mjs';
import { validate } from '../skills/offline-report/src/schema/validator.mjs';
import { formatValue } from '../skills/offline-report/src/shared/format.mjs';
import { escapeHtml, highlightLines, LANGUAGES, parseLineRanges } from '../skills/offline-report/src/shared/highlight.mjs';
import { parseRef, walkPath } from '../skills/offline-report/src/shared/pointer.mjs';

test('the JSON parser agrees with JSON.parse on valid input', () => {
  const samples = ['{}', '[]', '0', '-1.5e+3', '"\\u00e9\\n\\"\\\\"', 'true', ' { "a" : [ 1 , { "b" : null } ] } ', '{"":""}', '"\\ud83d\\ude00"', '{"__proto__": 1}'];
  for (const text of samples) {
    const { value } = parseJsonWithPositions(text);
    assert.deepEqual(value, JSON.parse(text), text);
  }
  assert.equal(Object.getPrototypeOf(parseJsonWithPositions('{"__proto__": {"x": 1}}').value), Object.prototype);
});

test('the JSON parser rejects everything JSON.parse rejects', () => {
  const samples = ['', '{', '[1,]', '{"a":1,}', "{'a':1}", '{a:1}', '01', '1.', '.5', '+1', 'NaN', '"\n"', '"\\x"', '[1 2]', '{} {}', 'tru', '"\\u12"', '// c\n1'];
  for (const text of samples) {
    assert.throws(() => JSON.parse(text), text);
    assert.throws(() => parseJsonWithPositions(text), text);
  }
});

test('JSON syntax errors carry the right line', () => {
  const text = '{\n  "a": 1,\n  "b": oops\n}';
  assert.throws(() => parseJsonWithPositions(text), (error) => lineAt(text, error.offset) === 2 || error.line === 2);
});

test('duplicate keys are reported, not silently merged', () => {
  assert.throws(() => parseJsonWithPositions('{"a": 1, "a": 2}'), /a/);
});

test('schemas use only keywords the validator implements', () => {
  const known = new Set(['$schema', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'pattern', 'patternHint',
    'minLength', 'minItems', 'maxItems', 'uniqueItems', 'minimum', 'maximum', 'default', 'oneOf', 'discriminator', '$ref', '$defs']);
  const visit = (schema, where) => {
    for (const key of Object.keys(schema)) assert.ok(known.has(key), `${where}: ${key}`);
    for (const map of ['properties', '$defs']) for (const [name, child] of Object.entries(schema[map] ?? {})) visit(child, `${where}/${name}`);
    for (const child of [schema.items, typeof schema.additionalProperties === 'object' && schema.additionalProperties, ...(schema.oneOf ?? [])]) if (child) visit(child, where);
    if (schema.$ref) assert.ok(schema.$ref.startsWith('#/$defs/'));
  };
  for (const [name, schema] of Object.entries(BLOCK_SCHEMAS)) visit(schema, name);
});

test('the validator names the property and suggests a fix', () => {
  const [problem] = validate(BLOCK_SCHEMAS.graph, { id: 'g', nodes: [{ id: 'a', lable: 'A', label: 'A' }] });
  assert.match(problem.message, /lable.*label/s);
  assert.match(problem.path, /nodes\/0/);
});

test('the validator fills defaults', () => {
  const spec = { id: 'g', nodes: [{ id: 'a', label: 'A' }] };
  assert.deepEqual(validate(BLOCK_SCHEMAS.graph, spec), []);
  assert.equal(spec.layout.type, 'layered');
  assert.deepEqual(spec.edges, []);
});

test('CSV: quotes, embedded newlines, numbers and leading zeros', () => {
  const rows = parseDataset('id,name,zip,n,empty\n1,"Doe, ""J""\nsecond",0123,1.5,\n', 'csv');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Doe, "J"\nsecond');
  assert.equal(rows[0].zip, '0123');
  assert.equal(rows[0].n, 1.5);
  assert.equal(rows[0].empty, null);
});

test('CSV: numbers that would lose digits stay text', () => {
  const [row] = parseDataset('id,account\na,12345678901234567890\n', 'csv');
  assert.equal(row.account, '12345678901234567890');
});

test('CSV: a row of the wrong width is an error', () => {
  assert.throws(() => parseDataset('a,b\n1,2,3\n', 'csv'));
});

test('JSON Lines reports the broken line', () => {
  assert.equal(parseDataset('{"a":1}\n{"a":2}\n', 'jsonl').length, 2);
  assert.throws(() => parseDataset('{"a":1}\n{oops}\n', 'jsonl'), (error) => error.line === 1);
});

test('references: dataset, pointer, key, key plus path, escapes', () => {
  assert.deepEqual(parseRef('ds'), { dataset: 'ds', key: null, tokens: [] });
  assert.deepEqual(parseRef('ds#/a~1b/0'), { dataset: 'ds', key: null, tokens: ['a/b', '0'] });
  assert.deepEqual(parseRef('ds#row/x'), { dataset: 'ds', key: 'row', tokens: ['x'] });
  assert.equal(walkPath({ a: [1, { b: 2 }] }, ['a', '1', 'b']), 2);
  assert.equal(walkPath({}, ['constructor']), undefined);
  assert.equal(walkPath([1], ['length']), undefined);
});

test('formats', () => {
  const cases = [
    [1234567.891, 'number', '1,234,567.891'], [-0.001, 'number:2', '0.00'], [1536, 'bytes', '1.5 KB'], [1200000, 'compact', '1.2M'],
    [0.349, 'ratio', '34.9%'], [12.5, 'percent', '12.5%'], [90000, 'ms', '1m 30s'], [1234.5, 'usd:2', '$1,234.50'], [999, 'ms', '999 ms'],
  ];
  for (const [value, format, expected] of cases) assert.equal(formatValue(value, format).replace(/\u00a0/g, ' '), expected, format);
});

test('the highlighter escapes and keeps every character in every language', () => {
  const nasty = '<script>alert("x")</script> & \'q\' /* open\n# `t` ${a} -- <!-- "unterminated\n\n\tx = {"a": 1e5}';
  for (const language of LANGUAGES) {
    const lines = highlightLines(nasty, language);
    assert.equal(lines.length, nasty.split('\n').length, language);
    const html = lines.join('\n');
    assert.ok(!/<(?!\/?span)/.test(html), language);
    const back = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    assert.equal(back, nasty, language);
  }
});

test('the highlighter copes with long pathological input', () => {
  const started = Date.now();
  for (const language of LANGUAGES) {
    highlightLines('"'.repeat(20000), language);
    highlightLines('\\'.repeat(20000), language);
    highlightLines('a '.repeat(20000), language);
    highlightLines('<'.repeat(20000), language);
  }
  assert.ok(Date.now() - started < 8000, `${Date.now() - started} ms`);
});

test('small helpers', () => {
  assert.equal(escapeHtml(`<a b="c" d='e'>&`), '&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;');
  assert.deepEqual([...parseLineRanges('3-5,9')], [3, 4, 5, 9]);
  assert.match(suggest('sequnce', ['graph', 'sequence']), /sequence/);
});
