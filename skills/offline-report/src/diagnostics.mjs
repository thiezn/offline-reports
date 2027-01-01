/** Collects every problem in one pass, so an author can fix a report in one go. */
export class Diagnostics {
  constructor(file) {
    this.file = file;
    this.items = [];
  }
  error(message, where = {}) {
    this.items.push({ severity: 'error', message, ...where });
  }
  warn(message, where = {}) {
    this.items.push({ severity: 'warning', message, ...where });
  }
  get errors() {
    return this.items.filter((d) => d.severity === 'error');
  }
  get warnings() {
    return this.items.filter((d) => d.severity === 'warning');
  }
  sorted() {
    return [...this.items].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  }
  format() {
    return this.sorted()
      .map((d) => {
        const place = d.line ? `${this.file}:${d.line}` : this.file;
        const context = [d.block && `block "${d.block}"`, d.path && `at ${d.path}`].filter(Boolean).join(' ');
        return `${d.severity}  ${place}  ${context ? `${context}: ` : ''}${d.message}`;
      })
      .join('\n');
  }
}

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const previous = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = previous;
    }
  }
  return row[b.length];
}

/** ` Did you mean "x"?` or a listing of the options; empty when there is nothing useful to say. */
export function suggest(input, options) {
  const names = [...options];
  const needle = String(input).toLowerCase();
  let best = null;
  let bestScore = Infinity;
  for (const name of names) {
    const score = distance(needle, name.toLowerCase());
    if (score < bestScore) [best, bestScore] = [name, score];
  }
  if (best !== null && bestScore <= Math.ceil(needle.length / 3)) return ` Did you mean "${best}"?`;
  if (names.length && names.length <= 24) return ` Available: ${names.join(', ')}.`;
  if (names.length) return ` Available: ${names.slice(0, 20).join(', ')}, … (${names.length} in total).`;
  return '';
}
