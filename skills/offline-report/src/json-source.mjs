/**
 * A strict JSON parser that remembers where every value came from.
 *
 * `JSON.parse` cannot tell us which source line a given property lives on, and
 * silently accepts duplicate keys. Both matter when an agent has to repair a
 * block from an error message alone, so blocks are parsed with this instead.
 */
export class JsonSyntaxError extends Error {
  constructor(message, offset) {
    super(message);
    this.name = 'JsonSyntaxError';
    this.offset = offset;
  }
}

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const MAX_DEPTH = 200;

export const escapePointer = (key) => String(key).replace(/~/g, '~0').replace(/\//g, '~1');

/** @returns {{ value: any, positions: Map<string, number> }} positions maps JSON pointers to offsets */
export function parseJsonWithPositions(text) {
  const positions = new Map();
  let i = 0;

  const fail = (message, at = i) => {
    throw new JsonSyntaxError(message, at);
  };
  const skip = () => {
    while (i < text.length && ' \t\r\n'.includes(text[i])) i++;
    if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      fail('Comments are not allowed in JSON; put notes in the surrounding Markdown');
    }
  };
  const describe = () => (i >= text.length ? 'end of input' : `"${text[i]}"`);

  function string() {
    const start = i++;
    let out = '';
    for (;;) {
      if (i >= text.length) fail('Unterminated string', start);
      const ch = text[i];
      if (ch === '"') {
        i++;
        return out;
      }
      if (ch === '\\') {
        const esc = text[i + 1];
        if (esc === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid \\u escape');
          out += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else if (esc in ESCAPES) {
          out += ESCAPES[esc];
          i += 2;
        } else fail(`Invalid escape "\\${esc ?? ''}"`);
      } else if (ch < ' ') {
        fail(ch === '\n' ? 'Unescaped line break in string (use \\n)' : 'Unescaped control character in string');
      } else {
        out += ch;
        i++;
      }
    }
  }

  function value(pointer, depth) {
    if (depth > MAX_DEPTH) fail('JSON is nested too deeply');
    skip();
    positions.set(pointer, i);
    const ch = text[i];
    if (ch === '"') return string();
    if (ch === '{') {
      const out = {};
      const seen = new Set();
      i++;
      skip();
      if (text[i] === '}') return i++, out;
      for (;;) {
        skip();
        if (text[i] === '}') fail('Trailing comma before "}"');
        if (text[i] !== '"') fail(`Expected a double-quoted property name but found ${describe()}`);
        const keyAt = i;
        const key = string();
        if (seen.has(key)) fail(`Duplicate property "${key}"`, keyAt);
        seen.add(key);
        skip();
        if (text[i] !== ':') fail(`Expected ":" after "${key}" but found ${describe()}`);
        i++;
        const childPointer = `${pointer}/${escapePointer(key)}`;
        const child = value(childPointer, depth + 1);
        // defineProperty so that a literal "__proto__" key stays plain data.
        Object.defineProperty(out, key, { value: child, enumerable: true, configurable: true, writable: true });
        positions.set(childPointer, keyAt);
        skip();
        if (text[i] === ',') i++;
        else if (text[i] === '}') return i++, out;
        else fail(`Expected "," or "}" after the value of "${key}" but found ${describe()}`);
      }
    }
    if (ch === '[') {
      const out = [];
      i++;
      skip();
      if (text[i] === ']') return i++, out;
      for (;;) {
        skip();
        if (text[i] === ']') fail('Trailing comma before "]"');
        out.push(value(`${pointer}/${out.length}`, depth + 1));
        skip();
        if (text[i] === ',') i++;
        else if (text[i] === ']') return i++, out;
        else fail(`Expected "," or "]" in array but found ${describe()}`);
      }
    }
    const literal = /(?:true|false|null)\b|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    literal.lastIndex = i;
    const match = literal.exec(text);
    if (!match || !match[0]) fail(`Expected a JSON value but found ${describe()}`);
    i += match[0].length;
    return JSON.parse(match[0]);
  }

  const result = value('', 0);
  skip();
  if (i < text.length) fail(`Unexpected ${describe()} after the end of the JSON value`);
  return { value: result, positions };
}

/** 0-based line of an offset. */
export function lineAt(text, offset) {
  let line = 0;
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

/** Closest known position for a pointer, walking up to its parents. */
export function locate(positions, pointer) {
  let p = pointer;
  for (;;) {
    if (positions.has(p)) return positions.get(p);
    if (!p) return 0;
    p = p.slice(0, p.lastIndexOf('/'));
  }
}
