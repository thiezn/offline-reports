/**
 * Force-directed layout for knowledge graphs. Starting positions follow a
 * golden-angle spiral ordered by degree, so the result is fully deterministic.
 */
export function forceLayout({ nodes, edges }) {
  const degree = new Map(nodes.map((node) => [node.id, 0]));
  for (const { from, to } of edges) {
    degree.set(from, degree.get(from) + 1);
    degree.set(to, degree.get(to) + 1);
  }
  const bodies = [...nodes].sort((a, b) => degree.get(b.id) - degree.get(a.id)).map((node, i) => {
    const radius = 130 * Math.sqrt(i);
    const angle = i * 2.399963;
    return { ...node, cx: radius * Math.cos(angle) * 1.3, cy: radius * Math.sin(angle) };
  });
  const byId = new Map(bodies.map((body) => [body.id, body]));
  const iterations = 420;
  for (let step = 0; step < iterations; step++) {
    const heat = 1 - step / iterations;
    for (const body of bodies) [body.fx, body.fy] = [-body.cx * 0.012, -body.cy * 0.02];
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const [a, b] = [bodies[i], bodies[j]];
        const dx = a.cx - b.cx || 0.1;
        const dy = a.cy - b.cy || 0.1;
        const squared = Math.max(400, dx * dx + dy * dy);
        const push = 42000 / squared;
        const distance = Math.sqrt(squared);
        a.fx += (dx / distance) * push;
        a.fy += (dy / distance) * push;
        b.fx -= (dx / distance) * push;
        b.fy -= (dy / distance) * push;
      }
    }
    for (const { from, to } of edges) {
      if (from === to) continue;
      const [a, b] = [byId.get(from), byId.get(to)];
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const distance = Math.hypot(dx, dy) || 1;
      const pull = (distance - 210) * 0.05;
      a.fx += (dx / distance) * pull;
      a.fy += (dy / distance) * pull;
      b.fx -= (dx / distance) * pull;
      b.fy -= (dy / distance) * pull;
    }
    const limit = 4 + 50 * heat;
    for (const body of bodies) {
      const force = Math.hypot(body.fx, body.fy) || 1;
      const move = Math.min(limit, force);
      body.cx += (body.fx / force) * move;
      body.cy += (body.fy / force) * move;
    }
    if (step > iterations * 0.5) separate(bodies);
  }
  for (let i = 0; i < 60 && separate(bodies); i++);
  return new Map(nodes.map(({ id }) => {
    const { cx, cy, w, h } = byId.get(id);
    return [id, { x: cx - w / 2, y: cy - h / 2, w, h }];
  }));
}

/** Pushes overlapping boxes apart along the axis of least overlap. */
function separate(bodies) {
  let moved = false;
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const [a, b] = [bodies[i], bodies[j]];
      const overlapX = (a.w + b.w) / 2 + 34 - Math.abs(a.cx - b.cx);
      const overlapY = (a.h + b.h) / 2 + 30 - Math.abs(a.cy - b.cy);
      if (overlapX <= 0.01 || overlapY <= 0.01) continue;
      moved = true;
      if (overlapX < overlapY) {
        const shift = (a.cx < b.cx ? -1 : 1) * overlapX / 2;
        a.cx += shift;
        b.cx -= shift;
      } else {
        const shift = (a.cy < b.cy ? -1 : 1) * overlapY / 2;
        a.cy += shift;
        b.cy -= shift;
      }
    }
  }
  return moved;
}

/** Straight connections clipped to box borders; parallel edges are offset from each other. */
export function straightRoutes(edges, boxes) {
  const pairs = new Map();
  for (const edge of edges) {
    const key = [edge.from, edge.to].sort().join('\n');
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(edge);
  }
  const routes = new Map();
  for (const group of pairs.values()) {
    group.forEach((edge, i) => {
      const [a, b] = [boxes.get(edge.from), boxes.get(edge.to)];
      if (edge.from === edge.to) {
        const [x, y] = [a.x + a.w, a.y + a.h / 2];
        routes.set(edge.id, [[x, y], [x + 22, y], [x + 22, a.y - 22], [a.x + a.w / 2, a.y - 22], [a.x + a.w / 2, a.y]]);
        return;
      }
      const offset = (i - (group.length - 1) / 2) * 16 * (edge.from < edge.to ? 1 : -1);
      const p = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
      const q = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const shift = { x: (-(q.y - p.y) / length) * offset, y: ((q.x - p.x) / length) * offset };
      for (const point of [p, q]) {
        point.x += shift.x;
        point.y += shift.y;
      }
      routes.set(edge.id, [clip(p, q, a), clip(q, p, b)]);
    });
  }
  return routes;
}

/** Point where the ray from `inside` to `outside` leaves the box. */
function clip(inside, outside, box) {
  const dx = outside.x - inside.x;
  const dy = outside.y - inside.y;
  const tx = dx ? ((dx > 0 ? box.x + box.w : box.x) - inside.x) / dx : Infinity;
  const ty = dy ? ((dy > 0 ? box.y + box.h : box.y) - inside.y) / dy : Infinity;
  const t = Math.min(tx, ty);
  return [inside.x + dx * t, inside.y + dy * t];
}
