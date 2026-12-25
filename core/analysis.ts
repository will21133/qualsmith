// Queries on a project: retrieval by code, frequencies, co-occurrence, code × case matrices,
// inter-coder agreement and word frequency. Pure functions.
import { codePath, codeTree, descendants, UserError, type Coding, type Project } from './model.ts';
import { bySpeaker, casesIn, casesOfDoc, speakers, speakersIn, turnsOf } from './speakers.ts';
export { speakers } from './speakers.ts';

export interface Filter {
  /** Only these coders (user ids). Default: everyone. */
  users?: string[];
  /** Include suggestions that have not been reviewed. Default: no. */
  suggestions?: boolean;
  /** Only these documents. */
  docs?: string[];
  /** Only these cases (ids): their documents, and their turns in documents with several speakers. */
  cases?: string[];
  /** Only cases with these attribute values: { variableId: [values] }. */
  attributes?: Record<string, string[]>;
}

/** Ids of the cases a filter lets through; null: it does not look at cases. */
function casesMatching(p: Project, f: Filter): Set<string> | null {
  const attrs = Object.entries(f.attributes ?? {}).filter(([, v]) => v.length);
  if (!attrs.length && !f.cases?.length) return null;
  return new Set(p.cases.filter((c) => (!f.cases?.length || f.cases.includes(c.id)) && attrs.every(([k, vals]) => vals.includes(c.values[k] ?? ''))).map((c) => c.id));
}

/** Documents with words of the cases wanted. */
export function docsMatching(p: Project, f: Filter = {}): Set<string> {
  let ids = p.documents.map((d) => d.id);
  if (f.docs?.length) ids = ids.filter((d) => f.docs!.includes(d));
  const only = casesMatching(p, f);
  if (only) ids = ids.filter((d) => casesOfDoc(p, d).some((c) => only.has(c.id)));
  return new Set(ids);
}

export function codingsMatching(p: Project, f: Filter = {}): Coding[] {
  const docs = docsMatching(p, f);
  const users = f.users?.length ? new Set(f.users) : null;
  const only = casesMatching(p, f);
  return p.codings.filter((k) => docs.has(k.doc) && (!users || users.has(k.user)) && (f.suggestions || k.status === 'confirmed') && (!only || !bySpeaker(p, k.doc) || casesIn(p, k.doc, k.start, k.end).some((c) => only.has(c.id))));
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
 * Passages per code and document. The one counting rule of the program: overlapping or touching codings of the same
 * code are one passage, whoever made them. With `withChildren`, the passages of the subcodes are added.
 */
export function regions(p: Project, f: Filter = {}, withChildren = false): Map<string, Map<string, [number, number][]>> {
  const raw = new Map<string, Map<string, [number, number][]>>();
  for (const k of codingsMatching(p, f)) {
    const byDoc = raw.get(k.code) ?? new Map<string, [number, number][]>();
    raw.set(k.code, byDoc);
    const l = byDoc.get(k.doc);
    if (l) l.push([k.start, k.end]);
    else byDoc.set(k.doc, [[k.start, k.end]]);
  }
  for (const byDoc of raw.values()) for (const [d, s] of byDoc) byDoc.set(d, union(s));
  if (!withChildren) return raw;
  const all = new Map<string, Map<string, [number, number][]>>();
  for (const [code, byDoc] of raw)
    for (const c of ancestorsAndSelf(p, code)) {
      const to = all.get(c) ?? new Map<string, [number, number][]>();
      all.set(c, to);
      for (const [d, s] of byDoc) to.set(d, [...(to.get(d) ?? []), ...s]);
    }
  return all;
}

function ancestorsAndSelf(p: Project, codeId: string): string[] {
  const by = new Map(p.codes.map((c) => [c.id, c.parent]));
  const out: string[] = [];
  for (let c: string | null | undefined = codeId; c && out.length < 100; c = by.get(c)) out.push(c);
  return out;
}

// ---------- Retrieval ----------

export interface Segment {
  /** First of the codings that make up the passage */
  coding: string;
  codings: string[];
  doc: string;
  docName: string;
  /** The case, or the cases when several people speak in the passage */
  caseName: string | null;
  cases: string[];
  /** Who speaks, in a transcript with labels */
  speakers: string[];
  code: string;
  codePath: string;
  start: number;
  end: number;
  text: string;
  before: string;
  after: string;
  coders: string[];
  /** The coders marked it with different limits; the text is all of it */
  differ: boolean;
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
  // One passage for overlapping codings of the same code, listing its coders
  const out: Segment[] = [];
  const open = new Map<string, Segment>();
  for (const k of list) {
    const key = `${k.doc}|${k.code}|${k.status}`;
    const prev = open.get(key);
    const who = users.get(k.user) ?? '?';
    if (prev && k.start <= prev.end) {
      if (!prev.coders.includes(who)) prev.coders.push(who);
      if (k.start !== prev.start || k.end !== prev.end) prev.differ = true;
      prev.end = Math.max(prev.end, k.end);
      prev.codings.push(k.id);
      if (k.rationale) prev.rationale = [prev.rationale, k.rationale].filter(Boolean).join(' / ');
      const memo = memos.get(k.id);
      if (memo) prev.memo = [prev.memo, memo].filter(Boolean).join(' / ');
      continue;
    }
    const d = docs.get(k.doc)!;
    const s: Segment = {
      coding: k.id,
      codings: [k.id],
      cases: [],
      speakers: [],
      differ: false,
      doc: k.doc,
      docName: d.name,
      caseName: null,
      code: k.code,
      codePath: codePath(p, k.code),
      start: k.start,
      end: k.end,
      text: '',
      before: '',
      after: '',
      coders: [who],
      status: k.status,
      rationale: k.rationale,
      memo: memos.get(k.id) ?? '',
    };
    out.push(s);
    open.set(key, s);
  }
  for (const s of out) {
    const { text } = docs.get(s.doc)!;
    s.text = text.slice(s.start, s.end);
    // Context stays within the paragraph
    s.before = text.slice(Math.max(0, s.start - context, text.lastIndexOf('\n', s.start - 1) + 1), s.start);
    s.after = text.slice(s.end, Math.min(s.end + context, text.indexOf('\n', s.end) < 0 ? text.length : text.indexOf('\n', s.end)));
    const cs = casesIn(p, s.doc, s.start, s.end);
    s.cases = cs.map((c) => c.id);
    s.caseName = cs.length ? cs.map((c) => c.name).join(', ') : null;
    s.speakers = speakersIn(p, s.doc, s.start, s.end);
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
  const count = (m?: Map<string, [number, number][]>) => {
    if (!m) return { segments: 0, documents: 0, cases: 0, chars: 0 };
    let segments = 0;
    let chars = 0;
    const cases = new Set<string>();
    for (const [d, s] of m) {
      segments += s.length;
      chars += total(s);
      for (const [a, b] of s) {
        const l = casesIn(p, d, a, b);
        for (const c of l) cases.add(c.id);
        // A document without a case counts as its own case; not so a speaker without one, such as the moderator
        if (!l.length && !bySpeaker(p, d)) cases.add(`doc:${d}`);
      }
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
  /** cells[i][j]: segments of code i that overlap a segment of code j by the same coder (diagonal: segments of code i). */
  cells: number[][];
  /** Documents in which one coder used both codes. */
  docs: number[][];
}

/**
 * Codes on the same words. Two codes occur together only when one coder used both: that Ann chose one code and Ben
 * another for the same words is a disagreement, not a finding.
 */
export function cooccurrence(p: Project, codeIds?: string[], f: Filter = {}, withChildren = false): Cooccurrence {
  const codes = codeIds?.length ? codeIds : codeTree(p).map((x) => x.code.id);
  const reg = regions(p, f, withChildren);
  const coders = [...new Set(codingsMatching(p, f).map((k) => k.user))];
  const each = coders.length > 1 ? coders.map((u) => regions(p, { ...f, users: [u] }, withChildren)) : [reg];
  const meet = (x: [number, number], y: [number, number]) => y[0] < x[1] && x[0] < y[1];
  const line = new Map(codes.map((c) => [c, new Set(ancestorsAndSelf(p, c))]));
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
      // A theme always overlaps its own subcodes: that says nothing
      if (withChildren && (line.get(a)!.has(b) || line.get(b)!.has(a))) return;
      const rb = reg.get(b);
      if (!rb) return;
      let n = 0;
      let d = 0;
      for (const [doc, sa] of ra) {
        const sb = rb.get(doc);
        if (!sb) continue;
        // The words that one coder gave both codes
        const both: [number, number][] = [];
        let together = false;
        for (const r of each) {
          const xa = r.get(a)?.get(doc);
          const xb = r.get(b)?.get(doc);
          if (!xa || !xb) continue;
          together = true;
          for (const x of xa) for (const y of xb) if (meet(x, y)) both.push([Math.max(x[0], y[0]), Math.min(x[1], y[1])]);
        }
        if (together) d++;
        for (const x of sa) if (both.some((y) => meet(x, y))) n++;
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
      // A passage in which several people speak counts for each of them, but once in a column
      for (const [a, b] of s) {
        const hit = new Set<number>();
        for (const c of casesIn(p, doc, a, b)) {
          const col = colOfCase(c.id);
          const j = col === null ? undefined : colIndex.get(col);
          if (j === undefined) continue;
          hit.add(j);
          seen[j].add(c.id);
        }
        for (const j of hit) cells[i][j]++;
      }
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

export interface Difference {
  doc: string;
  start: number;
  end: number;
  /** Who coded this stretch while the other did not */
  only: 'A' | 'B';
}
/** Stretches of text that one coder coded with a code and the other did not: what to talk about. */
export function differences(p: Project, code: string, coderA: string, coderB: string, docs: string[]): Difference[] {
  const out: Difference[] = [];
  const minus = (a: [number, number][], b: [number, number][]) => {
    const r: [number, number][] = [];
    for (const [s, e] of a) {
      let at = s;
      for (const [x, y] of b) {
        if (y <= at || x >= e) continue;
        if (x > at) r.push([at, x]);
        at = Math.max(at, y);
      }
      if (at < e) r.push([at, e]);
    }
    return r;
  };
  for (const doc of docs) {
    const text = p.documents.find((d) => d.id === doc)?.text ?? '';
    const of = (u: string) => union(p.codings.filter((k) => k.doc === doc && k.code === code && k.user === u && k.status === 'confirmed').map((k) => [k.start, k.end] as [number, number]));
    const [a, b] = [of(coderA), of(coderB)];
    for (const [only, l] of [['A', minus(a, b)], ['B', minus(b, a)]] as const) for (const [start, end] of l) if (/[\p{L}\p{N}]/u.test(text.slice(start, end))) out.push({ doc, start, end, only });
  }
  return out.sort((x, y) => docs.indexOf(x.doc) - docs.indexOf(y.doc) || x.start - y.start);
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

/** don't, it's, we're, … */
const CONTRACTION = /^(?:(?:do|does|did|is|are|was|were|have|has|had|ca|wo|could|would|should|must|need)n't|(?:i|you|he|she|it|we|they|that|there|what|who|where|how|here|let)'(?:s|m|re|ve|ll|d))$/;

export interface WordCount {
  word: string;
  count: number;
  docs: number;
}

/** The same text with spans blanked, so that positions stay the same. */
function blank(text: string, spans: [number, number][]): string {
  let out = '';
  let at = 0;
  for (const [a, b] of spans) {
    out += text.slice(at, a) + text.slice(a, b).replace(/[^\n]/g, ' ');
    at = b;
  }
  return out + text.slice(at);
}

/** Word counts (words of at least `minLength` characters; common words left out). Chinese is split into words. */
export function wordFrequency(p: Project, o: { withoutSpeaker?: string; docs?: string[]; code?: string; minLength?: number; top?: number; stopwords?: boolean; speakers?: boolean } = {}): WordCount[] {
  const minLength = o.minLength ?? 2;
  const top = o.top ?? 100;
  const useStop = o.stopwords !== false;
  const counts = new Map<string, { count: number; docs: Set<string> }>();
  const docs = o.docs?.length ? p.documents.filter((d) => o.docs!.includes(d.id)) : p.documents;
  const codeSet = o.code ? descendants(p, o.code) : null;
  for (const d of docs) {
    // Leave out speaker labels unless asked (they would top the list), and all turns of one speaker if wanted
    const full = blank(d.text, turnsOf(p, d.id).flatMap((t): [number, number][] => (t.name === o.withoutSpeaker ? [[t.start, t.end]] : o.speakers ? [] : [[t.start, t.text]])));
    let texts: string[];
    if (codeSet) {
      const spans = union(p.codings.filter((k) => k.doc === d.id && codeSet.has(k.code) && k.status === 'confirmed').map((k) => [k.start, k.end] as [number, number]));
      texts = spans.map(([a, b]) => full.slice(a, b));
    } else texts = [full];
    for (const t of texts) {
      const zh = /[\u3400-\u9fff]/.test(t);
      const seg = new Intl.Segmenter(zh ? 'zh' : 'en', { granularity: 'word' });
      for (const s of seg.segment(t)) {
        if (!s.isWordLike) continue;
        const w = s.segment.toLowerCase().replace(/’/g, "'").replace(/^'+|'+$/g, '');
        const isCjk = /[\u3400-\u9fff]/.test(w);
        if ([...w].length < (isCjk ? Math.min(minLength, 2) : minLength)) continue;
        if (/^\d+$/.test(w)) continue;
        if (useStop && (STOP_EN.has(w) || STOP_ZH.has(w) || CONTRACTION.test(w))) continue;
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

// ---------- Text search ----------

export interface Found {
  doc: string;
  docName: string;
  caseName: string | null;
  speakers: string[];
  start: number;
  end: number;
  before: string;
  text: string;
  after: string;
  /** Codes at this place */
  codes: string[];
}

/** Every place where a word or phrase occurs, with its context (keyword in context). Differences of case and spacing do not matter. */
export function searchText(p: Project, query: string, o: { wholeWords?: boolean; docs?: string[]; context?: number; limit?: number } = {}): { total: number; docs: number; hits: Found[] } {
  const q = query.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!q) return { total: 0, docs: 0, hits: [] };
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+').replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]');
  // Scripts without spaces have no word boundaries to look at
  const edge = (c: string) => /[\p{L}\p{N}]/u.test(c) && !/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(c);
  const re = new RegExp(`${o.wholeWords && edge([...q][0]) ? '(?<![\\p{L}\\p{N}])' : ''}${esc}${o.wholeWords && edge([...q].at(-1)!) ? '(?![\\p{L}\\p{N}])' : ''}`, 'giu');
  const context = o.context ?? 70;
  const limit = o.limit ?? 1000;
  const hits: Found[] = [];
  let total = 0;
  const docs = new Set<string>();
  for (const d of p.documents) {
    if (o.docs?.length && !o.docs.includes(d.id)) continue;
    for (const m of d.text.matchAll(re)) {
      total++;
      docs.add(d.id);
      if (hits.length >= limit) continue;
      const start = m.index;
      const end = start + m[0].length;
      const from = Math.max(d.text.lastIndexOf('\n', start - 1) + 1, start - context);
      const nl = d.text.indexOf('\n', end);
      hits.push({
        doc: d.id,
        docName: d.name,
        caseName: casesIn(p, d.id, start, end).map((c) => c.name).join(', ') || null,
        speakers: speakersIn(p, d.id, start, end),
        start,
        end,
        before: start ? d.text.slice(from, start) : '',
        text: m[0],
        after: d.text.slice(end, Math.min(nl < 0 ? d.text.length : nl, end + context)),
        codes: [...new Set(p.codings.filter((k) => k.doc === d.id && k.status === 'confirmed' && k.start < end && k.end > start).map((k) => k.code))],
      });
    }
  }
  return { total, docs: docs.size, hits };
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
