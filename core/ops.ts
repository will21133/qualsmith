// Operations on a project. Each returns a Change (see model.ts); nothing here mutates the project.
import {
  UserError,
  applyChange,
  mergeChanges,
  newId,
  now,
  nextColor,
  descendants,
  findCode,
  findDoc,
  codePath,
  LIMITS,
  normalizeText,
  type Change,
  type Code,
  type Coding,
  type Doc,
  type Project,
  type User,
  type Case,
  type Memo,
  type MemoTarget,
  type Variable,
} from './model.ts';
import { speakerCases, speakers, turnsOf } from './speakers.ts';

const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);

/** A name that would be cut without a word is refused instead. */
function codeName(s: string): string {
  const n = s.replace(/\s+/g, ' ').trim();
  if (!n) throw new UserError('A code needs a name.', '码需要一个名称。');
  if (n.length > LIMITS.name) throw new UserError(`This name has ${n.length} characters; a code name can have at most ${LIMITS.name}. Put the rest into the definition.`, `这个名称有 ${n.length} 个字符，码的名称最多 ${LIMITS.name} 个。其余内容可以写进定义。`);
  return n;
}

// ---------- Coders ----------

export function ensureUser(p: Project, name: string, kind: User['kind']): { user: User; change: Change } {
  const n = cleanName(name) || (kind === 'ai' ? 'AI assistant' : 'Me');
  const hit = p.users.find((u) => u.kind === kind && u.name.toLowerCase() === n.toLowerCase());
  if (hit) return { user: hit, change: {} };
  const user: User = { id: newId(), name: n, kind };
  return { user, change: { upsert: { users: [user] } } };
}

// ---------- Documents ----------

export function addDocument(p: Project, name: string, text: string, source = ''): { doc: Doc; change: Change } {
  if (p.documents.length >= LIMITS.documents) throw new UserError(`A project can hold at most ${LIMITS.documents} documents.`, `一个项目最多 ${LIMITS.documents} 份文档。`);
  const t = normalizeText(text);
  if (!t) throw new UserError(`"${name}" has no text.`, `“${name}”没有文字内容。`);
  if (t.length > LIMITS.text) throw new UserError(`"${name}" is too long (over ${LIMITS.text / 1e6} million characters).`, `“${name}”太长（超过 ${LIMITS.text / 1e6} 百万字）。`);
  // Unique name
  const taken = new Set(p.documents.map((d) => d.name.toLowerCase()));
  let n = cleanName(name) || 'Document';
  if (taken.has(n.toLowerCase())) {
    const m = n.match(/^(.*?)(\.[a-z0-9]{1,5})?$/i)!;
    for (let k = 2; ; k++) {
      const cand = `${m[1]} (${k})${m[2] ?? ''}`;
      if (!taken.has(cand.toLowerCase())) {
        n = cand;
        break;
      }
    }
  }
  const doc: Doc = { id: newId(), name: n, text: t, source: source.slice(0, 400), created: now() };
  return { doc, change: { upsert: { documents: [doc] } } };
}

export function removeDocuments(p: Project, ids: string[]): Change {
  const set = new Set(ids);
  return {
    remove: {
      documents: ids,
      codings: p.codings.filter((k) => set.has(k.doc)).map((k) => k.id),
      memos: p.memos.filter((m) => m.target.kind === 'document' && set.has(m.target.id ?? '')).map((m) => m.id),
    },
    upsert: { cases: p.cases.filter((c) => c.docs.some((d) => set.has(d)) || c.speakers.some((s) => set.has(s.doc))).map((c) => ({ ...c, docs: c.docs.filter((d) => !set.has(d)), speakers: c.speakers.filter((s) => !set.has(s.doc)) })) },
  };
}

// ---------- Codes ----------

export function addCode(p: Project, o: { name: string; parent?: string | null; description?: string; color?: string; user: string }): { code: Code; change: Change } {
  const name = codeName(o.name);
  if (p.codes.length >= LIMITS.codes) throw new UserError(`A project can hold at most ${LIMITS.codes} codes.`, `一个项目最多 ${LIMITS.codes} 个码。`);
  const parent = o.parent ?? null;
  if (parent && !p.codes.some((c) => c.id === parent)) throw new UserError('The parent code does not exist.', '上级码不存在。');
  if (p.codes.some((c) => c.parent === parent && c.name.toLowerCase() === name.toLowerCase()))
    throw new UserError(`There is already a code "${name}" here.`, `这里已经有名为“${name}”的码。`);
  const code: Code = {
    id: newId(),
    name,
    color: o.color && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color.toLowerCase() : parent ? (p.codes.find((c) => c.id === parent)?.color ?? nextColor(p)) : nextColor(p),
    description: (o.description ?? '').slice(0, LIMITS.description),
    parent,
    created: now(),
    createdBy: o.user,
  };
  return { code, change: { upsert: { codes: [code] } } };
}

export function updateCode(p: Project, codeId: string, patch: Partial<Pick<Code, 'name' | 'description' | 'color' | 'parent'>>): Change {
  const c = p.codes.find((x) => x.id === codeId);
  if (!c) throw new UserError('Code not found.', '找不到这个码。');
  const next: Code = { ...c };
  if (patch.name !== undefined) {
    next.name = codeName(patch.name);
  }
  if (patch.description !== undefined) next.description = patch.description.slice(0, LIMITS.description);
  if (patch.color !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(patch.color)) throw new UserError('Colours are written like #2f6fdf.', '颜色的写法如 #2f6fdf。');
    next.color = patch.color.toLowerCase();
  }
  if (patch.parent !== undefined) {
    if (patch.parent !== null) {
      if (!p.codes.some((x) => x.id === patch.parent)) throw new UserError('The parent code does not exist.', '上级码不存在。');
      if (descendants(p, codeId).has(patch.parent)) throw new UserError('A code cannot be moved under itself or one of its subcodes.', '不能把码移到它自己或它的子码下面。');
    }
    next.parent = patch.parent;
  }
  if (p.codes.some((x) => x.id !== codeId && x.parent === next.parent && x.name.toLowerCase() === next.name.toLowerCase()))
    throw new UserError(`There is already a code "${next.name}" here.`, `这里已经有名为“${next.name}”的码。`);
  return { upsert: { codes: [next] } };
}

/** Delete a code: its codings and memos go; its subcodes move up to its parent. */
export function deleteCode(p: Project, codeId: string): Change {
  const c = p.codes.find((x) => x.id === codeId);
  if (!c) throw new UserError('Code not found.', '找不到这个码。');
  const codings = p.codings.filter((k) => k.code === codeId).map((k) => k.id);
  const codingSet = new Set(codings);
  return {
    remove: {
      codes: [codeId],
      codings,
      memos: p.memos.filter((m) => (m.target.kind === 'code' && m.target.id === codeId) || (m.target.kind === 'coding' && codingSet.has(m.target.id ?? ''))).map((m) => m.id),
    },
    upsert: { codes: p.codes.filter((x) => x.parent === codeId).map((x) => ({ ...x, parent: c.parent })) },
  };
}

/** Merge code `from` into `into`: codings move over (overlaps of the same coder join), subcodes move, descriptions are kept. */
export function mergeCodes(p: Project, from: string, into: string): Change {
  if (from === into) throw new UserError('Choose two different codes.', '请选择两个不同的码。');
  const a = p.codes.find((x) => x.id === from);
  const b = p.codes.find((x) => x.id === into);
  if (!a || !b) throw new UserError('Code not found.', '找不到这个码。');
  if (descendants(p, from).has(into)) throw new UserError('A code cannot be merged into one of its own subcodes.', '不能把码合并到它自己的子码里。');
  const moved = p.codings.filter((k) => k.code === from).map((k) => ({ ...k, code: into }));
  // Join overlaps with existing codings of the target by the same coder and status
  const pool = [...p.codings.filter((k) => k.code === into), ...moved];
  const { keep, drop } = joinOverlaps(pool);
  const description = [b.description, a.description ? `${a.name}: ${a.description}` : ''].filter(Boolean).join('\n\n').slice(0, LIMITS.description);
  return {
    upsert: {
      codes: [{ ...b, description }, ...p.codes.filter((x) => x.parent === from).map((x) => ({ ...x, parent: into }))],
      codings: keep,
      memos: p.memos.filter((m) => m.target.kind === 'code' && m.target.id === from).map((m) => ({ ...m, target: { kind: 'code' as const, id: into }, title: m.title || a.name })),
    },
    remove: { codes: [from], codings: drop.filter((x) => !keep.some((k) => k.id === x)) },
  };
}

/** Within one code: join overlapping or touching codings of the same coder, document and status. */
function joinOverlaps(list: Coding[]): { keep: Coding[]; drop: string[] } {
  const groups = new Map<string, Coding[]>();
  for (const k of list) {
    const key = `${k.doc}|${k.user}|${k.status}|${k.code}`;
    groups.set(key, [...(groups.get(key) ?? []), k]);
  }
  const keep: Coding[] = [];
  const drop: string[] = [];
  for (const g of groups.values()) {
    g.sort((x, y) => x.start - y.start || y.end - x.end);
    let cur: Coding | undefined;
    for (const k of g) {
      const c: Coding | undefined = cur;
      if (c && k.start <= c.end) {
        if (k.end > c.end || k.rationale) cur = { ...c, end: Math.max(c.end, k.end), rationale: [c.rationale, k.rationale].filter(Boolean).join(' / ').slice(0, 4000) };
        drop.push(k.id);
      } else {
        if (c) keep.push(c);
        cur = k;
      }
    }
    if (cur) keep.push(cur);
  }
  return { keep, drop };
}

// ---------- Coding ----------

/** Snap a selection to whole characters and trim surrounding white space. */
/** Widen a span so that it does not cut through a word. Scripts written without spaces are left alone. */
export function wholeWords(text: string, start: number, end: number): [number, number] {
  const w = (i: number) => i >= 0 && i < text.length && /[\p{L}\p{N}\p{M}'’]/u.test(text[i]) && !/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(text[i]);
  let a = start;
  let b = end;
  if (b > a && w(a)) while (w(a - 1)) a--;
  if (b > a && w(b - 1)) while (w(b)) b++;
  return [a, b];
}

export function trimSpan(text: string, start: number, end: number): [number, number] {
  let s = Math.max(0, Math.min(start, end));
  let e = Math.min(text.length, Math.max(start, end));
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  // Never split a surrogate pair
  if (s > 0 && /[\uDC00-\uDFFF]/.test(text[s] ?? '')) s--;
  if (e < text.length && /[\uDC00-\uDFFF]/.test(text[e] ?? '')) e++;
  return [s, e];
}

// ---------- Correcting the text ----------

/** Words, single Chinese or Japanese characters, runs of spaces, other characters */
const tokens = (s: string) => s.match(/[\u3040-\u30ff\u3400-\u9fff]|[^\s\p{P}\p{S}\u3040-\u30ff\u3400-\u9fff]+|\s+|[\s\S]/gu) ?? [];

/** What changed between two texts, as replaced pieces of the old one: [start, end, length of the new piece]. */
export function textEdits(before: string, after: string): [number, number, number][] {
  const a = tokens(before);
  const b = tokens(after);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let x = a.length;
  let y = b.length;
  while (x > i && y > i && a[x - 1] === b[y - 1]) x--, y--;
  const len = (l: string[]) => l.reduce((n, t) => n + t.length, 0);
  let at = len(a.slice(0, i));
  const [A, B] = [a.slice(i, x), b.slice(i, y)];
  if (!A.length && !B.length) return [];
  if (A.length * B.length > 4_000_000) return [[at, at + len(A), len(B)]];
  // Longest common subsequence of what is in between. Words count before spaces and punctuation, so that a word is never given up to line up more spaces.
  const worth = A.map((t) => (/[\p{L}\p{N}]/u.test(t) ? 10_000 : 1));
  const w = B.length + 1;
  const best = new Uint32Array((A.length + 1) * w);
  for (let r = A.length - 1; r >= 0; r--) for (let c = B.length - 1; c >= 0; c--) best[r * w + c] = A[r] === B[c] ? best[(r + 1) * w + c + 1] + worth[r] : Math.max(best[(r + 1) * w + c], best[r * w + c + 1]);
  const out: [number, number, number][] = [];
  let r = 0;
  let c = 0;
  let open: [number, number, number] | null = null;
  while (r < A.length || c < B.length) {
    if (r < A.length && c < B.length && A[r] === B[c]) {
      open = null;
      at += A[r].length;
      r++, c++;
      continue;
    }
    if (!open) out.push((open = [at, at, 0]));
    if (c >= B.length || (r < A.length && best[(r + 1) * w + c] >= best[r * w + c + 1])) {
      at += A[r].length;
      open[1] = at;
      r++;
    } else open[2] += B[c++].length;
  }
  return out;
}

/** Places of a word in a text; whole words only where the script separates words. */
export function placesOf(text: string, word: string): number[] {
  const out: number[] = [];
  for (let i = text.indexOf(word); word && i >= 0; i = text.indexOf(word, i + word.length)) {
    const [s, e] = wholeWords(text, i, i + word.length);
    if (s === i && e === i + word.length) out.push(i);
  }
  return out;
}

/**
 * Correct a passage of a document (a typing or transcription error). Codings stay on the words they were on.
 * With `everywhere`, every other place in the document with the same words is corrected too.
 */
export function correctText(p: Project, o: { doc: string; start: number; end: number; text: string; user: string; everywhere?: boolean }): { change: Change; places: number } {
  const d = p.documents.find((x) => x.id === o.doc);
  if (!d) throw new UserError('Document not found.', '找不到这个文档。');
  if (!(o.start >= 0 && o.end <= d.text.length && o.start < o.end)) throw new UserError('Select some text first.', '请先选中一段文字。');
  const old = d.text.slice(o.start, o.end);
  const next = o.text.replace(/\r\n?/g, '\n').normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n');
  if (next === old) return { change: {}, places: 0 };
  const spots = o.everywhere ? [...new Set([o.start, ...placesOf(d.text, old).filter((i) => i + old.length <= o.start || i >= o.end)])].sort((a, b) => a - b) : [o.start];
  const inner = textEdits(old, next);
  const edits = spots.flatMap((i) => inner.map(([a, b, n]) => [i + a, i + b, n] as const));
  let text = '';
  let from = 0;
  for (const i of spots) (text += d.text.slice(from, i) + next), (from = i + old.length);
  text += d.text.slice(from);
  if (!text.trim()) throw new UserError('This would leave the document empty. Delete the document instead.', '这样文档就空了。如果不需要它，请直接删除文档。');
  if (text.length > LIMITS.text) throw new UserError('The document would become too long.', '文档会变得太长。');

  /** Where a coding starts or ends afterwards. One that starts or ends inside a corrected word takes the whole word. */
  const move = (pos: number, isEnd: boolean) => {
    let shift = 0;
    for (const [a, b, n] of edits) {
      if (isEnd ? pos <= a : pos <= a && a < b) break;
      if (pos < a) break;
      if (pos < b) return a + shift + (isEnd ? n : 0);
      shift += n - (b - a);
    }
    return pos + shift;
  };
  const codings: Coding[] = [];
  for (const k of p.codings) {
    if (k.doc !== d.id) continue;
    const [start, end] = [move(k.start, false), move(k.end, true)];
    if (end <= start || !text.slice(start, end).trim())
      throw new UserError(`This would delete all the words coded "${codePath(p, k.code)}". Remove that coding first if you want this.`, `这会把编码为“${codePath(p, k.code)}”的文字全部删掉。确实要删的话，请先去掉那条编码。`);
    if (start !== k.start || end !== k.end) codings.push({ ...k, start, end });
  }

  const doc: Doc = { ...d, text };
  // A corrected speaker label takes its case along
  const before = turnsOf(p, d.id);
  const after = turnsOf({ ...p, documents: p.documents.map((x) => (x.id === d.id ? doc : x)) }, d.id);
  const names = new Set(after.map((t) => t.name));
  const renamed = new Map<string, string>();
  if (before.length === after.length) before.forEach((t, i) => t.name !== after[i].name && !names.has(t.name) && renamed.set(t.name, after[i].name));
  const cases = p.cases.flatMap((c) => {
    if (!c.speakers.some((s) => s.doc === d.id && renamed.has(s.name))) return [];
    const taken = new Set(p.cases.flatMap((x) => x.speakers.filter((s) => s.doc === d.id && !renamed.has(s.name)).map((s) => s.name)));
    return [{ ...c, speakers: c.speakers.flatMap((s) => (s.doc !== d.id || !renamed.has(s.name) ? [s] : taken.has(renamed.get(s.name)!) ? [] : [{ ...s, name: renamed.get(s.name)! }])) }];
  });

  const cut = (s: string) => (s.length > 300 ? `${s.slice(0, 300)}…` : s);
  const log = [{ at: now(), user: o.user, action: 'correct text', detail: `${d.name}${spots.length > 1 ? ` (${spots.length} places)` : ''}: "${cut(old)}" → "${cut(next)}"` }];
  return { change: { upsert: { documents: [doc], ...(codings.length ? { codings } : {}), ...(cases.length ? { cases } : {}) }, log }, places: spots.length };
}

/**
 * Code a span. A confirmed coding by the same coder with the same code that overlaps or touches is extended
 * instead of adding a second one, as in NVivo.
 */
export function codeSpan(
  p: Project,
  o: { doc: string; start: number; end: number; code: string; user: string; status?: Coding['status']; rationale?: string },
): { coding: Coding; change: Change } {
  const d = p.documents.find((x) => x.id === o.doc);
  if (!d) throw new UserError('Document not found.', '找不到这个文档。');
  if (!p.codes.some((c) => c.id === o.code)) throw new UserError('Code not found.', '找不到这个码。');
  if (!p.users.some((u) => u.id === o.user)) throw new UserError('Unknown coder.', '未知的编码者。');
  const [start, end] = trimSpan(d.text, o.start, o.end);
  if (end <= start) throw new UserError('Select some text first.', '请先选中一段文字。');
  if (p.codings.length >= LIMITS.codings) throw new UserError('This project has reached the limit of codings.', '这个项目的编码数量已达上限。');
  const status = o.status ?? 'confirmed';
  const base: Coding = { id: newId(), doc: o.doc, start, end, code: o.code, user: o.user, created: now(), status, rationale: (o.rationale ?? '').slice(0, 4000) };
  const same = p.codings.filter((k) => k.doc === o.doc && k.code === o.code && k.user === o.user && k.status === status && k.start <= end && k.end >= start);
  if (!same.length) return { coding: base, change: { upsert: { codings: [base] } } };
  const first = same.reduce((a, b) => (a.start <= b.start ? a : b));
  const merged: Coding = {
    ...first,
    start: Math.min(start, ...same.map((k) => k.start)),
    end: Math.max(end, ...same.map((k) => k.end)),
    rationale: [...new Set([...same.map((k) => k.rationale), base.rationale].filter(Boolean))].join(' / ').slice(0, 4000),
  };
  return { coding: merged, change: { upsert: { codings: [merged] }, remove: { codings: same.filter((k) => k.id !== first.id).map((k) => k.id) } } };
}

/** Remove a code from part of a text: codings by this coder are cut around the span (or removed). */
export function uncodeSpan(p: Project, o: { doc: string; start: number; end: number; code: string; user?: string }): Change {
  const ups: Coding[] = [];
  const rem: string[] = [];
  for (const k of p.codings) {
    if (k.doc !== o.doc || k.code !== o.code || (o.user && k.user !== o.user) || k.end <= o.start || k.start >= o.end) continue;
    rem.push(k.id);
    if (k.start < o.start) ups.push({ ...k, id: newId(), end: o.start });
    if (k.end > o.end) ups.push({ ...k, id: newId(), start: o.end });
  }
  return { upsert: { codings: ups }, remove: { codings: rem } };
}

export function removeCodings(p: Project, ids: string[]): Change {
  const set = new Set(ids);
  return { remove: { codings: ids, memos: p.memos.filter((m) => m.target.kind === 'coding' && set.has(m.target.id ?? '')).map((m) => m.id) } };
}

// ---------- Finding quotes ----------

/** Positions in `text` where `quote` occurs, ignoring differences in white space, quotation marks and dashes. */
export function findQuote(text: string, quote: string): [number, number][] {
  const fold = (c: string) =>
    /[‘’‚‛′`´]/.test(c) ? "'" : /[“”„‟″«»「」『』]/.test(c) ? '"' : /[‐-―−]/.test(c) ? '-' : c === '…' ? '...' : c.toLowerCase();
  // Text without white space, with a map back to original positions
  const chars: string[] = [];
  const pos: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (/\s/.test(c)) continue;
    const f = fold(c);
    for (const x of f) (chars.push(x), pos.push(i));
  }
  const hay = chars.join('');
  const needle = [...quote.normalize('NFC')].filter((c) => !/\s/.test(c)).map(fold).join('');
  if (!needle) return [];
  const out: [number, number][] = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push([pos[i], pos[i + needle.length - 1] + 1]);
  return out;
}

export interface QuoteItem {
  document: string;
  quote: string;
  code: string;
  rationale?: string;
  occurrence?: number;
}

/** Suggestions from an AI assistant: each quote must be found in the document. Returns per-item results. */
export function suggestCodings(
  p: Project,
  items: QuoteItem[],
  ai: User,
  createCodes: boolean,
): { change: Change; results: { index: number; ok: boolean; id?: string; error?: string; code?: string; document?: string; start?: number; end?: number }[] } {
  let cur = p;
  let change: Change = {};
  const results: { index: number; ok: boolean; id?: string; error?: string; code?: string; document?: string; start?: number; end?: number }[] = [];
  items.forEach((it, index) => {
    try {
      const d = findDoc(cur, it.document);
      if (!d) throw new UserError(`No document "${it.document}". Call list_documents for the names.`);
      let c = findCode(cur, it.code);
      if (!c) {
        if (!createCodes) throw new UserError(`No code "${it.code}". Create it first (create_codes) or pass create_missing_codes: true.`);
        const parts = it.code.split(/\s*[›/>]\s*/).filter(Boolean);
        let parent: string | null = null;
        for (const part of parts) {
          const existing = cur.codes.find((x) => x.parent === parent && x.name.toLowerCase() === part.toLowerCase());
          if (existing) {
            parent = existing.id;
            continue;
          }
          const made = addCode(cur, { name: part, parent, user: ai.id });
          cur = applyChange(cur, made.change).project;
          change = mergeChanges(change, made.change);
          parent = made.code.id;
        }
        c = cur.codes.find((x) => x.id === parent)!;
      }
      const hits = findQuote(d.text, it.quote);
      if (!hits.length) throw new UserError(`The quote was not found in "${d.name}". Copy it exactly from read_document (it may span lines; spacing does not matter).`);
      const occ = it.occurrence ?? 1;
      if (hits.length > 1 && it.occurrence === undefined)
        throw new UserError(`The quote occurs ${hits.length} times in "${d.name}". Make it longer, or give occurrence (1 = first).`);
      if (occ < 1 || occ > hits.length) throw new UserError(`occurrence must be between 1 and ${hits.length}.`);
      const [start, end] = hits[occ - 1];
      const dup = cur.codings.find((k) => k.doc === d.id && k.code === c!.id && k.start === start && k.end === end && (k.user === ai.id || k.status === 'confirmed'));
      if (dup) throw new UserError(dup.status === 'confirmed' ? `This passage is already coded "${c.name}".` : `This suggestion was already made (id ${dup.id}).`);
      // A suggestion never changes another one: overlapping suggestions of the same code are refused
      const over = cur.codings.find((k) => k.doc === d.id && k.code === c!.id && k.user === ai.id && k.status === 'suggested' && k.start < end && k.end > start);
      if (over)
        throw new UserError(
          `This overlaps your suggestion ${over.id} for "${codePath(cur, c.id)}" ("${d.text.slice(over.start, over.end).slice(0, 60)}…"). Withdraw that one first (review_suggestions with decision "withdraw") or quote a separate passage.`,
        );
      const [s0, e0] = trimSpan(d.text, start, end);
      const coding: Coding = { id: newId(), doc: d.id, start: s0, end: e0, code: c.id, user: ai.id, created: now(), status: 'suggested', rationale: (it.rationale ?? '').slice(0, 4000) };
      const ch: Change = { upsert: { codings: [coding] } };
      cur = applyChange(cur, ch).project;
      change = mergeChanges(change, ch);
      results.push({ index, ok: true, id: coding.id, code: codePath(cur, c.id), document: d.name, start: s0, end: e0 });
    } catch (e) {
      results.push({ index, ok: false, error: (e as Error).message });
    }
  });
  return { change, results };
}

/** Accept or reject suggestions. Accepted ones become confirmed codings (still credited to the AI coder). */
/**
 * Accept or reject suggestions (the researcher's decision), or withdraw them (the assistant taking back its own).
 * `via` says how the decision was made ("in Qualsmith", or relayed by an assistant); it starts the log entry.
 */
export function reviewSuggestions(p: Project, ids: string[], decision: 'accept' | 'reject' | 'withdraw', reviewer: User, via: string): Change {
  const set = new Set(ids);
  const sug = p.codings.filter((k) => set.has(k.id) && k.status === 'suggested' && (decision !== 'withdraw' || k.user === reviewer.id));
  if (!sug.length) throw new UserError(decision === 'withdraw' ? 'None of these ids is an open suggestion of yours.' : 'No open suggestions with these ids.', '没有这些编号的待处理建议。');
  const t = now();
  const names = sug.map((k) => `${codePath(p, k.code)} @ ${p.documents.find((d) => d.id === k.doc)?.name} [${k.start}–${k.end}]`);
  const action = decision === 'accept' ? 'accept-suggestions' : decision === 'reject' ? 'reject-suggestions' : 'withdraw-suggestions';
  const log = [{ at: t, user: reviewer.id, action, detail: `${via}: ${sug.length} — ${names.slice(0, 30).join('; ')}${names.length > 30 ? '; …' : ''}`.slice(0, 8000) }];
  if (decision !== 'accept') return { remove: { codings: sug.map((k) => k.id) }, log };
  return { upsert: { codings: sug.map((k) => ({ ...k, status: 'confirmed' as const, reviewedBy: reviewer.id, reviewedAt: t })) }, log };
}

// ---------- Cases and attributes ----------

export function upsertCase(p: Project, o: { name: string; docs?: string[]; values?: Record<string, string>; id?: string }): { kase: Case; change: Change } {
  const name = cleanName(o.name);
  if (!name) throw new UserError('A case needs a name.', '个案需要一个名称。');
  const existing = (o.id && p.cases.find((c) => c.id === o.id)) || p.cases.find((c) => c.name.toLowerCase() === name.toLowerCase());
  const docs = o.docs ?? existing?.docs ?? [];
  for (const d of docs) if (!p.documents.some((x) => x.id === d)) throw new UserError('Document not found.', '找不到这个文档。');
  const kase: Case = { id: existing?.id ?? newId(), name, docs: [...new Set(docs)], speakers: existing?.speakers ?? [], values: { ...(existing?.values ?? {}), ...(o.values ?? {}) } };
  // A document belongs to at most one case
  const others = p.cases.filter((c) => c.id !== kase.id && c.docs.some((d) => kase.docs.includes(d))).map((c) => ({ ...c, docs: c.docs.filter((d) => !kase.docs.includes(d)) }));
  return { kase, change: { upsert: { cases: [kase, ...others] } } };
}

/** Give the turns of a speaker to a case: an existing one (id), a new one (`name`), or nobody. */
export function assignSpeaker(p: Project, doc: string, speaker: string, to: { id: string } | { name: string } | null): Change {
  if (!speakers(p, doc).some((s) => s.name === speaker)) throw new UserError(`No speaker “${speaker}” in this document. Speakers: ${speakers(p, doc).map((s) => s.name).join(', ') || 'none found'}.`, `这份文档里没有发言人“${speaker}”。已识别的发言人：${speakers(p, doc).map((s) => s.name).join('、') || '无'}。`);
  const free = p.cases.filter((c) => c.speakers.some((s) => s.doc === doc && s.name === speaker)).map((c) => ({ ...c, speakers: c.speakers.filter((s) => s.doc !== doc || s.name !== speaker) }));
  if (!to) return { upsert: { cases: free } };
  const at = (c: Case) => free.find((x) => x.id === c.id) ?? c;
  let kase: Case | undefined = 'id' in to ? p.cases.find((c) => c.id === to.id) : p.cases.find((c) => c.name.toLowerCase() === cleanName(to.name).toLowerCase());
  if (!kase && 'id' in to) throw new UserError('Case not found.', '找不到这个个案。');
  kase ??= { id: newId(), name: cleanName((to as { name: string }).name) || speaker, docs: [], speakers: [], values: {} };
  const next: Case = { ...at(kase), speakers: [...at(kase).speakers, { doc, name: speaker }] };
  return { upsert: { cases: [...free.filter((c) => c.id !== next.id), next] } };
}

/** A case for each speaker of a document; people who have a case already (same name) keep it. The document as a whole then belongs to nobody. */
export function casesForSpeakers(p: Project, doc: string, names: string[]): Change {
  let change: Change = { upsert: { cases: p.cases.filter((c) => c.docs.includes(doc)).map((c) => ({ ...c, docs: c.docs.filter((d) => d !== doc) })) } };
  let cur = applyChange(p, change).project;
  for (const name of names) {
    if (cur.cases.some((c) => c.speakers.some((s) => s.doc === doc && s.name === name))) continue;
    const ch = assignSpeaker(cur, doc, name, { name });
    cur = applyChange(cur, ch).project;
    change = mergeChanges(change, ch);
  }
  return change;
}

const ASKS = /^(mod(erator)?|int(erviewer)?|i|iv|facilitator|host|researcher|q|interviewer \d+|moderator \d+|主持人?|访谈者|采访者|访问者|研究者|提问者|访|问)\.?$/i;
/** Documents in which three or more people speak; `people` are those who do not ask the questions. */
export function groupDocuments(p: Project): { doc: Doc; people: string[]; free: string[] }[] {
  return p.documents.flatMap((doc) => {
    const all = speakers(p, doc.id).map((s) => s.name);
    const people = all.filter((s) => !ASKS.test(s));
    if (all.length < 3 || people.length < 2) return [];
    const has = speakerCases(p, doc.id);
    return [{ doc, people, free: people.filter((s) => !has.has(s)) }];
  });
}

/** Change where a passage starts or ends. */
export function resizeCoding(p: Project, codingId: string, start: number, end: number): Change {
  const k = p.codings.find((x) => x.id === codingId);
  if (!k) throw new UserError('Passage not found.', '找不到这个段落。');
  const d = p.documents.find((x) => x.id === k.doc)!;
  const [s, e] = trimSpan(d.text, start, end);
  if (e <= s) throw new UserError('Select some text first.', '请先选中一段文字。');
  if (e <= k.start || s >= k.end) throw new UserError('The selected text does not touch this passage. Select its new extent.', '选中的文字和这个段落没有交集。请选中它新的范围。');
  // Others of the same coder and code that the new extent reaches are joined
  const same = p.codings.filter((x) => x.id !== k.id && x.doc === k.doc && x.code === k.code && x.user === k.user && x.status === k.status && x.start <= e && x.end >= s);
  return { upsert: { codings: [{ ...k, start: Math.min(s, ...same.map((x) => x.start)), end: Math.max(e, ...same.map((x) => x.end)) }] }, ...(same.length ? { remove: { codings: same.map((x) => x.id) } } : {}) };
}

/** One case per document (named after the document), for documents not in a case yet. */
export function casesForDocuments(p: Project, docIds: string[]): Change {
  let cur = p;
  let change: Change = {};
  for (const id of docIds) {
    const d = cur.documents.find((x) => x.id === id);
    if (!d || cur.cases.some((c) => c.docs.includes(id) || c.speakers.some((s) => s.doc === id))) continue;
    let name = d.name.replace(/\.[a-z0-9]+$/i, '').slice(0, LIMITS.name) || 'Case';
    for (let k = 2; cur.cases.some((c) => c.name.toLowerCase() === name.toLowerCase()); k++) name = `${d.name.replace(/\.[a-z0-9]+$/i, '')} (${k})`;
    const r = upsertCase(cur, { name, docs: [id] });
    cur = applyChange(cur, r.change).project;
    change = mergeChanges(change, r.change);
  }
  return change;
}

export function addVariable(p: Project, name: string, type: Variable['type'] = 'text'): { variable: Variable; change: Change } {
  const n = cleanName(name);
  if (!n) throw new UserError('An attribute needs a name.', '属性需要一个名称。');
  const hit = p.variables.find((v) => v.name.toLowerCase() === n.toLowerCase());
  if (hit) return { variable: hit, change: {} };
  const variable: Variable = { id: newId(), name: n, type };
  return { variable, change: { upsert: { variables: [variable] } } };
}

const words = (s: string) => s.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether all words of the shorter name appear in the longer one ("Hana" in "P01 Hana"; not "Han"). */
const nameWithin = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)].sort((m, n) => m.length - n.length);
  // Chinese names are often written together with other words (小林访谈)
  return x.length > 0 && x.every((w) => y.some((v) => v === w || (/^[\u3400-\u9fff]{2,}$/.test(w) && v.includes(w))));
};

/** The existing case a table row means: same name, or the only case whose name or document contains it. */
function matchCase(p: Project, name: string): Case | undefined {
  const same = p.cases.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (same) return same;
  const near = p.cases.filter((c) => nameWithin(c.name, name) || c.docs.some((d) => nameWithin(p.documents.find((x) => x.id === d)?.name.replace(/\.[a-z0-9]+$/i, '') ?? '', name)));
  return near.length === 1 ? near[0] : undefined;
}

export interface TableImport {
  change: Change;
  /** Rows added to a case that existed: [name in the table, name of the case] */
  matched: [string, string][];
  /** New cases, and which of them have no document */
  created: string[];
  withoutDocument: string[];
}

/** Attribute table rows (first column = case name) → cases and attributes. Documents are matched by name when a case has none. */
export function casesFromTable(p: Project, header: string[], rows: string[][]): TableImport {
  const matched: [string, string][] = [];
  const created: string[] = [];
  const withoutDocument: string[] = [];
  let cur = p;
  let change: Change = {};
  const vars: string[] = [];
  for (const h of header.slice(1)) {
    const r = addVariable(cur, h || 'Attribute');
    cur = applyChange(cur, r.change).project;
    change = mergeChanges(change, r.change);
    vars.push(r.variable.id);
  }
  for (const row of rows) {
    const name = String(row[0] ?? '').trim();
    if (!name) continue;
    const values: Record<string, string> = {};
    vars.forEach((v, i) => {
      const x = String(row[i + 1] ?? '').trim();
      if (x) values[v] = x;
    });
    const existing = matchCase(cur, name);
    const free = cur.documents.filter((d) => !cur.cases.some((c) => c.docs.includes(d.id)));
    const docs = existing?.docs.length ? existing.docs : free.filter((d) => nameWithin(d.name.replace(/\.[a-z0-9]+$/i, ''), name)).map((d) => d.id);
    const r = upsertCase(cur, { id: existing?.id, name: existing?.name ?? name, values, docs });
    cur = applyChange(cur, r.change).project;
    change = mergeChanges(change, r.change);
    // A person without a document of their own may speak in a group
    let speaks = r.kase.speakers.length > 0;
    if (!docs.length)
      for (const g of groupDocuments(cur)) {
        const hit = g.free.filter((s) => s.toLowerCase() === name.toLowerCase());
        const near = hit.length ? hit : g.free.filter((s) => nameWithin(s, name));
        if (near.length !== 1) continue;
        const ch = assignSpeaker(cur, g.doc.id, near[0], { id: r.kase.id });
        cur = applyChange(cur, ch).project;
        change = mergeChanges(change, ch);
        speaks = true;
      }
    if (existing) matched.push([name, existing.name]);
    else {
      created.push(name);
      if (!docs.length && !speaks) withoutDocument.push(name);
    }
  }
  // Fix up variable types: numbers if every value is a number
  for (const v of vars) {
    const vals = cur.cases.map((c) => c.values[v]).filter((x) => x !== undefined && x !== '');
    if (vals.length && vals.every((x) => /^-?\d+(\.\d+)?$/.test(x!))) {
      const vv = cur.variables.find((x) => x.id === v)!;
      if (vv.type !== 'number') change = mergeChanges(change, { upsert: { variables: [{ ...vv, type: 'number' }] } });
    }
  }
  return { change, matched, created, withoutDocument };
}

// ---------- Memos ----------

export function writeMemo(p: Project, o: { target: MemoTarget; text: string; title?: string; user: string; id?: string }): { memo: Memo; change: Change } {
  const t = o.target;
  if (t.kind !== 'project') {
    const ok =
      (t.kind === 'document' && p.documents.some((x) => x.id === t.id)) ||
      (t.kind === 'code' && p.codes.some((x) => x.id === t.id)) ||
      (t.kind === 'coding' && p.codings.some((x) => x.id === t.id)) ||
      (t.kind === 'case' && p.cases.some((x) => x.id === t.id));
    if (!ok) throw new UserError('The memo target was not found.', '找不到备忘所属的对象。');
  }
  const existing = o.id ? p.memos.find((m) => m.id === o.id) : undefined;
  if (o.text.length > LIMITS.memo) throw new UserError(`A memo can have at most ${LIMITS.memo} characters.`, `备忘最多 ${LIMITS.memo} 个字符。`);
  const memo: Memo = { id: existing?.id ?? newId(), title: (o.title ?? existing?.title ?? '').slice(0, LIMITS.name), text: o.text.slice(0, LIMITS.memo), target: { kind: t.kind, ...(t.kind === 'project' ? {} : { id: t.id }) }, user: existing?.user ?? o.user, modified: now() };
  return { memo, change: { upsert: { memos: [memo] } } };
}
