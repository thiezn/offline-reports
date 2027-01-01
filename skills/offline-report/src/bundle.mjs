import { readFileSync } from 'node:fs';

/**
 * Joins the browser modules into one script. All modules share a scope, so
 * imports and `export` keywords can simply be dropped; the order below lists
 * dependencies before their users.
 */
const RUNTIME = [
  'shared/pointer.mjs', 'shared/format.mjs', 'shared/highlight.mjs', 'shared/icons.mjs',
  'runtime/dom.mjs', 'runtime/payloads.mjs', 'runtime/table.mjs', 'runtime/graph.mjs', 'runtime/sequence.mjs',
  'runtime/chart.mjs', 'runtime/tree.mjs', 'runtime/timeline.mjs', 'runtime/player.mjs', 'runtime/app.mjs',
];
const STYLES = ['styles/base.css', 'styles/blocks.css', 'styles/print.css'];

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');

export function bundleScript() {
  const body = RUNTIME.map((name) =>
    read(name)
      .replace(/^import[^;]*?from\s+'[^']+';\n/gm, '')
      .replace(/^export (?=(?:async )?(?:const|let|function|class)\b)/gm, '')
      .replace(/^\s*\/\*\*[\s\S]*?\*\/\n/gm, '')
      .replace(/^\s*\/\/.*\n/gm, '')
      .trim()).join('\n');
  if (/^(import|export)\b/m.test(body)) throw new Error('a runtime module uses an import or export form the bundler does not support');
  return `(() => {\n'use strict';\n${body}\n})();`;
}

export const bundleStyles = () =>
  STYLES.map((name) => read(name).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n').trim()).join('\n');
