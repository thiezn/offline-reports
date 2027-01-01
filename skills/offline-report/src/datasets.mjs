import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { suggest } from './diagnostics.mjs';
import { JsonSyntaxError, lineAt, parseJsonWithPositions } from './json-source.mjs';
import { formatValue, FORMAT_PATTERN } from './shared/format.mjs';
import { languageName } from './shared/highlight.mjs';
import { parseRef, walkPath } from './shared/pointer.mjs';

const ATTRIBUTES = { id: true, format: true, src: true, key: true, lang: true };
export const DATASET_FORMATS = ['json', 'jsonl', 'csv', 'tsv', 'snippets', 'text'];
const FORMAT_BY_EXTENSION = {
  '.json': 'json', '.jsonl': 'jsonl', '.ndjson': 'jsonl', '.csv': 'csv', '.tsv': 'tsv', '.snippets': 'snippets',
};

/** Reads a file the report refers to, refusing anything outside the allowed root. */
export function readReportFile(relative, { baseDir, rootDir }, encoding = 'utf8') {
  const target = path.resolve(baseDir, relative);
  if (!existsSync(target)) throw new Error(`file not found: ${relative}`);
  const fromRoot = path.relative(realpathSync(rootDir), realpathSync(target));
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) {
    throw new Error(`"${relative}" is outside the report root; pass --root to allow a wider directory`);
  }
  return readFileSync(target, encoding);
}

/** Parses `id=x format=csv src="a b.csv"` from a fence info string. */
export function parseAttributes(text) {
  const attributes = {};
  const leftovers = text.replace(/([A-Za-z][\w-]*)=(?:"([^"]*)"|(\S+))/g, (_, key, quoted, bare) => {
    attributes[key] = quoted ?? bare;
    return '';
  });
  return { attributes, leftovers: leftovers.trim() };
}

export class Datasets {
  constructor(files, diagnostics) {
    this.files = files;
    this.diagnostics = diagnostics;
    this.byId = new Map();
    this.used = new Set();
  }

  /** Registers a ```dataset fence. */
  add(node) {
    const { diagnostics } = this;
    const where = { line: node.line };
    const { attributes, leftovers } = parseAttributes(node.info.slice('dataset'.length));
    const { id, src, key = 'id', lang } = attributes;
    if (leftovers) diagnostics.error(`cannot read "${leftovers}" in the dataset header; use key=value pairs`, where);
    for (const name of Object.keys(attributes)) {
      if (!ATTRIBUTES[name]) diagnostics.error(`unknown dataset attribute "${name}".${suggest(name, Object.keys(ATTRIBUTES))}`, where);
    }
    if (!id || !/^[A-Za-z][\w-]*$/.test(id)) {
      diagnostics.error('a dataset needs an id, for example ```dataset id=events (letters, digits, "-" and "_")', where);
      return;
    }
    where.block = id;
    if (this.byId.has(id)) diagnostics.error(`dataset id "${id}" is used twice`, where);

    let text = node.text;
    const format = attributes.format ?? (src && FORMAT_BY_EXTENSION[path.extname(src).toLowerCase()]) ?? (src ? 'text' : 'json');
    if (!DATASET_FORMATS.includes(format)) {
      diagnostics.error(`unknown dataset format "${format}".${suggest(format, DATASET_FORMATS)}`, where);
      return;
    }
    if (src) {
      if (text.trim()) diagnostics.error('a dataset has either "src" or inline content, not both', where);
      try {
        text = readReportFile(src, this.files);
      } catch (error) {
        diagnostics.error(error.message, where);
        return;
      }
    }

    const dataset = { id, key, format, source: src && { src, text }, line: node.line, lang: lang ? languageName(lang) : undefined };
    if (lang && !dataset.lang) diagnostics.error(`unknown language "${lang}"`, where);
    try {
      dataset.value = parseDataset(text.replace(/\r\n/g, '\n'), format);
    } catch (error) {
      const inSource = src ? `${src}, line ${(error.line ?? 0) + 1}: ` : '';
      diagnostics.error(`${inSource}${error.message}`, { ...where, line: src ? node.line : node.line + 1 + (error.line ?? 0) });
      dataset.value = null;
      dataset.broken = true;
    }
    this.byId.set(id, dataset);
  }

  /**
   * Resolves a reference to concrete path tokens plus its value.
   * Throws with an actionable message when anything along the way is missing.
   */
  resolve(ref) {
    const { dataset: id, key, tokens } = parseRef(ref);
    const dataset = this.byId.get(id);
    if (!dataset) throw new Error(`unknown dataset "${id}" in "${ref}".${suggest(id, this.byId.keys())}`);
    this.used.add(id);
    if (dataset.broken) return { dataset, path: [], value: undefined, broken: true };

    const steps = [];
    if (key !== null) {
      if (Array.isArray(dataset.value)) {
        const index = dataset.value.findIndex((row) => row && typeof row === 'object' && String(row[dataset.key]) === key);
        if (index < 0) {
          const keys = dataset.value.map((row) => row?.[dataset.key]).filter((value) => value !== undefined).map(String);
          throw new Error(`no row with ${dataset.key} = "${key}" in dataset "${id}".${suggest(key, keys)}`);
        }
        steps.push(String(index));
      } else if (dataset.value && typeof dataset.value === 'object' && Object.hasOwn(dataset.value, key)) steps.push(key);
      else throw new Error(`no entry "${key}" in dataset "${id}".${suggest(key, Object.keys(dataset.value ?? {}))}`);
    }
    for (const token of tokens) {
      const parent = walkPath(dataset.value, steps);
      steps.push(token);
      if (walkPath(dataset.value, steps) === undefined) {
        const options = parent && typeof parent === 'object' && !Array.isArray(parent) ? Object.keys(parent) : [];
        const range = Array.isArray(parent) ? ` (the array has ${parent.length} items)` : '';
        throw new Error(`"${ref}" does not exist: nothing at "${token}"${range}.${suggest(token, options)}`);
      }
    }
    return { dataset, path: steps, value: walkPath(dataset.value, steps) };
  }

  /** Resolves a reference that has to be an array of objects. */
  rows(ref) {
    const resolved = this.resolve(ref);
    if (resolved.broken) return { ...resolved, value: [] };
    if (!Array.isArray(resolved.value) || resolved.value.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new Error(`"${ref}" must be an array of objects`);
    }
    return resolved;
  }

  /**
   * Evaluates `ref`, `ref | format` or `ref | aggregate:field | format`.
   * @returns {string|number|boolean}
   */
  evaluate(expression, { formatted = true } = {}) {
    const [ref, ...pipes] = expression.split('|').map((part) => part.trim());
    const { value: start, broken } = this.resolve(ref);
    if (broken) return '–';
    let value = start;
    let format = 'text';
    for (const pipe of pipes) {
      const [name, argument] = pipe.split(/:(.*)/);
      if (name === 'where') {
        const condition = /^([\w.]+)\s*=\s*(.+)$/.exec(argument ?? '');
        if (!condition) throw new Error(`"where" needs a condition such as "where:status=failed"`);
        if (!Array.isArray(value)) throw new Error('"where" needs an array');
        const tokens = condition[1].split('.');
        if (value.length && value.every((row) => walkPath(row, tokens) === undefined)) throw new Error(`no row has a field "${condition[1]}"`);
        value = value.filter((row) => String(walkPath(row, tokens)) === condition[2]);
      } else if (AGGREGATES[name]) value = aggregate(name, value, argument);
      else if (new RegExp(FORMAT_PATTERN).test(pipe)) format = pipe;
      else throw new Error(`unknown step "${pipe}".${suggest(name, ['where', ...Object.keys(AGGREGATES), 'number', 'percent', 'bytes', 'usd', 'datetime'])}`);
    }
    if (value !== null && typeof value === 'object') {
      throw new Error(`"${expression}" gives ${Array.isArray(value) ? 'an array' : 'an object'}; point at a single value or add a step such as "| count"`);
    }
    return formatted ? formatValue(value, format) : value;
  }
}

const AGGREGATES = {
  count: (values) => values.length,
  sum: (values) => Number(values.reduce((total, value) => total + value, 0).toPrecision(12)),
  avg: (values) => values.reduce((total, value) => total + value, 0) / values.length,
  min: (values) => values.reduce((a, b) => Math.min(a, b)),
  max: (values) => values.reduce((a, b) => Math.max(a, b)),
};

function aggregate(name, value, field) {
  if (!Array.isArray(value)) throw new Error(`"${name}" needs an array`);
  if (name === 'count') return value.length;
  const numbers = (field ? value.map((row) => walkPath(row, field.split('.'))) : value).filter((entry) => typeof entry === 'number');
  if (!numbers.length) throw new Error(`"${name}${field ? `:${field}` : ''}" found no numbers`);
  return AGGREGATES[name](numbers);
}

const atLine = (message, line) => Object.assign(new Error(message), { line });

export function parseDataset(text, format) {
  switch (format) {
    case 'json': return parseJson(text, 0);
    case 'jsonl':
      return text.split('\n').flatMap((line, index) => (line.trim() ? [parseJson(line, index)] : []));
    case 'csv': return parseDelimited(text, ',');
    case 'tsv': return parseDelimited(text, '\t');
    case 'snippets': return parseSnippets(text);
    default: return text;
  }
}

function parseJson(text, line) {
  try {
    return JSON.parse(text);
  } catch {
    try {
      return parseJsonWithPositions(text).value;
    } catch (error) {
      if (!(error instanceof JsonSyntaxError)) throw error;
      throw atLine(`invalid JSON: ${error.message}`, line + lineAt(text, error.offset));
    }
  }
}

/** RFC 4180 with typed cells: bare numbers, true/false and empty cells become number, boolean and null. */
function parseDelimited(text, separator) {
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  let line = 0;
  let recordLine = 0;
  const endCell = () => {
    record.push(wasQuoted ? cell : coerce(cell.trim()));
    cell = '';
    wasQuoted = false;
  };
  const endRecord = () => {
    endCell();
    if (record.length > 1 || record[0] !== null) records.push({ cells: record, line: recordLine });
    record = [];
    recordLine = line;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') cell += text[i++];
      else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && !cell.trim()) {
      quoted = wasQuoted = true;
      cell = '';
    } else if (ch === separator) endCell();
    else if (ch === '\n') {
      line++;
      endRecord();
    } else if (!(wasQuoted && ch === ' ')) cell += ch;
  }
  if (quoted) throw atLine('unterminated quoted cell', recordLine);
  endRecord();
  if (!records.length) throw atLine('no header row', 0);
  const [header, ...rows] = records;
  const names = header.cells.map((name) => String(name ?? ''));
  if (names.some((name) => !name) || new Set(names).size < names.length) throw atLine('header names must be present and unique', header.line);
  return rows.map(({ cells, line: at }) => {
    if (cells.length !== names.length) throw atLine(`row has ${cells.length} cells but the header has ${names.length}`, at);
    return Object.fromEntries(names.map((name, index) => [name, cells[index]]));
  });
}

function coerce(text) {
  if (text === '') return null;
  if (text === 'true' || text === 'false') return text === 'true';
  return /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(text) && Number.isSafeInteger(Math.trunc(Number(text))) ? Number(text) : text;
}

/**
 * Raw text blocks, each introduced by `=== id [lang] [title]`. This is how
 * payloads get into a report without any escaping.
 */
function parseSnippets(text) {
  const snippets = {};
  let current = null;
  text.split('\n').forEach((line, index) => {
    const header = /^===\s+([A-Za-z][\w.-]*)(?:\s+(\S+))?(?:\s+(.*\S))?\s*$/.exec(line);
    if (header) {
      const [, id, rawLang, title] = header;
      const lang = languageName(rawLang);
      if (!lang) throw atLine(`unknown language "${rawLang}" (expected "=== id lang Title")`, index);
      if (Object.hasOwn(snippets, id)) throw atLine(`snippet id "${id}" is used twice`, index);
      current = { lang, title: title ?? id, lines: [] };
      snippets[id] = current;
    } else if (/^===(\s|$)/.test(line)) throw atLine('a snippet starts with "=== id lang Title"', index);
    else if (current) current.lines.push(line.startsWith('\\===') ? line.slice(1) : line);
    else if (line.trim()) throw atLine('content before the first "=== id lang Title" line', index);
  });
  if (!Object.keys(snippets).length) throw atLine('no snippets found; start each with "=== id lang Title"', 0);
  return Object.fromEntries(Object.entries(snippets).map(([id, { lines, ...snippet }]) => {
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    return [id, { ...snippet, text: lines.join('\n') }];
  }));
}
