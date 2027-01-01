/** Renders a JSON Schema as a short indented outline: everything an author needs, at a fraction of the size. */
export function outline(schema) {
  const lines = [schema.description, '', '* required'];
  const shown = new Set();
  const pending = [];

  const typeOf = (node) => {
    if (node.$ref) {
      const name = node.$ref.replace('#/$defs/', '');
      if (!shown.has(name)) {
        shown.add(name);
        pending.push(name);
      }
      return `<${name}>`;
    }
    if (node.const !== undefined) return JSON.stringify(node.const);
    if (node.enum) return node.enum.join(' | ');
    if (node.type === 'array') return `[${node.items.type === 'object' ? '{...}' : typeOf(node.items)}]`;
    if (node.type === 'object') return node.properties ? '{...}' : `{ <key>: ${node.additionalProperties ? typeOf(node.additionalProperties) : 'any'} }`;
    return [node.type].flat().join(' | ');
  };
  // The object whose properties belong under this line, if any.
  const nested = (node) => {
    if (node?.type === 'array') return nested(node.items);
    if (node?.type === 'object' && !node.properties) return nested(node.additionalProperties);
    return node;
  };
  const walk = (node, depth) => {
    for (const [name, child] of Object.entries(node.properties ?? {})) {
      const limits = [child.minItems > 1 && `at least ${child.minItems}`, child.maxItems && `at most ${child.maxItems}`].filter(Boolean);
      const fallback = child.default !== undefined && typeof child.default !== 'object' ? ` = ${child.default}` : '';
      const about = [child.description, ...limits].filter(Boolean).join(' ').trim();
      lines.push(`${'  '.repeat(depth)}${name}${node.required?.includes(name) ? '*' : ''}: ${typeOf(child)}${fallback}${about ? `  - ${about}` : ''}`);
      const inner = nested(child);
      if (inner?.properties) walk(inner, depth + 1);
    }
  };
  walk(schema, 0);
  while (pending.length) {
    const name = pending.shift();
    const definition = schema.$defs[name];
    lines.push('', `<${name}>${definition.description ? `  ${definition.description}` : ''}`);
    for (const option of definition.oneOf ?? [definition]) {
      if (definition.oneOf) lines.push(`  either: ${typeOf(option)}  - ${option.description ?? ''}`);
      walk(option, definition.oneOf ? 2 : 1);
    }
  }
  return lines.join('\n');
}
