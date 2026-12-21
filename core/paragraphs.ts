// Paragraph numbering shared by the interface, exports and the MCP server: non-empty lines, from 1.

export interface Paragraph {
  n: number;
  start: number;
  end: number;
}

const cache = new WeakMap<object, Paragraph[]>();

export function paragraphs(text: string, key?: object): Paragraph[] {
  if (key && cache.has(key)) return cache.get(key)!;
  const out: Paragraph[] = [];
  let i = 0;
  let n = 0;
  while (i <= text.length) {
    const j = text.indexOf('\n', i);
    const end = j < 0 ? text.length : j;
    if (text.slice(i, end).trim()) out.push({ n: ++n, start: i, end });
    if (j < 0) break;
    i = j + 1;
  }
  if (key) cache.set(key, out);
  return out;
}

/** Paragraph number at a position (the paragraph that contains it, or the next one). */
export function paragraphAt(paras: Paragraph[], pos: number): number {
  let lo = 0;
  let hi = paras.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (paras[m].end < pos) lo = m + 1;
    else hi = m;
  }
  return paras[lo]?.n ?? 1;
}
