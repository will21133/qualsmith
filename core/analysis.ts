// Queries on a project: retrieval by code, frequencies, co-occurrence, code × case matrices,
// inter-coder agreement and word frequency. Pure functions.
import { codePath, codeTree, descendants, caseOfDoc, UserError, type Coding, type Project } from './model.ts';

export interface Filter {
  /** Only these coders (user ids). Default: everyone. */
  users?: string[];
  /** Include suggestions that have not been reviewed. Default: no. */
  suggestions?: boolean;
  /** Only these documents. */
  docs?: string[];
  /** Only documents of cases with these attribute values: { variableId: [values] }. */
  attributes?: Record<string, string[]>;
}

export function docsMatching(p: Project, f: Filter = {}): Set<string> {
  let ids = p.documents.map((d) => d.id);
  if (f.docs?.length) ids = ids.filter((d) => f.docs!.includes(d));
  const attrs = Object.entries(f.attributes ?? {}).filter(([, v]) => v.length);
  if (attrs.length)
    ids = ids.filter((d) => {
      const c = caseOfDoc(p, d);
      return !!c && attrs.every(([k, vals]) => vals.includes(c.values[k] ?? ''));
    });
  return new Set(ids);
}

export function codingsMatching(p: Project, f: Filter = {}): Coding[] {
  const docs = docsMatching(p, f);
  const users = f.users?.length ? new Set(f.users) : null;
  return p.codings.filter((k) => docs.has(k.doc) && (!users || users.has(k.user)) && (f.suggestions || k.status === 'confirmed'));
}

/** Merge intervals (sorted, overlapping or touching joined). */
export function union(spans: [number, number][]): [number, number][] {
  const s = spans.slice().sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const total = (spans: [number, number][]) => spans.reduce((s, [a, b]) => s + b - a, 0);
function intersect(x: [number, number][], y: [number, number][]): number {
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < x.length && j < y.length) {
    const lo = Math.max(x[i][0], y[j][0]);
    const hi = Math.min(x[i][1], y[j][1]);
    if (hi > lo) n += hi - lo;
    if (x[i][1] < y[j][1]) i++;
    else j++;
  }
  return n;
}

/**
 * Coded regions per code and document: overlapping codings of a code (by any of the chosen coders) count once.
 * With `withChildren`, a code's regions include those of its subcodes.
 */
export function regions(p: Project, f: Filter = {}, withChildren = false): Map<string, Map<string, [number, number][]>> {
  const raw = new Map<string, Map<string, [number, number][]>>();
  for (const k of codingsMatching(p, f)) {
    const targets = withChildren ? ancestorsAndSelf(p, k.code) : [k.code];
    for (const c of targets) {
      const byDoc = raw.get(c) ?? new Map();
      raw.set(c, byDoc);
      byDoc.set(k.doc, [...(byDoc.get(k.doc) ?? []), [k.start, k.end]]);
    }
  }
  for (const byDoc of raw.values()) for (const [d, s] of byDoc) byDoc.set(d, union(s));
  return raw;
}

function ancestorsAndSelf(p: Project, codeId: string): string[] {
  const by = new Map(p.codes.map((c) => [c.id, c.parent]));
  const out: string[] = [];
  for (let c: string | null | undefined = codeId; c && out.length < 100; c = by.get(c)) out.push(c);
  return out;
}

// ---------- Retrieval ----------

export interface Segment {
  coding: string;
  doc: string;
  docName: string;
  caseName: string | null;
  code: string;
  codePath: string;
  start: number;
  end: number;
  text: string;
  before: string;
  after: string;
  coders: string[];
  status: Coding['status'];
  rationale: string;
  memo: string;
}

/** All coded segments of a code (optionally with its subcodes), in document order. */
export function retrieve(p: Project, codeId: string, f: Filter = {}, withChildren = true, context = 120): Segment[] {
  if (!p.codes.some((c) => c.id === codeId)) throw new UserError('Code not found.', '找不到这个码。');
  const codes = withChildren ? descendants(p, codeId) : new Set([codeId]);
  const docOrder = new Map(p.documents.map((d, i) => [d.id, i]));
  const docs = new Map(p.documents.map((d) => [d.id, d]));
  const users = new Map(p.users.map((u) => [u.id, u.name]));
  const memos = new Map(p.memos.filter((m) => m.target.kind === 'coding').map((m) => [m.target.id!, m.text]));
  const list = codingsMatching(p, f).filter((k) => codes.has(k.code));
  list.sort((a, b) => docOrder.get(a.doc)! - docOrder.get(b.doc)! || a.start - b.start || a.end - b.end);
  // Same span coded by several coders → one segment listing them
  const out: Segment[] = [];
  for (const k of list) {
    const prev = out[out.length - 1];
    const who = users.get(k.user) ?? '?';
    if (prev && prev.doc === k.doc && prev.start === k.start && prev.end === k.end && prev.code === k.code) {
      if (!prev.coders.includes(who)) prev.coders.push(who);
      continue;
    }
    const d = docs.get(k.doc)!;
    out.push({
      coding: k.id,
      doc: k.doc,
      docName: d.name,
      caseName: caseOfDoc(p, k.doc)?.name ?? null,
      code: k.code,
      codePath: codePath(p, k.code),
      start: k.start,
      end: k.end,
      text: d.text.slice(k.start, k.end),
      // Context stays within the paragraph
      before: d.text.slice(Math.max(0, k.start - context, d.text.lastIndexOf('\n', k.start - 1) + 1), k.start),
      after: d.text.slice(k.end, Math.min(k.end + context, d.text.indexOf('\n', k.end) < 0 ? d.text.length : d.text.indexOf('\n', k.end))),
      coders: [who],
      status: k.status,
      rationale: k.rationale,
      memo: memos.get(k.id) ?? '',
    });
  }
  return out;
}

// ---------- Frequencies ----------

export interface Frequency {
  code: string;
  path: string;
  depth: number;
  /** Coded segments (overlaps of the same code counted once). */
  segments: number;
  documents: number;
  cases: number;
  /** Characters coded. */
  chars: number;
  /** Segments including all subcodes. */
  segmentsWithChildren: number;
  documentsWithChildren: number;
  casesWithChildren: number;
}

export function frequencies(p: Project, f: Filter = {}): Frequency[] {
  const own = regions(p, f, false);
  const all = regions(p, f, true);
  const caseOf = new Map<string, string | null>(p.documents.map((d) => [d.id, caseOfDoc(p, d.id)?.id ?? null]));
  const count = (m?: Map<string, [number, number][]>) => {
    if (!m) return { segments: 0, documents: 0, cases: 0, chars: 0 };
    let segments = 0;
    let chars = 0;
    const cases = new Set<string>();
    for (const [d, s] of m) {
      segments += s.length;
      chars += total(s);
      // A document without a case counts as its own case
      cases.add(caseOf.get(d) ?? `doc:${d}`);
    }
    return { segments, documents: m.size, cases: cases.size, chars };
  };
  return codeTree(p).map(({ code, depth }) => {
    const a = count(own.get(code.id));
    const b = count(all.get(code.id));
    return { code: code.id, path: codePath(p, code.id), depth, ...a, segmentsWithChildren: b.segments, documentsWithChildren: b.documents, casesWithChildren: b.cases };
  });
}

// ---------- Co-occurrence ----------

export interface Cooccurrence {
  codes: string[];
  names: string[];
  /** cells[i][j]: segments of code i that overlap a segment of code j (diagonal: segments of code i). */
  cells: number[][];
  /** Documents in which both codes occur. */
  docs: number[][];
}

export function cooccurrence(p: Project, codeIds?: string[], f: Filter = {}): Cooccurrence {
  const codes = codeIds?.length ? codeIds : codeTree(p).map((x) => x.code.id);
  const reg = regions(p, f, false);
  const cells = codes.map(() => codes.map(() => 0));
  const docs = codes.map(() => codes.map(() => 0));
  codes.forEach((a, i) => {
    const ra = reg.get(a);
    codes.forEach((b, j) => {
      if (!ra) return;
      if (i === j) {
        let n = 0;
        for (const s of ra.values()) n += s.length;
        cells[i][j] = n;
        docs[i][j] = ra.size;
        return;
      }
      const rb = reg.get(b);
      if (!rb) return;
      let n = 0;
      let d = 0;
      for (const [doc, sa] of ra) {
        const sb = rb.get(doc);
        if (!sb) continue;
        d++;
        for (const x of sa) if (sb.some((y) => y[0] < x[1] && x[0] < y[1])) n++;
      }
      cells[i][j] = n;
      docs[i][j] = d;
    });
  });
  return { codes, names: codes.map((c) => codePath(p, c)), cells, docs };
}

// ---------- Code × case matrix ----------

export interface Matrix {
  rows: { id: string; name: string }[];
  cols: { id: string; name: string }[];
  /** Segments per row and column. */
  cells: number[][];
  /** For attribute columns: cases in the column; for case columns: 1. */
  colSize: number[];
}

/** Codes × cases (by = 'case') or codes × values of an attribute (by = variable id): segments, and cases with the code. */
export function matrix(p: Project, codeIds: string[] | undefined, by: 'case' | string, f: Filter = {}, withChildren = true): Matrix & { casesWith: number[][] } {
  const codes = codeIds?.length ? codeIds : codeTree(p).map((x) => x.code.id);
  const reg = regions(p, f, withChildren);
  let cols: { id: string; name: string }[];
  let colOfCase: (caseId: string) => string | null;
  if (by === 'case') {
    cols = p.cases.map((c) => ({ id: c.id, name: c.name }));
    colOfCase = (c) => c;
  } else {
    const v = p.variables.find((x) => x.id === by);
    if (!v) throw new UserError('Attribute not found.', '找不到这个属性。');
    const vals = [...new Set(p.cases.map((c) => c.values[v.id] ?? ''))].sort(new Intl.Collator(undefined, { numeric: true }).compare);
    cols = vals.map((x) => ({ id: x, name: x || '(no value)' }));
    const byCase = new Map(p.cases.map((c) => [c.id, c.values[v.id] ?? '']));
    colOfCase = (c) => byCase.get(c) ?? null;
  }
  const colIndex = new Map(cols.map((c, i) => [c.id, i]));
  const caseOf = new Map(p.documents.map((d) => [d.id, caseOfDoc(p, d.id)?.id ?? null]));
  const colSize = cols.map(() => 0);
  for (const c of p.cases) {
    const col = colOfCase(c.id);
    if (col !== null && colIndex.has(col)) colSize[colIndex.get(col)!]++;
  }
  const cells = codes.map(() => cols.map(() => 0));
  const casesWith = codes.map(() => cols.map(() => 0));
  codes.forEach((code, i) => {
    const seen = cols.map(() => new Set<string>());
    for (const [doc, s] of reg.get(code) ?? []) {
      const cs = caseOf.get(doc);
      if (!cs) continue;
      const col = colOfCase(cs);
      const j = col === null ? undefined : colIndex.get(col);
      if (j === undefined) continue;
      cells[i][j] += s.length;
      seen[j].add(cs);
    }
    seen.forEach((s, j) => (casesWith[i][j] = s.size));
  });
  return { rows: codes.map((c) => ({ id: c, name: codePath(p, c) })), cols, cells, colSize, casesWith };
}

// ---------- Inter-coder agreement ----------

export interface AgreementCell {
  /** Characters in the document(s). */
  units: number;
  both: number;
  onlyA: number;
  onlyB: number;
  neither: number;
  agreement: number;
  kappa: number | null;
}

/**
 * Cohen's kappa on characters, as NVivo's coding comparison: every character of a document is a unit, coded or
 * not coded with the code by each coder. K = (TA − ΣEF) / (TU − ΣEF), ΣEF = nA·nB/TU + (TU−nA)(TU−nB)/TU.
 * Kappa is undefined (null) when both coders agree that nothing (or everything) is coded: ΣEF = TU.
 */
export function kappaCell(units: number, a: [number, number][], b: [number, number][]): AgreementCell {
  const ua = union(a);
  const ub = union(b);
  const nA = total(ua);
  const nB = total(ub);
  const both = intersect(ua, ub);
  const onlyA = nA - both;
  const onlyB = nB - both;
  const neither = units - nA - nB + both;
  const TA = both + neither;
  const EF = units ? (nA * nB) / units + ((units - nA) * (units - nB)) / units : 0;
  const kappa = units - EF > 1e-9 ? (TA - EF) / (units - EF) : null;
  return { units, both, onlyA, onlyB, neither, agreement: units ? TA / units : 1, kappa };
}

export interface Agreement {
  coderA: string;
  coderB: string;
  docs: string[];
  /** Documents left out because only one of the two coded them (when no documents were named) */
  leftOut: string[];
  perCode: {
    code: string;
    path: string;
    /** Pooled over documents (counts added, as NVivo's "weighted" summary). */
    pooled: AgreementCell;
    /** Mean of per-document kappas where defined (NVivo's "unweighted" summary). */
    meanKappa: number | null;
    perDoc: { doc: string; name: string; cell: AgreementCell }[];
  }[];
  /** Over all codes: mean observed and chance agreement, then kappa (pooled kappa, De Vries et al. 2008). */
  overall: { agreement: number; kappa: number | null; codes: number };
}

export function agreement(p: Project, coderA: string, coderB: string, o: { codes?: string[]; docs?: string[]; suggestions?: boolean } = {}): Agreement {
  if (coderA === coderB) throw new UserError('Choose two different coders.', '请选择两位不同的编码者。');
  for (const u of [coderA, coderB]) if (!p.users.some((x) => x.id === u)) throw new UserError('Coder not found.', '找不到这位编码者。');
  // By default, only documents both people coded: comparing a document one of them never opened says nothing about agreement
  const codedBy = (u: string, d: string) => p.codings.some((k) => k.user === u && k.doc === d && (o.suggestions || k.status === 'confirmed'));
  const both = p.documents.filter((d) => codedBy(coderA, d.id) && codedBy(coderB, d.id));
  const docs = o.docs?.length ? p.documents.filter((d) => o.docs!.includes(d.id)) : both.length ? both : p.documents;
  const leftOut = o.docs?.length || !both.length ? [] : p.documents.filter((d) => !both.includes(d) && (codedBy(coderA, d.id) || codedBy(coderB, d.id))).map((d) => d.id);
  const docSet = new Set(docs.map((d) => d.id));
  const pick = (u: string) => p.codings.filter((k) => k.user === u && docSet.has(k.doc) && (o.suggestions || k.status === 'confirmed'));
  const ka = pick(coderA);
  const kb = pick(coderB);
  // Codes used by either coder (or the ones asked for)
  const used = new Set([...ka, ...kb].map((k) => k.code));
  const codes = o.codes?.length ? o.codes : codeTree(p).map((x) => x.code.id).filter((c) => used.has(c));
  const perCode = codes.map((code) => {
    const perDoc = docs.map((d) => ({
      doc: d.id,
      name: d.name,
      cell: kappaCell(
        d.text.length,
        ka.filter((k) => k.code === code && k.doc === d.id).map((k) => [k.start, k.end] as [number, number]),
        kb.filter((k) => k.code === code && k.doc === d.id).map((k) => [k.start, k.end] as [number, number]),
      ),
    }));
    const sum = (k: keyof AgreementCell) => perDoc.reduce((s, x) => s + (x.cell[k] as number), 0);
    const units = sum('units');
    const both = sum('both');
    const onlyA = sum('onlyA');
    const onlyB = sum('onlyB');
    const neither = sum('neither');
    const nA = both + onlyA;
    const nB = both + onlyB;
    const EF = units ? (nA * nB) / units + ((units - nA) * (units - nB)) / units : 0;
    const pooled: AgreementCell = { units, both, onlyA, onlyB, neither, agreement: units ? (both + neither) / units : 1, kappa: units - EF > 1e-9 ? (both + neither - EF) / (units - EF) : null };
    const ks = perDoc.map((x) => x.cell.kappa).filter((k): k is number => k !== null);
    return { code, path: codePath(p, code), pooled, meanKappa: ks.length ? ks.reduce((a, b) => a + b, 0) / ks.length : null, perDoc };
  });
  // Pooled kappa over codes: mean Po and mean Pe
  let po = 0;
  let pe = 0;
  for (const c of perCode) {
    const u = c.pooled.units || 1;
    const nA = (c.pooled.both + c.pooled.onlyA) / u;
    const nB = (c.pooled.both + c.pooled.onlyB) / u;
    po += c.pooled.agreement;
    pe += nA * nB + (1 - nA) * (1 - nB);
  }
  const n = perCode.length;
  const overall = n ? { agreement: po / n, kappa: 1 - pe / n > 1e-12 ? (po / n - pe / n) / (1 - pe / n) : null, codes: n } : { agreement: 1, kappa: null, codes: 0 };
  return { coderA, coderB, docs: docs.map((d) => d.id), leftOut, perCode, overall };
}

/** Landis & Koch (1977) words for a kappa. */
export function kappaWord(k: number | null): { en: string; zh: string } {
  if (k === null) return { en: 'undefined', zh: '无法计算' };
  if (k < 0) return { en: 'poor (below chance)', zh: '差（低于偶然）' };
  if (k <= 0.2) return { en: 'slight', zh: '轻微' };
  if (k <= 0.4) return { en: 'fair', zh: '一般' };
  if (k <= 0.6) return { en: 'moderate', zh: '中等' };
  if (k <= 0.8) return { en: 'substantial', zh: '较强' };
  return { en: 'almost perfect', zh: '几乎完全' };
}

// ---------- Word frequency ----------

const STOP_EN = new Set(
  'a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just like me more most my myself no nor not now of off on once only or other our ours ourselves out over own really same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves yeah yes um uh okay ok oh well know think mean kind sort thing things got get go going say said lot actually also just one two'.split(
    ' ',
  ),
);
const STOP_ZH = new Set(
  '的 了 是 我 你 他 她 它 我们 你们 他们 她们 这 那 这个 那个 就 都 也 还 在 有 和 跟 与 及 或 而 但 但是 所以 因为 如果 然后 就是 一个 一些 什么 怎么 这样 那样 这些 那些 没有 不 没 很 太 会 能 要 可以 对 把 被 让 给 到 从 说 去 来 上 下 里 中 吗 呢 吧 啊 呀 嗯 哦 嘛 着 过 得 地 之 其 又 再 已经 还是 可能 应该 自己 一下 一样 时候 现在 觉得 知道 比较 其实 反正 然后呢'.split(
    ' ',
  ),
);

export interface WordCount {
  word: string;
  count: number;
  docs: number;
}

/** Word counts (words of at least `minLength` characters; common words left out). Chinese is split into words. */
/** Speaker labels at the start of a line in a transcript ("Interviewer:", "P3:", "小林："). */
const SPEAKER = /^[ \t]*[^\n:：]{1,24}[:：][ \t]*/gm;

/** Speaker labels at the start of paragraphs ("Interviewer:"), with the number of turns; labels used once are ignored. */
export function speakers(p: Project): { name: string; turns: number }[] {
  const n = new Map<string, number>();
  for (const d of p.documents) for (const m of d.text.matchAll(SPEAKER)) {
    const k = m[0].replace(/[:：]\s*$/, '').trim();
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].filter(([, c]) => c > 1).map(([name, turns]) => ({ name, turns })).sort((a, b) => b.turns - a.turns);
}

/** The same text with one speaker's turns (up to the next label) blanked, so that positions stay the same. */
function withoutSpeaker(text: string, who: string, known: Set<string>): string {
  let out = '';
  let skip = false;
  for (const line of text.split(/(?<=\n)/)) {
    const m = line.match(/^[ \t]*([^\n:：]{1,24})[:：]/);
    if (m && known.has(m[1].trim())) skip = m[1].trim() === who;
    out += skip ? line.replace(/[^\n]/g, ' ') : line;
  }
  return out;
}

export function wordFrequency(p: Project, o: { withoutSpeaker?: string; docs?: string[]; code?: string; minLength?: number; top?: number; stopwords?: boolean; speakers?: boolean } = {}): WordCount[] {
  const minLength = o.minLength ?? 2;
  const top = o.top ?? 100;
  const useStop = o.stopwords !== false;
  const counts = new Map<string, { count: number; docs: Set<string> }>();
  const docs = o.docs?.length ? p.documents.filter((d) => o.docs!.includes(d.id)) : p.documents;
  const codeSet = o.code ? descendants(p, o.code) : null;
  const known = new Set(o.withoutSpeaker ? speakers(p).map((x) => x.name) : []);
  if (o.withoutSpeaker) known.add(o.withoutSpeaker);
  for (const d of docs) {
    const full = o.withoutSpeaker ? withoutSpeaker(d.text, o.withoutSpeaker, known) : d.text;
    let texts: string[];
    if (codeSet) {
      const spans = union(p.codings.filter((k) => k.doc === d.id && codeSet.has(k.code) && k.status === 'confirmed').map((k) => [k.start, k.end] as [number, number]));
      texts = spans.map(([a, b]) => full.slice(a, b));
    } else texts = [full];
    // Leave out speaker labels unless asked (they would top the list)
    if (!o.speakers) texts = texts.map((t) => t.replace(SPEAKER, (m) => ' '.repeat(m.length)));
    for (const t of texts) {
      const zh = /[\u3400-\u9fff]/.test(t);
      const seg = new Intl.Segmenter(zh ? 'zh' : 'en', { granularity: 'word' });
      for (const s of seg.segment(t)) {
        if (!s.isWordLike) continue;
        const w = s.segment.toLowerCase().replace(/^'+|'+$/g, '');
        const isCjk = /[\u3400-\u9fff]/.test(w);
        if ([...w].length < (isCjk ? Math.min(minLength, 2) : minLength)) continue;
        if (/^\d+$/.test(w)) continue;
        if (useStop && (STOP_EN.has(w) || STOP_ZH.has(w))) continue;
        const e = counts.get(w) ?? { count: 0, docs: new Set() };
        e.count++;
        e.docs.add(d.id);
        counts.set(w, e);
      }
    }
  }
  return [...counts.entries()]
    .map(([word, e]) => ({ word, count: e.count, docs: e.docs.size }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, top);
}

// ---------- Overview ----------

export function overview(p: Project) {
  const confirmed = p.codings.filter((k) => k.status === 'confirmed');
  return {
    documents: p.documents.length,
    codes: p.codes.length,
    codings: confirmed.length,
    suggestions: p.codings.length - confirmed.length,
    cases: p.cases.length,
    memos: p.memos.length,
    coders: p.users.map((u) => ({ id: u.id, name: u.name, kind: u.kind, codings: confirmed.filter((k) => k.user === u.id).length })),
  };
}
