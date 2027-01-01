import { suggest } from '../diagnostics.mjs';
import { escapePointer, locate, lineAt } from '../json-source.mjs';
import { languageName } from '../shared/highlight.mjs';

/**
 * Everything a block compiler needs: reporting against the exact source line,
 * rendering Markdown fields, and resolving data references.
 */
export class BlockContext {
  constructor({ id, type, line, text, positions, datasets, diagnostics, renderMarkdown, embed, stateChanges }) {
    Object.assign(this, { id, type, line, text, positions, datasets, diagnostics, renderMarkdown, embed, stateChanges });
  }

  where(pointer = '') {
    return { line: this.line + 1 + lineAt(this.text, locate(this.positions, pointer)), block: this.id, path: pointer || undefined };
  }
  error(pointer, message) {
    this.diagnostics.error(message, this.where(pointer));
  }
  warn(pointer, message) {
    this.diagnostics.warn(message, this.where(pointer));
  }
  attempt(pointer, action) {
    try {
      return action();
    } catch (error) {
      this.error(pointer, error.message);
      return undefined;
    }
  }

  markdown(text, pointer) {
    return text ? this.renderMarkdown(text, this.where(pointer)) : '';
  }

  /** Array of row objects, embedded so that the browser can read it by path. */
  rows(ref, pointer) {
    const resolved = this.attempt(pointer, () => this.datasets.rows(ref));
    if (!resolved) return null;
    this.embed(resolved.dataset.id);
    return { rows: resolved.value, dataset: resolved.dataset, source: { ds: resolved.dataset.id, path: resolved.path }, broken: resolved.broken };
  }

  payloads(list, pointer) {
    return (list ?? []).map((spec, i) => this.payload(spec, `${pointer}/${i}`)).filter(Boolean);
  }

  payload(spec, pointer) {
    const given = typeof spec === 'string' ? { ref: spec } : spec;
    if ((given.ref === undefined) === (given.text === undefined)) {
      this.error(pointer, 'a payload needs exactly one of "ref" and "text"');
      return null;
    }
    const extras = given.lines ? { lines: given.lines } : {};
    if (given.text !== undefined) return { title: given.title ?? 'Snippet', lang: given.lang ?? 'text', text: given.text, ...extras };
    const resolved = this.attempt(pointer, () => this.datasets.resolve(given.ref));
    if (!resolved || resolved.broken) return null;
    const { dataset, path, value } = resolved;
    this.embed(dataset.id);
    if (dataset.format === 'snippets') {
      if (path.length === 0) {
        this.error(pointer, `"${given.ref}" is a set of snippets; name one, for example "${dataset.id}#${Object.keys(value)[0]}"`);
        return null;
      }
      const snippet = dataset.value[path[0]];
      const lineCount = snippet.text.split('\n').length;
      this.checkLines(given.lines, lineCount, pointer);
      return { title: given.title ?? snippet.title, lang: given.lang ?? snippet.lang, ds: dataset.id, path: [path[0], 'text'], ...extras };
    }
    const structured = typeof value === 'object' && value !== null;
    const text = structured ? JSON.stringify(value, null, 2) : String(value);
    this.checkLines(given.lines, text.split('\n').length, pointer);
    return {
      title: given.title ?? given.ref.slice(given.ref.search(/[#/][^#/]*$/) + 1),
      lang: given.lang ?? (structured ? 'json' : dataset.lang ?? languageName('text')),
      ds: dataset.id, path, ...extras,
    };
  }

  checkLines(lines, count, pointer) {
    if (!lines) return;
    const last = Math.max(...lines.split(/[-,]/).map(Number));
    if (last > count) this.warn(pointer, `"lines" refers to line ${last}, but the payload has ${count} lines`);
  }

  /**
   * @param {object[]} steps
   * @param {(target: string) => string[]|null} expand ids to highlight for a target, or null when unknown
   */
  steps(steps, targets, pointer = '/steps') {
    return steps.map((step, i) => ({
      title: step.title,
      html: this.markdown(step.description, `${pointer}/${i}/description`),
      focus: this.focus(step.focus, targets, `${pointer}/${i}/focus`),
      payloads: this.payloads(step.payloads, `${pointer}/${i}/payloads`),
    }));
  }

  focus(list, targets, pointer) {
    const ids = new Set();
    (list ?? []).forEach((target, i) => {
      const expanded = targets.expand(target);
      if (expanded) expanded.forEach((id) => ids.add(id));
      else this.error(`${pointer}/${i}`, `unknown focus target "${target}".${suggest(target, targets.names())}`);
    });
    return [...ids];
  }

  /** Reports duplicates; `entries` are [id, pointer] pairs. */
  uniqueIds(entries) {
    const seen = new Set();
    for (const [id, pointer] of entries) {
      if (id === undefined) continue;
      if (seen.has(id)) this.error(pointer, `id "${id}" is used more than once in this block`);
      seen.add(id);
    }
    return seen;
  }
}

/** Focus targets backed by a plain set of ids. */
export const idTargets = (ids) => ({ expand: (id) => (ids.has(id) ? [id] : null), names: () => [...ids] });
export { escapePointer };
