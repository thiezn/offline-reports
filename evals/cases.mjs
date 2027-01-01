// The reports that evals measure: every example, the block reference, and generated ones that stress one thing each.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const fence = (info, text) => `\`\`\`${info}\n${text}\n\`\`\`\n`;
const block = (type, spec) => fence(`block:${type}`, JSON.stringify(spec, null, 1));
const report = (title, body) => `---\ntitle: ${title}\n---\n\n${body}`;
const range = (length, make) => Array.from({ length }, (_, i) => make(i));

const generated = {
  // What every report costs before it has any content.
  minimal: () => report('Minimal', '# One\n\nText.\n'),

  'large-table': () => report('Large table', `# Table\n\n${block('table', {
    id: 'rows-table', title: 'Requests', data: 'rows', pageSize: 25,
    columns: [{ field: 'id' }, { field: 'path' }, { field: 'ms', format: 'ms' }, { field: 'state', type: 'badge', statuses: { ok: 'success', slow: 'warning' } }],
  })}\n${fence('dataset id=rows format=csv', ['id,path,ms,state', ...range(5000, (i) => `r${i},/api/items/${(i * 7919) % 9973},${(i * 104729) % 900},${i % 9 ? 'ok' : 'slow'}`)].join('\n'))}`),

  // 72 services in six groups: a tree of calls, plus links between groups.
  'large-graph': () => report('Large graph', `# Graph\n\n${block('graph', {
    id: 'services', title: 'Services',
    groups: range(6, (g) => ({ id: `g${g}`, label: `Domain ${g}` })),
    nodes: range(72, (i) => ({ id: `n${i}`, label: `Service ${i}`, sublabel: i % 3 ? undefined : 'team owned', group: `g${Math.floor(i / 12)}` })),
    edges: [
      ...range(72, (i) => ({ from: `n${i - (i % 12) + Math.floor(((i % 12) - 1) / 2)}`, to: `n${i}` })).filter((_, i) => i % 12),
      ...range(12, (i) => ({ id: `cross${i}`, from: `n${(i * 12 + 5 + i) % 60}`, to: `n${((i * 12) % 60) + 12}`, label: 'calls' })),
    ],
  })}`),

  'long-report': () => report('Long report', range(40, (c) => `# Chapter ${c + 1}\n\n${range(12, (p) => `## Section ${c + 1}.${p + 1}\n\nParagraph with **bold**, \`code\` and [a link](#chapter-${((c + 1) % 40) + 1}).\n\n- first\n- second\n`).join('\n')}`).join('\n')),
};

const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name)).sort();

/** `input` changes when the content to compile changes, so that a longer report is not taken for a worse compiler. */
function fromFile(name, file, inputs = [file]) {
  const hash = createHash('sha256');
  for (const input of inputs) hash.update(path.relative(path.dirname(file), input).split(path.sep).join('/')).update('\0').update(readFileSync(input));
  return { name, file, source: readFileSync(file, 'utf8'), input: hash.digest('hex').slice(0, 12) };
}

export function loadCases() {
  const examples = path.join(root, 'examples');
  const isInput = (file) => path.basename(file) === 'report.md' || ['data', 'images'].includes(path.relative(examples, file).split(path.sep)[1]);
  return [
    ...readdirSync(examples).sort().filter((name) => existsSync(path.join(examples, name, 'report.md')))
      .map((name) => fromFile(name, path.join(examples, name, 'report.md'), files(path.join(examples, name)).filter(isInput))),
    fromFile('block-reference', path.join(root, 'skills/offline-report/references/blocks.md')),
    ...Object.entries(generated).map(([name, make]) => {
      const source = make();
      return { name, file: null, source, input: createHash('sha256').update(source).digest('hex').slice(0, 12) };
    }),
  ];
}
