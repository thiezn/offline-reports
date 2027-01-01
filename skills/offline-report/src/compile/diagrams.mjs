import { suggest } from '../diagnostics.mjs';
import { layoutGraph } from '../layout/graph.mjs';
import { layoutSequence } from '../layout/sequence.mjs';
import { idTargets } from './context.mjs';

export function compileGraph(spec, ctx) {
  const before = ctx.diagnostics.errors.length;
  const groupIds = new Set(spec.groups.map((group) => group.id));
  const nodeIds = new Set(spec.nodes.map((node) => node.id));

  const pairs = new Map();
  spec.edges.forEach((edge, i) => {
    if (edge.id) return;
    edge.id = `${edge.from}-${edge.to}`;
    if (pairs.has(edge.id)) ctx.error(`/edges/${i}`, `a second edge from "${edge.from}" to "${edge.to}" needs an explicit "id"`);
    pairs.set(edge.id, i);
  });
  const edgeById = new Map(spec.edges.map((edge) => [edge.id, edge]));
  ctx.uniqueIds([
    ...spec.groups.map((group, i) => [group.id, `/groups/${i}/id`]),
    ...spec.nodes.map((node, i) => [node.id, `/nodes/${i}/id`]),
    ...spec.edges.map((edge, i) => [edge.id, `/edges/${i}`]),
  ]);

  const groupById = new Map(spec.groups.map((group) => [group.id, group]));
  const needGroup = (id, pointer) => {
    if (id !== undefined && !groupIds.has(id)) ctx.error(pointer, `unknown group "${id}".${suggest(id, groupIds)}`);
  };
  spec.groups.forEach((group, i) => {
    needGroup(group.parent, `/groups/${i}/parent`);
    const seen = new Set([group.id]);
    for (let parent = group.parent; parent !== undefined; parent = groupById.get(parent)?.parent) {
      if (seen.has(parent)) {
        ctx.error(`/groups/${i}/parent`, `group "${group.id}" is nested inside itself`);
        break;
      }
      seen.add(parent);
    }
    const populated = spec.nodes.some((node) => node.group === group.id) || spec.groups.some((other) => other.parent === group.id);
    if (!populated) ctx.error(`/groups/${i}`, `group "${group.id}" is empty; give at least one node "group": "${group.id}"`);
  });
  spec.nodes.forEach((node, i) => needGroup(node.group, `/nodes/${i}/group`));
  spec.edges.forEach((edge, i) => {
    for (const end of ['from', 'to']) {
      if (!nodeIds.has(edge[end]) && !groupIds.has(edge[end])) {
        ctx.error(`/edges/${i}/${end}`, `unknown node or group "${edge[end]}".${suggest(edge[end], [...nodeIds, ...groupIds])}`);
      }
    }
  });
  if (spec.layout.type === 'manual') {
    spec.nodes.forEach((node, i) => {
      if (!node.at) ctx.error(`/nodes/${i}`, 'the manual layout needs "at": [column, row] on every node');
    });
  } else {
    spec.nodes.forEach((node, i) => {
      if (node.at) ctx.error(`/nodes/${i}/at`, '"at" only works with "layout": {"type": "manual"}; use "rank" to nudge a layered layout');
    });
  }
  if (spec.layout.type === 'force' && spec.groups.length) ctx.error('/groups', 'the force layout does not support groups; use "layered"');

  const descendants = (id) => [
    id,
    ...spec.nodes.filter((node) => node.group === id).map((node) => node.id),
    ...spec.groups.filter((group) => group.parent === id).flatMap((group) => descendants(group.id)),
  ];
  const targets = {
    expand: (id) => {
      if (edgeById.has(id)) return [id, edgeById.get(id).from, edgeById.get(id).to];
      if (groupIds.has(id)) return descendants(id);
      return nodeIds.has(id) ? [id] : null;
    },
    names: () => [...nodeIds, ...edgeById.keys(), ...groupIds],
  };
  // A reference to something missing would only derail the layout.
  if (ctx.diagnostics.errors.length > before) return { model: null, targets, checkSet: () => undefined };

  /** Validates state changes; also called for playthroughs that stage this graph. */
  const checkSet = (set, pointer, report = ctx) => {
    for (const id of Object.keys(set ?? {})) {
      if (!nodeIds.has(id) && !edgeById.has(id)) report.error(`${pointer}/${id}`, `unknown node or edge "${id}".${suggest(id, [...nodeIds, ...edgeById.keys()])}`);
      if (edgeById.has(id) && (set[id].sublabel !== undefined || set[id].badge !== undefined)) report.error(`${pointer}/${id}`, 'edges have no "sublabel" or "badge"');
      if (edgeById.has(id) && set[id].label !== undefined && !edgeById.get(id).label) {
        report.error(`${pointer}/${id}/label`, `edge "${id}" has no label to replace; give it an initial "label" so that space is reserved`);
      }
    }
  };

  spec.steps?.forEach((step, i) => checkSet(step.set, `/steps/${i}/set`));
  if (ctx.diagnostics.errors.length > before) return { model: null, targets, checkSet };
  const layout = layoutGraph(spec, [(spec.steps ?? []).map((step) => step.set), ...ctx.stateChanges(spec.id)]);
  if (spec.layout.type === 'manual') {
    const boxes = Object.entries(layout.nodes);
    boxes.forEach(([a, p], i) => boxes.slice(i + 1).forEach(([b, q]) => {
      if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) ctx.warn('/nodes', `nodes "${a}" and "${b}" overlap; move their "at" positions apart`);
    }));
  }

  const describe = (item, pointer, kind) => ({
    html: ctx.markdown(item.description, `${pointer}/description`),
    payloads: ctx.payloads(item.payloads, `${pointer}/payloads`),
    kind,
  });
  const model = {
    width: layout.width,
    height: layout.height,
    groups: spec.groups.map((group, i) => ({
      id: group.id, label: group.label, icon: group.kind, parent: group.parent, status: group.status,
      ...layout.groups[group.id], ...describe(group, `/groups/${i}`, 'group'),
    })),
    nodes: spec.nodes.map((node, i) => ({
      id: node.id, label: node.label, sublabel: node.sublabel, icon: node.kind, status: node.status, badge: node.badge,
      ...layout.nodes[node.id], ...describe(node, `/nodes/${i}`, 'node'),
    })),
    edges: spec.edges.map((edge, i) => {
      const { label, points } = layout.edges[edge.id];
      return {
        id: edge.id, from: edge.from, to: edge.to, text: edge.label, style: edge.style, arrow: edge.arrow, status: edge.status,
        points, label, ...describe(edge, `/edges/${i}`, 'edge'),
      };
    }),
  };
  if (spec.steps) {
    model.steps = ctx.steps(spec.steps, targets).map((step, i) => ({ ...step, set: spec.steps[i].set }));
  }
  return { model, targets, checkSet };
}

export function compileSequence(spec, ctx) {
  const before = ctx.diagnostics.errors.length;
  const actorIds = new Set(spec.actors.map((actor) => actor.id));
  const entries = spec.actors.map((actor, i) => [actor.id, `/actors/${i}/id`]);
  const messages = [];
  const checkActor = (id, pointer) => {
    if (!actorIds.has(id)) ctx.error(pointer, `unknown actor "${id}".${suggest(id, actorIds)}`);
  };
  (function walk(items, pointer, fragment) {
    items.forEach((item, i) => {
      const at = `${pointer}/${i}`;
      if (item.id) entries.push([item.id, `${at}/id`]);
      if (item.type === 'message') {
        checkActor(item.from, `${at}/from`);
        checkActor(item.to, `${at}/to`);
        messages.push({ item, pointer: at });
      } else if (item.type === 'note') item.over.forEach((id, k) => checkActor(id, `${at}/over/${k}`));
      else if (item.type === 'state') checkActor(item.actor, `${at}/actor`);
      else if (item.type === 'else' && !fragment) ctx.error(at, '"else" is only allowed inside a fragment');
      else if (item.type === 'fragment') walk(item.items, `${at}/items`, item);
    });
  })(spec.items, '/items', null);
  const ids = ctx.uniqueIds(entries);
  const targets = idTargets(ids);
  if (ctx.diagnostics.errors.length > before) return { model: null, targets };

  const labels = new Map(spec.actors.map((actor) => [actor.id, actor.label]));
  const layout = layoutSequence(spec);
  const model = {
    ...layout,
    actors: layout.actors.map((actor, i) => ({ ...actor, icon: spec.actors[i].kind, status: spec.actors[i].status })),
    steps: spec.steps
      ? ctx.steps(spec.steps, targets)
      : messages.map(({ item, pointer }) => ({
        title: item.label,
        meta: [item.from === item.to ? labels.get(item.from) : `${labels.get(item.from)} → ${labels.get(item.to)}`, item.time].filter(Boolean).join(' · '),
        html: ctx.markdown(item.description, `${pointer}/description`),
        focus: [item.id],
        payloads: ctx.payloads(item.payloads, `${pointer}/payloads`),
        status: item.status,
      })),
  };
  if (spec.steps) {
    messages.forEach(({ item, pointer }) => {
      if (item.payloads.length || item.description) ctx.warn(pointer, 'message "description" and "payloads" are ignored when the block defines its own "steps"');
    });
  }
  return { model, targets };
}
