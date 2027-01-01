import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildReport } from '../skills/offline-report/src/build.mjs';

const skill = fileURLToPath(new URL('../skills/offline-report/', import.meta.url));
const round = (value) => Math.round(value * 10) / 10;

/**
 * What is measured. A rise counts as a regression when it exceeds both limits; `timed` metrics depend on the
 * machine and are only compared with runs from the same one.
 */
export const METRICS = {
  build_ms: { label: 'build', unit: 'ms', timed: true, ratio: 0.4, absolute: 25 },
  cli_ms: { label: 'command', unit: 'ms', timed: true, ratio: 0.4, absolute: 60 },
  html_bytes: { label: 'file', unit: 'KB', ratio: 0.03, absolute: 2048 },
  gzip_bytes: { label: 'gzip', unit: 'KB', ratio: 0.03, absolute: 1024 },
  crossings: { label: 'crossings', unit: '', ratio: 0, absolute: 0 },
  open_ms: { label: 'open', unit: 'ms', timed: true, ratio: 0.5, absolute: 60 },
  switch_ms: { label: 'switch', unit: 'ms', timed: true, ratio: 0.5, absolute: 20 },
  bytes: { label: 'file', unit: 'KB', ratio: 0.1, absolute: 1024 },
};

/** The fastest of several runs: other work on the machine can only make a run slower. */
function fastest(run, { runs, budget }) {
  let best = Infinity;
  const started = performance.now();
  for (let i = 0; i < runs && (i < 3 || performance.now() - started < budget); i++) {
    const before = performance.now();
    run();
    best = Math.min(best, performance.now() - before);
  }
  return best;
}

/** How often edges of a graph cross: the clearest single sign of a tangled layout. */
export function countCrossings(edges) {
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const segments = edges.map(({ points }) => points.slice(1).map((point, i) => [points[i], point]));
  let count = 0;
  for (let i = 0; i < segments.length; i++) {
    for (let j = i + 1; j < segments.length; j++) {
      for (const [a, b] of segments[i]) for (const [c, d] of segments[j]) if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) count++;
    }
  }
  return count;
}

export function measureBuild({ name, source, file }, dir) {
  const input = file ?? path.join(dir, `${name}.md`);
  const output = path.join(dir, `${name}.html`);
  if (!file) writeFileSync(input, source);
  const build = () => buildReport(source, { file: input });
  const { html, diagnostics } = build();
  const problems = diagnostics.sorted().map((item) => `${item.severity ?? 'problem'}: ${item.message}`);
  if (!html) return { metrics: {}, problems };
  const metrics = { build_ms: round(fastest(build, { runs: 9, budget: 1500 })) };
  metrics.cli_ms = Math.round(fastest(() => execFileSync(process.execPath, [path.join(skill, 'bin/offline-report.mjs'), 'build', input, '-o', output], { stdio: 'pipe' }), { runs: 5, budget: 2000 }));
  if (readFileSync(output, 'utf8') !== html) problems.push('two builds of the same source differ');
  const { blocks } = JSON.parse(html.match(/<script type="application\/json" id="report-data">(.*?)<\/script>/s)[1]);
  const graphs = Object.values(blocks).filter((model) => model.kind === 'graph');
  return {
    metrics: {
      ...metrics, html_bytes: Buffer.byteLength(html), gzip_bytes: gzipSync(html, { level: 9 }).length,
      ...(graphs.length ? { crossings: graphs.reduce((sum, graph) => sum + countCrossings(graph.edges), 0) } : {}),
    },
    problems, output,
  };
}

/** Opens the built file the way a reader would. */
export async function measurePage(browser, output) {
  const problems = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`script error: ${error.message}`));
  page.on('console', (message) => message.type() === 'error' && problems.push(`console: ${message.text()}`));
  page.on('request', (request) => !/^(file|data|blob):/.test(request.url()) && problems.push(`network request: ${request.url()}`));
  try {
    let open = Infinity;
    for (let i = 0; i < 5; i++) {
      await page.goto(pathToFileURL(output).href);
      open = Math.min(open, await page.evaluate(() => performance.getEntriesByType('navigation')[0].loadEventEnd));
    }
    // The slowest chapter to switch to, each at its fastest of three visits.
    const visits = await page.evaluate(async () => {
      const targets = [...document.querySelectorAll('.nav-chapter')].map((link) => link.getAttribute('href'));
      const best = targets.map(() => Infinity);
      if (targets.length > 1) {
        for (let round = 0; round < 3; round++) {
          for (const [i, target] of targets.entries()) {
            if (location.hash === target) continue;
            const before = performance.now();
            const changed = new Promise((resolve) => addEventListener('hashchange', resolve, { once: true }));
            location.hash = target;
            await changed;
            document.body.getBoundingClientRect();
            best[i] = Math.min(best[i], performance.now() - before);
          }
        }
      }
      return { targets, times: best.filter(Number.isFinite) };
    });
    await page.setViewportSize({ width: 390, height: 800 });
    for (const target of visits.targets) {
      await page.evaluate((hash) => (location.hash = hash), target);
      // Charts take their new width while a frame is prepared, so look after one has been drawn. A fixed delay can be too short.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (extra > 0) problems.push(`${target} scrolls sideways by ${extra} px on a phone`);
    }
    return { metrics: { open_ms: round(open), ...(visits.times.length ? { switch_ms: round(Math.max(...visits.times)) } : {}) }, problems };
  } finally {
    await context.close();
  }
}

/** What an agent has to read: the skill itself, its references, and the generated lookups. */
export function measureSkill() {
  const size = (...name) => statSync(path.join(skill, ...name)).size;
  const cli = (...args) => execFileSync(process.execPath, [path.join(skill, 'bin/offline-report.mjs'), ...args], { encoding: 'utf8' });
  return {
    'SKILL.md': { bytes: size('SKILL.md') },
    references: { bytes: readdirSync(path.join(skill, 'references')).filter((name) => name !== 'blocks.md').reduce((sum, name) => sum + size('references', name), 0) },
    'schema graph': { bytes: Buffer.byteLength(cli('schema', 'graph')) },
  };
}
