import { parseJsonWithPositions } from './json-source.mjs';

/**
 * A deliberately small YAML subset: `key: value` scalars, inline JSON arrays
 * and `- item` lists. Scalars stay strings, so dates and versions are never
 * reinterpreted.
 */
export function parseFrontmatter(source, diagnostics) {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines[0].trim() !== '---') return { data: {}, lineOf: {}, lines, bodyStart: 0 };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) {
    diagnostics.error('front matter starts with "---" but is never closed', { line: 1 });
    return { data: {}, lineOf: {}, lines, bodyStart: lines.length };
  }

  const data = {};
  const lineOf = {};
  let listKey = null;
  for (let i = 1; i < end; i++) {
    const line = lines[i];
    const where = { line: i + 1, block: 'front matter' };
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && listKey) {
      data[listKey].push(unquote(item[1].trim()));
      continue;
    }
    const pair = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!pair) {
      diagnostics.error(`cannot read "${line.trim()}"; expected "key: value"`, where);
      continue;
    }
    const [, key, raw] = pair;
    if (Object.hasOwn(data, key)) diagnostics.error(`duplicate key "${key}"`, where);
    lineOf[key] = i + 1;
    const text = raw.trim();
    listKey = null;
    if (!text) {
      data[key] = [];
      listKey = key;
    } else if (text.startsWith('[')) {
      try {
        data[key] = parseJsonWithPositions(text).value;
      } catch (error) {
        diagnostics.error(`"${key}" is not a valid JSON array: ${error.message}`, where);
      }
    } else data[key] = unquote(text);
  }
  return { data, lineOf, lines, bodyStart: end + 1 };
}

function unquote(text) {
  const quoted = /^"(.*)"$|^'(.*)'$/.exec(text);
  return quoted ? (quoted[1] ?? quoted[2]) : text;
}
