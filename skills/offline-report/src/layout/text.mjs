/**
 * Font metrics for a generic system sans. Layout runs in Node, where no font
 * can be measured, so widths come from a per-character table that errs slightly
 * wide. That keeps builds deterministic and labels inside their boxes on
 * Segoe UI, San Francisco, Inter and Roboto alike.
 */
const WIDTHS = {};
const assign = (characters, width) => [...characters].forEach((ch) => (WIDTHS[ch] = width));
assign("ijl.,:;'|!I", 0.28);
assign('ftr()[]{}/\\ -"`', 0.38);
assign('abcdeghknopqsuvxyz', 0.57);
assign('0123456789$#?+=<>~_^*', 0.62);
assign('ABCDEFGHJKLNOPQRSTUVXYZ&', 0.69);
assign('mwMW@%', 0.89);
const FALLBACK = 0.62;
const WIDE = 1.02; // CJK, emoji, arrows

export function textWidth(text, size, { bold = false, mono = false } = {}) {
  let total = 0;
  for (const ch of text) {
    const wide = ch.codePointAt(0) > 0x2e7f;
    total += mono ? (wide ? 1.2 : 0.605) : (WIDTHS[ch] ?? (wide ? WIDE : FALLBACK));
  }
  return total * size * (bold ? 1.06 : 1);
}

/** Greedy wrap; the last permitted line is truncated with an ellipsis. */
export function wrapText(text, size, maxWidth, maxLines, style) {
  const fits = (candidate) => textWidth(candidate, size, style) <= maxWidth;
  // Long identifiers may break after separators.
  const tokens = text.split(/(\s+)/).flatMap((word) => (fits(word) ? [word] : word.split(/(?<=[-_./:@])/)));
  const lines = [''];
  for (const token of tokens) {
    const line = lines.at(-1);
    if (!line.trim() || fits(line + token.trimEnd())) lines[lines.length - 1] = (line + token).replace(/^\s+/, '');
    else if (token.trim()) lines.push(token);
  }
  const wrapped = lines.map((line) => line.trim()).filter(Boolean);
  const kept = wrapped.slice(0, maxLines);
  if (wrapped.length > maxLines) kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
  return kept.map((line) => {
    if (fits(line)) return line;
    let cut = line.replace(/…$/, '');
    while (cut.length > 1 && !fits(`${cut}…`)) cut = cut.slice(0, -1);
    return `${cut.trimEnd()}…`;
  });
}

export const widestLine = (lines, size, style) => Math.max(0, ...lines.map((line) => textWidth(line, size, style)));
