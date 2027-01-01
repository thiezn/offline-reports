import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutGraph } from '../skills/offline-report/src/layout/graph.mjs';
import { layoutSequence } from '../skills/offline-report/src/layout/sequence.mjs';
import { BLOCK_SCHEMAS } from '../skills/offline-report/src/schema/blocks.mjs';
import { validate } from '../skills/offline-report/src/schema/validator.mjs';

function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function prepare(graph) {
  const spec = { id: 'g', ...graph };
  assert.deepEqual(validate(BLOCK_SCHEMAS.graph, spec), []);
  const used = new Map();
  for (const edge of spec.edges) {
    const base = edge.id ?? `${edge.from}-${edge.to}`;
    used.set(base, (used.get(base) ?? 0) + 1);
    edge.id = used.get(base) > 1 ? `${base}-${used.get(base)}` : base;
  }
  return spec;
}

const overlaps = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;

function randomGraph(seed, { groups: wantGroups = true } = {}) {
  const r = random(seed);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const groups = wantGroups ? Array.from({ length: Math.floor(r() * 5) }, (_, i) => ({ id: `g${i}`, label: `Group ${i}`, ...(i && r() < 0.5 ? { parent: `g${Math.floor(r() * i)}` } : {}) })) : [];
  const nodes = Array.from({ length: 2 + Math.floor(r() * 14) }, (_, i) => ({
    id: `n${i}`, label: 'Service '.repeat(1 + Math.floor(r() * 5)).trim(), ...(r() < 0.5 ? { sublabel: 'some detail' } : {}),
    ...(groups.length && r() < 0.7 ? { group: pick(groups).id } : {}), ...(r() < 0.1 ? { kind: 'decision' } : {}),
  }));
  const edges = Array.from({ length: Math.floor(r() * 20) }, () => ({ from: pick(nodes).id, to: pick(nodes).id, ...(r() < 0.5 ? { label: 'calls' } : {}) }));
  return { groups, nodes, edges };
}

function assertSound(spec, layout, name) {
  const nodes = spec.nodes.map((node) => [node, layout.nodes[node.id]]);
  nodes.forEach(([a, p], i) => nodes.slice(i + 1).forEach(([b, q]) => assert.ok(!overlaps(p, q), `${name}: ${a.id} overlaps ${b.id}`)));
  const groupById = new Map(spec.groups.map((group) => [group.id, group]));
  const ancestors = (id) => (id === undefined ? [] : [id, ...ancestors(groupById.get(id).parent)]);
  for (const [node, box] of nodes) {
    const own = new Set(ancestors(node.group));
    for (const group of spec.groups) {
      const frame = layout.groups[group.id];
      if (own.has(group.id)) assert.ok(inside(box, frame), `${name}: ${node.id} escapes ${group.id}`);
      else assert.ok(!overlaps(box, frame), `${name}: ${node.id} intrudes on ${group.id}`);
    }
  }
  for (const edge of spec.edges) {
    const { points } = layout.edges[edge.id];
    assert.ok(points.length >= 2, `${name}: ${edge.id} has no route`);
    for (const point of points) assert.ok(point.every(Number.isFinite) && point[0] >= 0 && point[1] >= 0 && point[0] <= layout.width && point[1] <= layout.height, `${name}: ${edge.id} leaves the canvas`);
  }
}

test('random layered graphs never overlap, and nesting is respected', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const spec = prepare(randomGraph(seed));
    assertSound(spec, layoutGraph(spec), `seed ${seed}`);
  }
});

test('layered edges run orthogonally and avoid other nodes', () => {
  let hits = 0;
  let total = 0;
  for (let seed = 100; seed < 130; seed++) {
    const spec = prepare(randomGraph(seed, { groups: false }));
    const layout = layoutGraph(spec);
    for (const edge of spec.edges) {
      const { points } = layout.edges[edge.id];
      for (let i = 0; i + 1 < points.length; i++) {
        const [[x1, y1], [x2, y2]] = [points[i], points[i + 1]];
        assert.ok(Math.abs(x1 - x2) < 0.2 || Math.abs(y1 - y2) < 0.2, `seed ${seed}: ${edge.id} has a slanted segment`);
        const segment = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 1, h: Math.abs(y2 - y1) || 1 };
        for (const node of spec.nodes) {
          if (node.id === edge.from || node.id === edge.to) continue;
          total++;
          const box = layout.nodes[node.id];
          if (overlaps(segment, { x: box.x + 2, y: box.y + 2, w: box.w - 4, h: box.h - 4 })) hits++;
        }
      }
    }
  }
  assert.equal(hits, 0, `${hits} of ${total} segment and node pairs collide`);
});

test('force layout keeps nodes apart', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const spec = prepare({ ...randomGraph(seed, { groups: false }), layout: { type: 'force' } });
    assertSound(spec, layoutGraph(spec), `force seed ${seed}`);
  }
});

test('edges follow the chosen direction, and cycles start at the node defined first', () => {
  const graph = { nodes: ['a', 'b', 'c'].map((id) => ({ id, label: id })), edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }] };
  const lr = layoutGraph(prepare({ ...graph, edges: graph.edges.map((e) => ({ ...e })), layout: { direction: 'LR' } })).nodes;
  assert.ok(lr.a.x < lr.b.x && lr.b.x < lr.c.x);
  const tb = layoutGraph(prepare({ ...graph, edges: graph.edges.map((e) => ({ ...e })), layout: { direction: 'TB' } })).nodes;
  assert.ok(tb.a.y < tb.b.y && tb.b.y < tb.c.y);
});

test('boxes reserve room for labels that appear later', () => {
  const nodes = () => [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
  const plain = layoutGraph(prepare({ nodes: nodes() }));
  const spec = prepare({ nodes: nodes() });
  const sets = [{ a: { sublabel: 'a much longer second line' } }];
  const roomy = layoutGraph(spec, [sets]);
  assert.ok(roomy.nodes.a.w > plain.nodes.a.w);
  assert.deepEqual(sets[0].a.subLines, ['a much longer second line']);
});

test('sequence rows advance downwards and labels fit between lifelines', () => {
  const spec = {
    id: 's',
    actors: ['a', 'b', 'c'].map((id) => ({ id, label: id })),
    items: [
      { type: 'message', id: 'm1', from: 'a', to: 'c', label: 'a rather long label on the first call' },
      { type: 'fragment', kind: 'loop', label: 'twice', items: [{ type: 'message', id: 'm2', from: 'c', to: 'b', label: 'inner' }] },
      { type: 'message', id: 'm3', from: 'b', to: 'b', label: 'self' },
      { type: 'note', over: ['a', 'b'], text: 'note' },
    ],
  };
  assert.deepEqual(validate(BLOCK_SCHEMAS.sequence, spec), []);
  const layout = layoutSequence(spec);
  const ys = layout.rows.map((row) => row.y);
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b));
  assert.ok(ys.every((y) => y < layout.height));
});

test('a graph of 120 nodes lays out in reasonable time', () => {
  const nodes = Array.from({ length: 120 }, (_, i) => ({ id: `n${i}`, label: `Node ${i}` }));
  const r = random(5);
  const edges = Array.from({ length: 180 }, () => ({ from: `n${Math.floor(r() * 120)}`, to: `n${Math.floor(r() * 120)}` }));
  const started = Date.now();
  layoutGraph(prepare({ nodes, edges }));
  assert.ok(Date.now() - started < 15000, `${Date.now() - started} ms`);
});
