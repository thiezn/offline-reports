import { suggest } from '../diagnostics.mjs';
import { escapePointer } from '../json-source.mjs';

/**
 * Validates the JSON Schema subset used by the block schemas, and fills in
 * defaults. Unknown keywords throw, so a schema can never promise a constraint
 * that is not enforced.
 */
const KNOWN = new Set([
  '$schema', '$id', '$ref', '$defs', 'title', 'description', 'examples', 'default', 'type', 'enum', 'const', 'pattern',
  'minLength', 'minimum', 'maximum', 'items', 'minItems', 'maxItems', 'uniqueItems', 'properties', 'required',
  'additionalProperties', 'propertyNames', 'oneOf', 'discriminator', 'patternHint',
]);

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
};
const matchesType = (value, type) => {
  const actual = typeOf(value);
  return [].concat(type).some((t) => t === actual || (t === 'number' && actual === 'integer'));
};
const show = (value) => {
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

/** @returns {{ path: string, message: string }[]} */
export function validate(root, value) {
  const errors = [];
  const report = (path, message) => errors.push({ path, message });

  function resolve(schema) {
    let current = schema;
    while (current.$ref) {
      const name = current.$ref.replace('#/$defs/', '');
      const target = root.$defs?.[name];
      if (!target) throw new Error(`Unresolvable schema reference ${current.$ref}`);
      current = target;
    }
    return current;
  }

  function check(rawSchema, data, path) {
    const schema = resolve(rawSchema);
    for (const keyword of Object.keys(schema)) {
      if (!KNOWN.has(keyword)) throw new Error(`Unsupported schema keyword "${keyword}"`);
    }

    if (schema.oneOf) return union(schema, data, path);

    if (schema.type && !matchesType(data, schema.type)) {
      report(path, `expected ${[].concat(schema.type).join(' or ')} but found ${typeOf(data)} ${show(data)}`);
      return;
    }
    if ('const' in schema && data !== schema.const) report(path, `must be ${show(schema.const)}`);
    if (schema.enum && !schema.enum.includes(data)) {
      report(path, `${show(data)} is not one of the allowed values.${suggest(data, schema.enum.map(String))}`);
    }
    if (typeof data === 'string') {
      if (schema.minLength && data.length < schema.minLength) report(path, 'must not be empty');
      if (schema.pattern && !new RegExp(schema.pattern).test(data)) {
        report(path, `${show(data)} is not valid here; ${schema.patternHint ?? `expected to match ${schema.pattern}`}`);
      }
    }
    if (typeof data === 'number') {
      if (schema.minimum !== undefined && data < schema.minimum) report(path, `must be at least ${schema.minimum}`);
      if (schema.maximum !== undefined && data > schema.maximum) report(path, `must be at most ${schema.maximum}`);
    }
    if (Array.isArray(data)) {
      if (schema.minItems !== undefined && data.length < schema.minItems) {
        report(path, `needs at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}`);
      }
      if (schema.maxItems !== undefined && data.length > schema.maxItems) report(path, `allows at most ${schema.maxItems} items`);
      if (schema.uniqueItems && new Set(data.map((d) => JSON.stringify(d))).size < data.length) report(path, 'contains duplicates');
      if (schema.items) data.forEach((item, index) => check(schema.items, item, `${path}/${index}`));
    }
    if (typeOf(data) === 'object') object(schema, data, path);
  }

  function object(schema, data, path) {
    const properties = schema.properties ?? {};
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(data, name)) report(path, `is missing required property "${name}"`);
    }
    for (const key of Object.keys(data)) {
      const childPath = `${path}/${escapePointer(key)}`;
      if (Object.hasOwn(properties, key)) check(properties[key], data[key], childPath);
      else if (schema.additionalProperties === false) {
        report(childPath, `unknown property "${key}".${suggest(key, Object.keys(properties))}`);
      } else {
        if (schema.propertyNames?.pattern && !new RegExp(schema.propertyNames.pattern).test(key)) {
          report(childPath, `"${key}" is not a valid name here`);
        }
        if (typeof schema.additionalProperties === 'object') check(schema.additionalProperties, data[key], childPath);
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      const resolved = resolve(child);
      if (!Object.hasOwn(data, key) && 'default' in resolved) data[key] = structuredClone(resolved.default);
    }
  }

  function union(schema, data, path) {
    const branches = schema.oneOf.map(resolve);
    const key = schema.discriminator?.propertyName;
    if (key) {
      if (typeOf(data) !== 'object') return report(path, `expected object but found ${typeOf(data)}`);
      const options = branches.map((branch) => branch.properties[key].const);
      if (!Object.hasOwn(data, key)) return report(path, `is missing required property "${key}" (one of ${options.join(', ')})`);
      const index = options.indexOf(data[key]);
      if (index < 0) return report(`${path}/${key}`, `${show(data[key])} is not a known ${key}.${suggest(data[key], options)}`);
      return check(branches[index], data, path);
    }
    // Without a discriminator, branches are required to differ by JSON type.
    const branch = branches.find((candidate) => matchesType(data, candidate.type));
    if (!branch) {
      const types = branches.flatMap((candidate) => candidate.type);
      return report(path, `expected ${types.join(' or ')} but found ${typeOf(data)} ${show(data)}`);
    }
    check(branch, data, path);
  }

  check(root, value, '');
  return errors;
}
