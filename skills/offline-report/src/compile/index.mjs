import { suggest } from '../diagnostics.mjs';
import { compileGraph, compileSequence } from './diagrams.mjs';
import { compileChart, compilePayload, compileStats, compileTable, compileTimeline, compileTree } from './data.mjs';

export const COMPILERS = {
  graph: compileGraph, sequence: compileSequence, chart: compileChart, table: compileTable, tree: compileTree,
  timeline: compileTimeline, stats: compileStats, payload: compilePayload,
};

/** Runs after every other block, because it focuses targets inside them. */
export function compilePlaythrough(spec, ctx, compiled) {
  const known = [...compiled].filter(([, entry]) => entry.targets).map(([id]) => id);
  let valid = true;
  spec.stage.forEach((id, i) => {
    if (known.includes(id)) compiled.get(id).staged = true;
    else {
      valid = false;
      ctx.error(`/stage/${i}`, `unknown or unsupported block "${id}".${suggest(id, known)}`);
    }
  });
  if (!valid) return { model: null, targets: null };

  const checkBlock = (id, pointer) => {
    if (spec.stage.includes(id)) return true;
    ctx.error(pointer, `"${id}" is not on the stage.${suggest(id, spec.stage)}`);
    return false;
  };
  for (const id of Object.keys(spec.labels ?? {})) checkBlock(id, `/labels/${id}`);
  const steps = spec.steps.map((step, i) => {
    const focus = {};
    for (const [id, list] of Object.entries(step.focus)) {
      const pointer = `/steps/${i}/focus/${id}`;
      if (checkBlock(id, pointer)) focus[id] = ctx.focus(list, compiled.get(id).targets, pointer);
    }
    if (spec.layout === 'focus' && !Object.keys(step.focus).length) ctx.error(`/steps/${i}/focus`, 'name at least one block, so the reader sees something');
    for (const [id, set] of Object.entries(step.set ?? {})) {
      const pointer = `/steps/${i}/set/${id}`;
      if (!checkBlock(id, pointer)) continue;
      if (compiled.get(id).checkSet) compiled.get(id).checkSet(set, pointer, ctx);
      else ctx.error(pointer, `"set" only works on graphs, and "${id}" is a ${compiled.get(id).type}`);
    }
    return {
      title: step.title, html: ctx.markdown(step.description, `/steps/${i}/description`), focus, set: step.set,
      payloads: ctx.payloads(step.payloads, `/steps/${i}/payloads`),
    };
  });
  return { targets: null, model: { stage: spec.stage, labels: spec.labels ?? {}, layout: spec.layout, steps } };
}
