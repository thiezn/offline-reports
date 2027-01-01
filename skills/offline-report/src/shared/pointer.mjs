/**
 * Data references.
 *
 *   dataset                  the whole dataset
 *   dataset#/a/0/b           RFC 6901 JSON pointer
 *   dataset#some-id          the row whose key field equals "some-id" (arrays),
 *                            or the property "some-id" (objects, snippets)
 *   dataset#some-id/a/b      the same, then a pointer into it
 */
export const REF_PATTERN = '^[A-Za-z][\\w-]*(#.+)?$';

const unescapeToken = (token) => token.replace(/~1/g, '/').replace(/~0/g, '~');

export function parseRef(ref) {
  const hash = ref.indexOf('#');
  const dataset = hash < 0 ? ref : ref.slice(0, hash);
  const fragment = hash < 0 ? '' : ref.slice(hash + 1);
  if (!fragment) return { dataset, key: null, tokens: [] };
  if (fragment.startsWith('/')) return { dataset, key: null, tokens: fragment.slice(1).split('/').map(unescapeToken) };
  const [key, ...rest] = fragment.split('/').map(unescapeToken);
  return { dataset, key, tokens: rest };
}

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** Follow plain path tokens; returns undefined when the path does not exist. */
export function walkPath(value, tokens) {
  let current = value;
  for (const token of tokens) {
    if (current === null || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(token)) return undefined;
      current = current[Number(token)];
    } else {
      if (!hasOwn(current, token)) return undefined;
      current = current[token];
    }
    if (current === undefined) return undefined;
  }
  return current;
}
