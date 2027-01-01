import { suggest } from '../diagnostics.mjs';
import { STATUSES, BLOCK_SCHEMAS } from '../schema/blocks.mjs';
import { validate } from '../schema/validator.mjs';
import { formatValue, isNumericFormat, parseTime } from '../shared/format.mjs';
import { walkPath } from '../shared/pointer.mjs';
import { idTargets } from './context.mjs';

const fieldPath = (field) => field.split('.');
const fieldsOf = (rows) => [...new Set(rows.slice(0, 50).flatMap((row) => Object.keys(row)))];
const hasField = (rows, field) => rows.some((row) => walkPath(row, fieldPath(field)) !== undefined);
export const sentenceCase = (name) => {
  const words = name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function requireField(ctx, rows, field, pointer) {
  if (!rows.length || hasField(rows, field)) return true;
  ctx.error(pointer, `no row has a field "${field}".${suggest(field, fieldsOf(rows))}`);
  return false;
}

/* ------------------------------------------------------------------ chart */

export function compileChart(spec, ctx) {
  const data = ctx.rows(spec.data, '/data');
  if (!data || data.broken) return { model: null, targets: idTargets(new Set()) };
  const { rows, source } = data;
  if (!rows.length) ctx.error('/data', 'the dataset has no rows to draw');
  return spec.type === 'pie' ? compilePie(spec, ctx, rows, source) : compileCartesian(spec, ctx, rows, source);
}

const PIE_ONLY = ['label', 'value'];
const CARTESIAN_ONLY = ['x', 'xLabel', 'series', 'axes'];

function compilePie(spec, ctx, rows, source) {
  for (const name of CARTESIAN_ONLY) if (spec[name] !== undefined) ctx.error(`/${name}`, `a pie chart does not use "${name}"; it needs "label" and "value"`);
  const missing = PIE_ONLY.filter((name) => spec[name] === undefined);
  for (const name of missing) ctx.error('', `a pie chart needs "${name}"`);
  const labels = new Set();
  if (!missing.length && requireField(ctx, rows, spec.label, '/label') && requireField(ctx, rows, spec.value, '/value')) {
    rows.forEach((row) => {
      const label = String(walkPath(row, fieldPath(spec.label)));
      const value = walkPath(row, fieldPath(spec.value));
      if (labels.has(label)) ctx.error('/label', `slice "${label}" appears twice; aggregate the rows first`);
      labels.add(label);
      if (typeof value !== 'number' || value < 0) ctx.error('/value', `slice "${label}" has value ${JSON.stringify(value)}; expected a number of zero or more`);
    });
    if (!rows.some((row) => walkPath(row, fieldPath(spec.value)) > 0)) ctx.error('/value', 'all slices are zero');
  }
  const targets = {
    expand: (target) => (target.startsWith('x:') && labels.has(target.slice(2)) ? [target] : null),
    names: () => [...labels].map((label) => `x:${label}`),
  };
  return {
    targets,
    model: {
      type: 'pie', source, label: spec.label, value: spec.value, format: spec.valueFormat ?? 'number',
      donut: spec.donut, maxSlices: spec.maxSlices, height: spec.height, steps: spec.steps && ctx.steps(spec.steps, targets),
    },
  };
}

function compileCartesian(spec, ctx, rows, source) {
  for (const name of PIE_ONLY) if (spec[name] !== undefined) ctx.error(`/${name}`, `"${name}" is only used by pie charts`);
  if (spec.x === undefined || !spec.series) {
    ctx.error('', `a ${spec.type} chart needs "x" and "series"`);
    return { model: null, targets: idTargets(new Set()) };
  }
  const xValues = [];
  if (requireField(ctx, rows, spec.x, '/x')) {
    const seen = new Set();
    rows.forEach((row, i) => {
      const value = walkPath(row, fieldPath(spec.x));
      if (value === undefined || value === null) ctx.error('/x', `row ${i} has no value for "${spec.x}"`);
      else if (seen.has(String(value))) ctx.error('/x', `"${value}" appears in several rows; each x value needs exactly one row`);
      if (spec.xType === 'time' && Number.isNaN(parseTime(value))) ctx.error('/x', `"${value}" is not an ISO 8601 time`);
      if (spec.xType === 'linear' && typeof value !== 'number') ctx.error('/x', `"${value}" is not a number, as xType "linear" requires`);
      seen.add(String(value));
      xValues.push(String(value));
    });
    if (spec.xType !== 'category') {
      const numeric = rows.map((row) => (spec.xType === 'time' ? parseTime(walkPath(row, fieldPath(spec.x))) : walkPath(row, fieldPath(spec.x))));
      if (numeric.some((value, i) => i && value < numeric[i - 1])) ctx.error('/x', `rows must be sorted by "${spec.x}" for xType "${spec.xType}"`);
    }
  }

  const slots = new Set();
  const series = spec.series.map((entry, i) => {
    const pointer = `/series/${i}`;
    const type = entry.type ?? (spec.type === 'combo' ? undefined : spec.type);
    if (!type) ctx.error(pointer, 'every series of a combo chart needs "type": "bar" or "line"');
    else if (spec.type !== 'combo' && type !== spec.type) ctx.error(`${pointer}/type`, `a ${spec.type} chart only has ${spec.type} series; use "type": "combo" to mix`);
    if (type === 'bar') {
      for (const name of ['band', 'area', 'dashed']) if (entry[name]) ctx.error(`${pointer}/${name}`, `"${name}" only applies to lines`);
      if (spec.xType !== 'category') ctx.error('/xType', 'bars need "xType": "category"');
    } else if (entry.stack) ctx.error(`${pointer}/stack`, '"stack" only applies to bars');
    for (const [field, at] of [[entry.field, `${pointer}/field`], ...(entry.band ?? []).map((name, k) => [name, `${pointer}/band/${k}`])]) {
      if (!requireField(ctx, rows, field, at)) continue;
      const bad = rows.map((row) => walkPath(row, fieldPath(field))).find((value) => value !== undefined && value !== null && typeof value !== 'number');
      if (bad !== undefined) ctx.error(at, `"${field}" holds ${JSON.stringify(bad)}; expected numbers or null`);
    }
    const color = entry.color ?? i + 1;
    if (slots.has(color)) ctx.warn(`${pointer}/color`, `palette slot ${color} is used by two series`);
    slots.add(color);
    return {
      id: entry.id ?? entry.field, field: entry.field, label: entry.label ?? sentenceCase(entry.field), type, axis: entry.axis, color,
      area: entry.area, opacity: entry.opacity, band: entry.band, dashed: entry.dashed, stack: entry.stack,
      format: entry.format ?? spec.axes?.[entry.axis]?.format ?? 'number',
    };
  });
  const seriesIds = ctx.uniqueIds(series.map((entry, i) => [entry.id, `/series/${i}`]));
  if (spec.horizontal && (spec.type !== 'bar' || series.some((entry) => entry.axis === 'right'))) {
    ctx.error('/horizontal', '"horizontal" needs a bar chart with a single axis');
  }
  if (spec.axes?.right && !series.some((entry) => entry.axis === 'right')) ctx.error('/axes/right', 'no series uses "axis": "right"');

  spec.annotations.forEach((annotation, i) => {
    if ((annotation.x === undefined) === (annotation.y === undefined)) ctx.error(`/annotations/${i}`, 'give exactly one of "x" and "y"');
    if (annotation.x !== undefined && !xValues.includes(String(annotation.x))) ctx.error(`/annotations/${i}/x`, `"${annotation.x}" is not an x value in the data.${suggest(annotation.x, xValues)}`);
    if (annotation.y !== undefined && annotation.axis === 'right' && !series.some((entry) => entry.axis === 'right')) ctx.error(`/annotations/${i}/axis`, 'no series uses the right axis');
  });

  const annotationNames = spec.annotations.filter((entry) => entry.y !== undefined).map((entry) => `y:${entry.label}`);
  const targets = {
    expand(target) {
      if (annotationNames.includes(target)) return [target];
      if (target.startsWith('series:')) return seriesIds.has(target.slice(7)) ? [target] : null;
      if (target.startsWith('x:')) {
        const text = target.slice(2);
        if (xValues.includes(text)) return [target];
        const [from, to] = text.split('..');
        const [low, high] = [xValues.indexOf(from), xValues.indexOf(to)];
        return low >= 0 && high >= low ? xValues.slice(low, high + 1).map((value) => `x:${value}`) : null;
      }
      const at = target.indexOf('@');
      return at > 0 && seriesIds.has(target.slice(0, at)) && xValues.includes(target.slice(at + 1)) ? [target] : null;
    },
    names: () => [...[...seriesIds].map((id) => `series:${id}`), ...xValues.slice(0, 12).map((value) => `x:${value}`), ...annotationNames],
  };
  return {
    targets,
    model: {
      type: spec.type, source, x: spec.x, xType: spec.xType, xLabel: spec.xLabel,
      xFormat: spec.xFormat ?? (spec.xType === 'linear' ? 'number' : 'text'), series, axes: spec.axes ?? {}, horizontal: spec.horizontal,
      annotations: spec.annotations, height: spec.height, steps: spec.steps && ctx.steps(spec.steps, targets),
    },
  };
}

/* ------------------------------------------------------------------ table */

export function compileTable(spec, ctx) {
  const data = ctx.rows(spec.data, '/data');
  if (!data || data.broken) return { model: null, targets: idTargets(new Set()) };
  const { rows, source, dataset } = data;
  const specified = spec.columns ?? fieldsOf(rows).map((field) => ({ field, type: 'text', wrap: false, hidden: false }));
  if (!specified.length) ctx.error('/data', 'the dataset has no rows, so "columns" must be listed');

  const columns = specified.map((column, i) => {
    const pointer = `/columns/${i}`;
    requireField(ctx, rows, column.field, `${pointer}/field`);
    const values = rows.map((row) => walkPath(row, fieldPath(column.field)));
    const numeric = values.some((value) => typeof value === 'number') && values.every((value) => typeof value === 'number' || value === null || value === undefined);
    if (column.type === 'bar' && rows.length && !numeric) ctx.error(`${pointer}/type`, `a "bar" column needs numbers in "${column.field}"`);
    if (column.statuses && column.type !== 'badge') ctx.error(`${pointer}/statuses`, '"statuses" needs "type": "badge"');
    const format = column.format ?? (numeric ? 'number' : 'text');
    return {
      field: column.field, label: column.label ?? sentenceCase(column.field), type: column.type, format,
      align: column.align ?? (column.type !== 'bar' && (numeric || isNumericFormat(format)) ? 'right' : 'left'),
      width: column.width, wrap: column.wrap, hidden: column.hidden, statuses: column.statuses, max: column.max,
    };
  });
  ctx.uniqueIds(columns.map((column, i) => [column.field, `/columns/${i}/field`]));
  if (columns.length && columns.every((column) => column.hidden)) ctx.error('/columns', 'at least one column must be visible');
  if (spec.sort && !columns.some((column) => column.field === spec.sort.field)) {
    ctx.error('/sort/field', `"${spec.sort.field}" is not a column.${suggest(spec.sort.field, columns.map((column) => column.field))}`);
  }

  const rowKey = spec.rowKey ?? (hasField(rows, dataset.key) ? dataset.key : undefined);
  if (spec.rowKey) requireField(ctx, rows, spec.rowKey, '/rowKey');
  const keys = rowKey ? rows.map((row) => String(walkPath(row, fieldPath(rowKey)))) : [];
  if (spec.steps && !rowKey) ctx.error('/steps', 'focusing rows needs "rowKey"');
  if (spec.steps && new Set(keys).size < keys.length) ctx.error('/rowKey', `"${rowKey}" is not unique`);

  let details;
  if (spec.detail) {
    spec.detail.forEach((entry, i) => requireField(ctx, rows, entry.field, `/detail/${i}/field`));
    details = rows.map((row) => spec.detail.flatMap((entry, i) => {
      const value = walkPath(row, fieldPath(entry.field));
      if (value === undefined || value === null || value === '') return [];
      const title = entry.title ?? sentenceCase(entry.field);
      if (entry.isRef) return ctx.payloads([{ ref: String(value), title: entry.title, lang: entry.lang }].map(dropUndefined), `/detail/${i}/field`);
      return [{ title, lang: entry.lang ?? (typeof value === 'object' ? 'json' : 'text'), row: fieldPath(entry.field) }];
    }));
  }
  const targets = idTargets(new Set(keys));
  return {
    targets,
    model: {
      source, columns, rowKey, sort: spec.sort, pageSize: spec.pageSize, details, name: spec.id,
      steps: spec.steps && ctx.steps(spec.steps, targets),
    },
  };
}
const dropUndefined = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/* ------------------------------------------------------------------- tree */

export function compileTree(spec, ctx) {
  const empty = { model: null, targets: idTargets(new Set()) };
  if ((spec.nodes === undefined) === (spec.data === undefined)) {
    ctx.error('', 'a tree needs either "nodes", or "data" with "path"');
    return empty;
  }
  let roots;
  if (spec.nodes) {
    for (const name of ['path', 'statusField', 'descriptionField']) if (spec[name]) ctx.error(`/${name}`, `"${name}" only applies together with "data"`);
    roots = spec.nodes.map((node, i) => fromSpec(node, '', `/nodes/${i}`, ctx));
  } else {
    if (!spec.path) {
      ctx.error('', 'a tree built from "data" needs "path"');
      return empty;
    }
    const resolved = ctx.attempt('/data', () => ctx.datasets.rows(spec.data));
    if (!resolved || resolved.broken) return empty;
    const fields = [['path', spec.path], ['statusField', spec.statusField], ['descriptionField', spec.descriptionField]].filter(([, field]) => field);
    if (!fields.map(([name, field]) => requireField(ctx, resolved.value, field, `/${name}`)).every(Boolean)) return empty;
    roots = fromRows(resolved.value, spec, ctx);
  }

  const nodes = [];
  (function walk(list, pointer) {
    list.forEach((node, i) => {
      nodes.push([node.id, node.pointer ?? pointer]);
      walk(node.children ?? [], `${pointer}/${i}`);
    });
  })(roots, spec.nodes ? '/nodes' : '/data');
  const ids = ctx.uniqueIds(nodes);
  spec.metrics.forEach((metric, i) => {
    roots.forEach((root) => summarise(root, metric));
    if (!nodes.length || metric.aggregate === 'count') return;
    const present = (list) => list.some((node) => node.metrics[metric.field] !== undefined || present(node.children ?? []));
    if (!present(roots)) ctx.error(`/metrics/${i}/field`, `no node has a numeric "${metric.field}"`);
  });
  const strip = (list) => list.map(({ pointer, children, ...node }) => ({ ...node, ...(children ? { children: strip(children) } : {}) }));
  const targets = idTargets(ids);
  return {
    targets,
    model: {
      nodes: strip(roots), expand: spec.expand,
      metrics: spec.metrics.map(({ field, label, format, bar, aggregate }) => ({ field, label, format: format ?? 'number', bar, aggregate })),
      steps: spec.steps && ctx.steps(spec.steps, targets),
    },
  };
}

function fromSpec(node, parentPath, pointer, ctx) {
  const path = parentPath ? `${parentPath}/${node.name}` : node.name;
  return {
    id: node.id ?? path, name: node.name, icon: node.kind ?? (node.children ? 'folder' : 'file'), tag: node.tag, status: node.status,
    html: ctx.markdown(node.description, `${pointer}/description`), payloads: ctx.payloads(node.payloads, `${pointer}/payloads`),
    metrics: { ...node.metrics }, pointer,
    ...(node.children ? { children: node.children.map((child, i) => fromSpec(child, path, `${pointer}/children/${i}`, ctx)) } : {}),
  };
}

function fromRows(rows, spec, ctx) {
  const roots = [];
  const folders = new Map();
  const folder = (parts) => {
    if (!parts.length) return roots;
    const path = parts.join('/');
    if (!folders.has(path)) {
      const node = { id: path, name: parts.at(-1), icon: 'folder', metrics: {}, children: [] };
      folder(parts.slice(0, -1)).push(node);
      folders.set(path, node);
    }
    return folders.get(path).children;
  };
  rows.forEach((row, i) => {
    const parts = String(walkPath(row, fieldPath(spec.path)) ?? '').split('/').filter(Boolean);
    if (!parts.length) return ctx.error('/path', `row ${i} has an empty path`);
    const status = spec.statusField ? walkPath(row, fieldPath(spec.statusField)) ?? undefined : undefined;
    if (status !== undefined && !STATUSES.includes(status)) ctx.error('/statusField', `"${status}" is not a status; expected ${STATUSES.join(', ')}`);
    const metrics = {};
    for (const { field } of spec.metrics) {
      const value = walkPath(row, fieldPath(field));
      if (typeof value === 'number') metrics[field] = value;
    }
    const description = spec.descriptionField && walkPath(row, fieldPath(spec.descriptionField));
    folder(parts.slice(0, -1)).push({
      id: parts.join('/'), name: parts.at(-1), icon: 'file', status, metrics, html: description ? ctx.markdown(String(description), '/descriptionField') : '',
    });
  });
  const sort = (list) => {
    list.sort((a, b) => Number(!a.children) - Number(!b.children) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    list.forEach((node) => node.children && sort(node.children));
  };
  sort(roots);
  return roots;
}

/** Fills in folder metrics from their leaves and returns the leaf values. */
function summarise(node, { field, aggregate }) {
  if (!node.children) {
    if (aggregate === 'count') node.metrics[field] = 1;
    return node.metrics[field] === undefined ? [] : [node.metrics[field]];
  }
  const values = node.children.flatMap((child) => summarise(child, { field, aggregate }));
  if (node.metrics[field] !== undefined || aggregate === 'none' || !values.length) return values;
  const sum = values.reduce((a, b) => a + b, 0);
  node.metrics[field] = aggregate === 'avg' ? sum / values.length : aggregate === 'max' ? Math.max(...values) : aggregate === 'min' ? Math.min(...values) : sum;
  return values;
}

/* --------------------------------------------------------- timeline, stats */

export function compileTimeline(spec, ctx) {
  const empty = { model: null, targets: idTargets(new Set()) };
  if ((spec.events === undefined) === (spec.data === undefined)) {
    ctx.error('', 'a timeline needs either "events" or "data"');
    return empty;
  }
  let { events } = spec;
  const pointer = (i) => (spec.data ? '/data' : `/events/${i}`);
  if (spec.data) {
    const resolved = ctx.attempt('/data', () => ctx.datasets.rows(spec.data));
    if (!resolved || resolved.broken) return empty;
    // CSV cells may be null; treat those as absent, then hold rows to the same schema as inline events.
    events = resolved.value.map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)));
    const problems = validate({ type: 'object', properties: { events: BLOCK_SCHEMAS.timeline.properties.events }, $defs: BLOCK_SCHEMAS.timeline.$defs }, { events });
    problems.forEach((problem) => ctx.error('/data', `${spec.data}${problem.path.replace('/events', '')}: ${problem.message}`));
    if (problems.length) return empty;
  }
  ctx.uniqueIds(events.map((event, i) => [event.id, `${pointer(i)}${spec.data ? '' : '/id'}`]));
  let previous = -Infinity;
  const compiled = events.map((event, i) => {
    const at = parseTime(event.time);
    if (Number.isNaN(at)) ctx.error(spec.data ? '/data' : `/events/${i}/time`, `"${event.time}" is not an ISO 8601 time`);
    if (at < previous) ctx.error(pointer(i), `event "${event.id}" is earlier than the event before it`);
    const gap = Number.isFinite(previous) ? at - previous : null;
    previous = at;
    const hasClock = /[T ]\d/.test(event.time);
    const digits = /\.(\d{1,3})/.exec(event.time)?.[1].length;
    return {
      id: event.id, date: formatValue(at, 'date'), clock: hasClock ? formatValue(at, digits ? `time:${digits}` : 'time') : '',
      gap: gap ? `+${formatValue(gap, 'ms')}` : '', title: event.title, phase: event.phase, tag: event.tag, status: event.status,
      html: ctx.markdown(event.description, spec.data ? '/data' : `/events/${i}/description`),
      payloads: ctx.payloads(event.payloads, spec.data ? '/data' : `/events/${i}/payloads`),
    };
  });
  const targets = idTargets(new Set(events.map((event) => event.id)));
  return {
    targets,
    model: {
      events: compiled,
      steps: spec.steps ? ctx.steps(spec.steps, targets) : compiled.map((event) => ({
        title: event.title, meta: [`${event.date} ${event.clock}`.trim() + (event.clock ? ' UTC' : ''), event.tag].filter(Boolean).join(' · '),
        html: event.html, focus: [event.id], payloads: event.payloads, status: event.status,
      })),
    },
  };
}

export function compileStats(spec, ctx) {
  const items = spec.items.map((item, i) => {
    let { value } = item;
    if (typeof value === 'string' && value.startsWith('=')) {
      value = ctx.attempt(`/items/${i}/value`, () => ctx.datasets.evaluate(value.slice(1), { formatted: false })) ?? '–';
    }
    return {
      id: item.id, label: item.label, value: formatValue(value, item.format ?? (typeof value === 'number' ? 'number' : 'text')),
      note: item.note, delta: item.delta, trend: item.trend, status: item.status,
    };
  });
  const targets = idTargets(ctx.uniqueIds(spec.items.map((item, i) => [item.id, `/items/${i}/id`])));
  return { targets, model: { items, steps: spec.steps && ctx.steps(spec.steps, targets) } };
}

export const compilePayload = (spec, ctx) => ({ targets: null, model: { items: ctx.payloads(spec.items, '/items') } });
