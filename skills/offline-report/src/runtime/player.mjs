import { clamp, h, iconButton, iconSvg, observeWidth, statusMark } from './dom.mjs';
import { createChart } from './chart.mjs';
import { createGraph } from './graph.mjs';
import { payloadViewer, REPORT } from './payloads.mjs';
import { createSequence } from './sequence.mjs';
import { createTable } from './table.mjs';
import { createStats, createTimeline } from './timeline.mjs';
import { createTree } from './tree.mjs';

const VIEWS = { graph: createGraph, sequence: createSequence, chart: createChart, table: createTable, tree: createTree, timeline: createTimeline, stats: createStats };
const AUTOPLAY_MS = 4500;
const INSPECTOR_WIDTH = 400;

/** Mounted blocks by id, for deep links. */
export const MOUNTED = new Map();

export function mountBlock(figure) {
  const id = figure.dataset.block;
  if (MOUNTED.has(id)) return;
  const body = figure.querySelector('.block-body');
  const model = REPORT.blocks[id];
  if (model.kind === 'payload') {
    MOUNTED.set(id, {});
    body.append(payloadViewer(model.items));
    return;
  }
  if (model.kind === 'playthrough') {
    const views = new Map(model.stage.map((blockId) => [blockId, { view: VIEWS[REPORT.blocks[blockId].kind](REPORT.blocks[blockId]), model: { ...REPORT.blocks[blockId], title: model.labels[blockId] ?? REPORT.blocks[blockId].title } }]));
    MOUNTED.set(id, createPlayer(figure, body, { id, views, steps: model.steps, layout: model.layout }));
    return;
  }
  const view = VIEWS[model.kind](model);
  const inspectable = model.steps || model.kind === 'graph' || (model.kind === 'tree' && hasDetails(model.nodes));
  if (!inspectable) {
    body.append(view.el);
    MOUNTED.set(id, {});
    return;
  }
  const steps = model.steps?.map((step) => ({ ...step, focus: { [id]: step.focus }, set: step.set && { [id]: step.set } }));
  MOUNTED.set(id, createPlayer(figure, body, { id, views: new Map([[id, { view, model }]]), steps, layout: 'split' }));
}
const hasDetails = (nodes) => nodes.some((node) => node.html || node.payloads?.length || (node.children && hasDetails(node.children)));

/**
 * The one playthrough controller, used by every block type and by stages that
 * combine several. Position -1 is the overview: nothing dimmed, steps listed.
 */
function createPlayer(figure, body, { id, views, steps, layout }) {
  let position = -1;
  let timer = null;
  const stacked = layout === 'focus' && views.size > 1;
  let shown = [...views.keys()][0];

  const inspector = h('aside', { class: 'inspector', 'aria-live': 'polite', 'aria-label': 'Details' });
  const panes = new Map([...views].map(([viewId, { view, model }]) => [viewId, h('div', { class: 'pane', 'data-kind': model.kind },
    views.size > 1 && !stacked && model.title && h('p', { class: 'pane-title' }, model.title), view.el)]));
  const chips = stacked ? h('div', { class: 'stage-tabs', role: 'group', 'aria-label': 'Diagrams' }, [...views].map(([viewId, { model }]) => h('button', { type: 'button', class: 'viewer-tab', 'data-view': viewId, onclick: () => show(viewId) }, model.title ?? viewId))) : null;
  const stage = h('div', { class: 'stage' }, chips, [...panes.values()]);
  const main = h('div', { class: 'player-main' }, stage, inspector);

  const expand = iconButton('ui-expand', 'Full screen', () => toggleExpanded());
  const bar = steps ? controls() : null;
  const player = h('div', { class: ['player', steps && 'has-steps', steps?.some((step) => step.payloads.length) && 'has-payloads'].filter(Boolean).join(' ') }, bar?.el ?? h('div', { class: 'player-tools' }, expand), main);
  body.append(player);

  function show(viewId) {
    shown = viewId;
    if (!stacked) return;
    for (const [other, pane] of panes) pane.hidden = other !== viewId;
    for (const chip of chips.children) chip.setAttribute('aria-selected', chip.dataset.view === viewId);
    views.get(viewId).view.resize?.();
  }

  function controls() {
    const previous = iconButton('ui-prev', 'Previous step', () => go(position - 1, true));
    const next = iconButton('ui-next', 'Next step', () => go(position + 1, true));
    const play = iconButton('ui-play', 'Play', () => (timer ? stop() : start()), { class: 'icon-button play' });
    const overview = iconButton('ui-list', 'Overview of all steps', () => go(-1, true));
    const dots = steps.map((step, i) => h('button', { type: 'button', class: 'step-dot', title: `${i + 1}. ${step.title}`, 'aria-label': `Step ${i + 1}: ${step.title}`, 'data-status': step.status, onclick: () => go(i, true) }));
    const counter = h('span', { class: 'step-counter' });
    const track = h('div', { class: 'step-track', style: `--steps:${steps.length}` }, dots);
    return {
      el: h('div', { class: 'player-bar', role: 'toolbar', 'aria-label': 'Playthrough' }, h('div', { class: 'player-buttons' }, previous, play, next), counter, track, overview, expand),
      update() {
        previous.disabled = position < 0;
        next.disabled = position >= steps.length - 1;
        overview.disabled = position < 0;
        counter.textContent = position < 0 ? `${steps.length} step${steps.length === 1 ? '' : 's'}` : `${position + 1} / ${steps.length}`;
        play.replaceChildren(iconSvg(timer ? 'ui-pause' : 'ui-play'));
        play.setAttribute('aria-label', timer ? 'Pause' : 'Play');
        play.title = timer ? 'Pause' : 'Play';
        dots.forEach((dot, i) => {
          dot.classList.toggle('is-done', i < position);
          dot.setAttribute('aria-current', i === position ? 'step' : 'false');
        });
      },
    };
  }
  function start() {
    if (position >= steps.length - 1) go(-1);
    timer = setInterval(() => (position >= steps.length - 1 ? stop() : go(position + 1)), AUTOPLAY_MS);
    go(position + 1);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    bar?.update();
  }

  /** @param {boolean} manual true when the reader navigates, which ends autoplay and updates the address */
  function go(index, manual) {
    if (!steps) return;
    position = clamp(index, -1, steps.length - 1);
    if (manual) {
      stop();
      replaceHash(position < 0 ? id : `${id}@${position + 1}`);
    }
    const step = steps[position];
    for (const [viewId, { view }] of views) {
      const past = steps.slice(0, Math.max(0, position)).flatMap((earlier) => earlier.focus[viewId] ?? []);
      if (view.setState) {
        const state = {};
        for (const earlier of steps.slice(0, position + 1)) {
          for (const [target, change] of Object.entries(earlier.set?.[viewId] ?? {})) state[target] = { ...state[target], ...change };
        }
        view.setState(state);
      }
      view.select?.(null);
      if (!step || (step.focus[viewId] && step.focus[viewId].length === 0)) view.focus(null);
      // Blocks that a step leaves out keep quiet on a split stage.
      else if (step.focus[viewId] || !stacked) view.focus(step.focus[viewId] ?? null, past);
      if (!stacked) panes.get(viewId).classList.toggle('is-idle', !!step && views.size > 1 && !step.focus[viewId]);
    }
    if (stacked) {
      const wanted = step ? Object.keys(step.focus) : [...views.keys()];
      show(wanted[0]);
      for (const chip of chips.children) chip.classList.toggle('is-active', !!step && wanted.includes(chip.dataset.view));
    }
    bar.update();
    inspect(step ? stepContent(step) : overviewContent());
  }

  const overviewContent = () => [h('p', { class: 'inspector-kicker' }, 'Walkthrough'), h('ol', { class: 'step-list' }, steps.map((step, i) => h('li', {}, h('button', { type: 'button', onclick: () => go(i, true) },
    h('span', { class: 'step-number' }, i + 1), h('span', {}, step.title, step.meta && h('small', {}, step.meta)), statusMark(step.status)))))];
  const stepContent = (step) => [
    h('div', { class: 'inspector-text' }, h('p', { class: 'inspector-kicker' }, `Step ${position + 1}`, statusMark(step.status)), h('p', { class: 'inspector-title' }, step.title), step.meta && h('p', { class: 'inspector-meta' }, step.meta), h('div', { class: 'prose', html: step.html })),
    step.payloads.length > 0 && payloadViewer(step.payloads),
  ];
  const detailContent = (details, view) => [
    h('div', { class: 'inspector-text' },
      h('div', { class: 'inspector-head' }, h('span', { class: 'inspector-icon' }, iconSvg(details.icon)), h('div', {}, h('p', { class: 'inspector-title' }, details.title), details.meta && h('p', { class: 'inspector-meta' }, details.meta)),
        iconButton('ui-close', 'Close details', () => select(view, null))),
      h('div', { class: 'prose', html: details.html }),
      details.links.length > 0 && h('ul', { class: 'inspector-links' }, details.links.map((link) => h('li', {}, h('button', { type: 'button', onclick: () => select(view, link.id) }, link.text, link.note && h('small', {}, link.note)))))),
    details.payloads.length > 0 && payloadViewer(details.payloads),
  ];
  function inspect(content) {
    const nodes = content?.filter(Boolean) ?? [];
    inspector.hidden = !nodes.length;
    main.classList.toggle('has-inspector', nodes.length > 0);
    inspector.replaceChildren(...nodes);
    inspector.scrollTop = 0;
    inspector.classList.toggle('has-payload', !!inspector.querySelector('.viewer'));
  }

  /** Selecting jumps to the step about that element; without one, it opens the element's details. */
  function select(viewId, target) {
    const { view } = views.get(viewId);
    if (target === null) {
      view.select?.(null);
      if (steps) return inspect(position < 0 ? overviewContent() : stepContent(steps[position]));
      return inspect(null);
    }
    const details = view.details?.(target);
    if (!details && steps) {
      const exact = steps.findIndex((step) => step.focus[viewId]?.includes(target));
      if (exact >= 0) go(exact, true);
      return undefined;
    }
    stop();
    view.select?.(target);
    return inspect(details ? detailContent(details, viewId) : null);
  }
  for (const [viewId, { view }] of views) view.onSelect = (target) => select(viewId, target);

  /* -------------------------------------------------------------- layout */

  const natural = Math.max(...[...views.values()].map(({ view }) => view.naturalWidth ?? 480));
  function arrange(width) {
    // The inspector sits beside the visual only when that leaves the visual readable.
    const room = width - INSPECTOR_WIDTH;
    player.dataset.layout = room >= Math.max(380, Math.min(natural, 1000) * 0.72) ? 'side' : 'below';
  }
  observeWidth(player, arrange);

  function toggleExpanded(force) {
    const on = force ?? !figure.classList.contains('is-expanded');
    figure.classList.toggle('is-expanded', on);
    document.body.classList.toggle('has-expanded', on);
    expand.replaceChildren(iconSvg(on ? 'ui-collapse' : 'ui-expand'));
    expand.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    requestAnimationFrame(() => views.forEach(({ view }) => view.resize?.()));
  }

  figure.addEventListener('keydown', (event) => {
    if (event.target.closest('input, select, textarea, [role="tablist"], pre')) return;
    if (event.key === 'Escape' && figure.classList.contains('is-expanded')) toggleExpanded(false);
    else if (steps && event.key === 'ArrowRight') go(position + 1, true);
    else if (steps && event.key === 'ArrowLeft') go(position - 1, true);
    else return;
    event.preventDefault();
  });

  if (stacked) show(shown);
  if (steps) go(-1);
  else inspect(null);
  return { go: (index) => go(index), stop, steps: steps?.length ?? 0 };
}

export function replaceHash(hash) {
  try {
    history.replaceState(null, '', `#${hash}`);
  } catch {
    // Some browsers refuse this for local files; deep links still work when typed.
  }
}
