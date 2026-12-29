// Qualsmith project model.
//
// A project holds documents (plain text), a code tree, codings (a span of a document tagged with a code),
// cases with attributes, memos, coders (people and AI assistants) and an audit log.
// Positions are UTF-16 offsets into the document text (JavaScript string indices), half-open [start, end).
// REFI-QDA export converts them to Unicode code points.
//
// Every change is a Change: entities to upsert and ids to remove, by collection. applyChange returns the
// inverse Change, which gives undo for free and lets the service apply changes from the interface and
// from an AI assistant to the latest version of the file without conflicts.
import { z } from 'zod';

export const APP_VERSION = '0.1.5';
export const FILE_EXT = '.qualsmith';
export const FORMAT = 'qualsmith';

export class UserError extends Error {
  zh: string;
  constructor(en: string, zh?: string) {
    super(en);
    this.zh = zh ?? en;
  }
}

/** With several files at once, a message must say which file it is about. */
export const aboutFile = (name: string, message: string): string => (message.includes(name) ? message : `${name}: ${message}`);

export function asUserError(e: unknown): UserError {
  if (e instanceof UserError) return e;
  return new UserError(`Unexpected error: ${(e as Error)?.message ?? e}`, `意外错误：${(e as Error)?.message ?? e}`);
}

export const LIMITS = { name: 200, description: 20_000, text: 5_000_000, documents: 2000, codes: 5000, codings: 200_000, memo: 100_000 };

const id = z.string().min(1).max(80);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const time = z.string().max(40);

export const userSchema = z.object({ id, name: z.string().min(1).max(LIMITS.name), kind: z.enum(['human', 'ai']) });
export const codeSchema = z.object({
  id,
  name: z.string().min(1).max(LIMITS.name),
  color,
  description: z.string().max(LIMITS.description).default(''),
  parent: id.nullable().default(null),
  created: time,
  createdBy: id,
});
export const documentSchema = z.object({
  id,
  name: z.string().min(1).max(LIMITS.name),
  text: z.string().max(LIMITS.text),
  source: z.string().max(400).default(''),
  created: time,
});
export const codingSchema = z.object({
  id,
  doc: id,
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  code: id,
  user: id,
  created: time,
  status: z.enum(['confirmed', 'suggested']),
  rationale: z.string().max(4000).default(''),
  reviewedBy: id.optional(),
  reviewedAt: time.optional(),
});
export const variableSchema = z.object({ id, name: z.string().min(1).max(LIMITS.name), type: z.enum(['text', 'number']) });
export const caseSchema = z.object({
  id,
  name: z.string().min(1).max(LIMITS.name),
  docs: z.array(id).default([]),
  /** Turns of one speaker in a document with several people (focus group) */
  speakers: z.array(z.object({ doc: id, name: z.string().min(1).max(LIMITS.name) })).default([]),
  values: z.record(z.string(), z.string().max(1000)).default({}),
});
export const memoTargetSchema = z.object({ kind: z.enum(['project', 'document', 'code', 'coding', 'case']), id: id.optional() });
export const memoSchema = z.object({
  id,
  title: z.string().max(LIMITS.name).default(''),
  text: z.string().max(LIMITS.memo),
  target: memoTargetSchema,
  user: id,
  modified: time,
});
export const logSchema = z.object({ at: time, user: id, action: z.string().max(80), detail: z.string().max(8000) });

export const projectSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(1),
  name: z.string().min(1).max(LIMITS.name),
  description: z.string().max(LIMITS.description).default(''),
  /** Whether AI assistants (through MCP) may read and suggest in this project. Off by default. */
  aiAccess: z.boolean().default(false),
  users: z.array(userSchema),
  codes: z.array(codeSchema),
  documents: z.array(documentSchema),
  codings: z.array(codingSchema),
  variables: z.array(variableSchema),
  cases: z.array(caseSchema),
  memos: z.array(memoSchema),
  log: z.array(logSchema),
});

export type User = z.infer<typeof userSchema>;
export type Code = z.infer<typeof codeSchema>;
export type Doc = z.infer<typeof documentSchema>;
export type Coding = z.infer<typeof codingSchema>;
export type Variable = z.infer<typeof variableSchema>;
export type Case = z.infer<typeof caseSchema>;
export type Memo = z.infer<typeof memoSchema>;
export type MemoTarget = z.infer<typeof memoTargetSchema>;
export type LogEntry = z.infer<typeof logSchema>;
export type Project = z.infer<typeof projectSchema>;

export const COLLECTIONS = ['users', 'codes', 'documents', 'codings', 'variables', 'cases', 'memos'] as const;
export type Collection = (typeof COLLECTIONS)[number];
type EntityOf<C extends Collection> = Project[C][number];

export interface Change {
  set?: { name?: string; description?: string; aiAccess?: boolean };
  upsert?: { [C in Collection]?: EntityOf<C>[] };
  remove?: { [C in Collection]?: string[] };
  /** Order of the entities after the change, so that undo puts deleted ones back in their place. */
  order?: { [C in Collection]?: string[] };
  /** Audit entries appended by this change (never removed by undo). */
  log?: LogEntry[];
}

export const changeSchema = z.object({
  set: z.object({ name: z.string().min(1).max(LIMITS.name).optional(), description: z.string().max(LIMITS.description).optional(), aiAccess: z.boolean().optional() }).optional(),
  upsert: z
    .object({
      users: z.array(userSchema).optional(),
      codes: z.array(codeSchema).optional(),
      documents: z.array(documentSchema).optional(),
      codings: z.array(codingSchema).optional(),
      variables: z.array(variableSchema).optional(),
      cases: z.array(caseSchema).optional(),
      memos: z.array(memoSchema).optional(),
    })
    .optional(),
  // Every collection optional (z.record with enum keys would require all of them)
  remove: z.object(Object.fromEntries(COLLECTIONS.map((c) => [c, z.array(id).optional()])) as Record<Collection, z.ZodOptional<z.ZodArray<typeof id>>>).optional(),
  order: z.object(Object.fromEntries(COLLECTIONS.map((c) => [c, z.array(id).optional()])) as Record<Collection, z.ZodOptional<z.ZodArray<typeof id>>>).optional(),
  log: z.array(logSchema).optional(),
});

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

/** Colours for new codes: distinct, readable as a highlight. */
export const PALETTE = ['#2f6fdf', '#d9534f', '#2a9d62', '#e08a1e', '#8a4fd1', '#1f9eb3', '#c2457a', '#7a8a1f', '#b8642e', '#4b5fc0', '#3d8f7a', '#a5452f'];
export function nextColor(p: Project): string {
  const used = new Map<string, number>();
  for (const c of p.codes) used.set(c.color.toLowerCase(), (used.get(c.color.toLowerCase()) ?? 0) + 1);
  let best = PALETTE[0];
  let bestN = Infinity;
  for (const c of PALETTE) {
    const n = used.get(c) ?? 0;
    if (n < bestN) (best = c), (bestN = n);
  }
  return best;
}

export function emptyProject(name = 'New project', coder = 'Me'): Project {
  return {
    format: FORMAT,
    version: 1,
    name,
    description: '',
    aiAccess: false,
    users: [{ id: newId(), name: coder, kind: 'human' }],
    codes: [],
    documents: [],
    codings: [],
    variables: [],
    cases: [],
    memos: [],
    log: [],
  };
}

export function parseProject(raw: unknown): Project {
  const r = projectSchema.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new UserError(`This is not a valid Qualsmith project (${i?.path.join('.')}: ${i?.message}).`, `这不是有效的 Qualsmith 项目（${i?.path.join('.')}：${i?.message}）。`);
  }
  return repair(r.data);
}

/** Remove dangling references so the project is always consistent (after merges of concurrent changes). */
export function repair(p: Project): Project {
  const docs = new Map(p.documents.map((d) => [d.id, d]));
  const codes = new Set(p.codes.map((c) => c.id));
  const users = new Set(p.users.map((u) => u.id));
  let changed = false;
  // Parents must exist and must not form a cycle
  const parentOf = new Map(p.codes.map((c) => [c.id, c.parent]));
  const fixedCodes = p.codes.map((c) => {
    let parent = c.parent && codes.has(c.parent) ? c.parent : null;
    if (parent) {
      const seen = new Set([c.id]);
      for (let q: string | null = parent; q; q = parentOf.get(q) ?? null) {
        if (seen.has(q)) {
          parent = null;
          break;
        }
        seen.add(q);
      }
    }
    if (parent !== c.parent) {
      changed = true;
      parentOf.set(c.id, parent);
      return { ...c, parent };
    }
    return c;
  });
  const codings = p.codings.filter((k) => {
    const d = docs.get(k.doc);
    const ok = !!d && codes.has(k.code) && users.has(k.user) && k.start < k.end && k.end <= d.text.length;
    if (!ok) changed = true;
    return ok;
  });
  const codingIds = new Set(codings.map((k) => k.id));
  const caseIds = new Set(p.cases.map((c) => c.id));
  const taken = new Set<string>();
  const cases = p.cases.map((c) => {
    const docsOk = c.docs.filter((d, i, a) => docs.has(d) && a.indexOf(d) === i);
    // A speaker of a document belongs to one case
    const speakers = c.speakers.filter((s) => docs.has(s.doc) && !taken.has(`${s.doc}|${s.name}`) && taken.add(`${s.doc}|${s.name}`));
    if (docsOk.length !== c.docs.length || speakers.length !== c.speakers.length) {
      changed = true;
      return { ...c, docs: docsOk, speakers };
    }
    return c;
  });
  const memos = p.memos.filter((m) => {
    const t = m.target;
    const ok =
      t.kind === 'project' ||
      (t.kind === 'document' && docs.has(t.id ?? '')) ||
      (t.kind === 'code' && codes.has(t.id ?? '')) ||
      (t.kind === 'coding' && codingIds.has(t.id ?? '')) ||
      (t.kind === 'case' && caseIds.has(t.id ?? ''));
    if (!ok) changed = true;
    return ok;
  });
  return changed ? { ...p, codes: fixedCodes, codings, cases, memos } : p;
}

/** Apply a change; returns the new project and the change that undoes it. */
export function applyChange(p: Project, ch: Change): { project: Project; inverse: Change } {
  const inverse: Change = { upsert: {}, remove: {} };
  const next: Project = { ...p };
  if (ch.set) {
    inverse.set = {};
    for (const k of ['name', 'description', 'aiAccess'] as const) {
      if (ch.set[k] === undefined) continue;
      (inverse.set as any)[k] = p[k];
      (next as any)[k] = ch.set[k];
    }
  }
  for (const c of COLLECTIONS) {
    const ups = (ch.upsert?.[c] ?? []) as { id: string }[];
    const rem = ch.remove?.[c] ?? [];
    if (!ups.length && !rem.length) continue;
    const list = p[c] as { id: string }[];
    const index = new Map(list.map((e, i) => [e.id, i]));
    const out = list.slice();
    const removed = new Set<string>();
    const invUp: { id: string }[] = [];
    const invRem: string[] = [];
    for (const rid of rem) {
      const i = index.get(rid);
      if (i === undefined || removed.has(rid)) continue;
      removed.add(rid);
      invUp.push(list[i]);
    }
    const added: { id: string }[] = [];
    for (const e of ups) {
      const i = index.get(e.id);
      if (i === undefined) {
        if (!invRem.includes(e.id)) invRem.push(e.id);
        added.push(e);
      } else {
        if (!removed.has(e.id)) invUp.push(list[i]);
        removed.delete(e.id);
        out[i] = e;
      }
    }
    const kept = out.filter((e) => !removed.has(e.id));
    // New entities with the same id given twice: the last wins
    const seen = new Set<string>();
    const fresh = added.reverse().filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))).reverse();
    (next as any)[c] = [...kept, ...fresh];
    if (invUp.length && c !== 'codings' && out.length > kept.length) (inverse.order ??= {})[c] = list.map((e) => e.id);
    if (invUp.length) (inverse.upsert as any)[c] = invUp;
    if (invRem.length) (inverse.remove as any)[c] = invRem;
  }
  for (const c of COLLECTIONS) {
    const order = ch.order?.[c];
    if (!order) continue;
    const at = new Map(order.map((x, i) => [x, i]));
    (next as any)[c] = [...(next[c] as { id: string }[])].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
  }
  if (ch.log?.length) next.log = [...p.log, ...ch.log];
  return { project: repair(next), inverse };
}

/** True when a change does nothing. */
export function isEmptyChange(ch: Change): boolean {
  if (ch.set && Object.values(ch.set).some((v) => v !== undefined)) return false;
  if (ch.log?.length) return false;
  for (const c of COLLECTIONS) if (ch.upsert?.[c]?.length || ch.remove?.[c]?.length) return false;
  return true;
}

/** Combine two changes into one (a then b). */
export function mergeChanges(a: Change, b: Change): Change {
  const out: Change = { set: { ...a.set, ...b.set }, upsert: {}, remove: {}, ...(a.order || b.order ? { order: { ...a.order, ...b.order } } : {}), log: [...(a.log ?? []), ...(b.log ?? [])] };
  for (const c of COLLECTIONS) {
    const ups = new Map<string, any>();
    const rem = new Set<string>();
    for (const ch of [a, b]) {
      for (const r of ch.remove?.[c] ?? []) (ups.delete(r), rem.add(r));
      for (const e of (ch.upsert?.[c] ?? []) as { id: string }[]) (rem.delete(e.id), ups.set(e.id, e));
    }
    if (ups.size) (out.upsert as any)[c] = [...ups.values()];
    if (rem.size) (out.remove as any)[c] = [...rem];
  }
  return out;
}

// ---------- Lookups ----------

export function codePath(p: Project, codeId: string, sep = ' › '): string {
  const by = new Map(p.codes.map((c) => [c.id, c]));
  const parts: string[] = [];
  for (let c = by.get(codeId); c && parts.length < 50; c = c.parent ? by.get(c.parent) : undefined) parts.unshift(c.name);
  return parts.join(sep);
}

/** The code and all codes below it. */
export function descendants(p: Project, codeId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const c of p.codes) if (c.parent) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c.id]);
  const out = new Set<string>([codeId]);
  const stack = [codeId];
  while (stack.length) for (const k of kids.get(stack.pop()!) ?? []) if (!out.has(k)) (out.add(k), stack.push(k));
  return out;
}

/** Codes in tree order (parents before children, siblings by name), with depth. */
export function codeTree(p: Project): { code: Code; depth: number }[] {
  const kids = new Map<string | null, Code[]>();
  for (const c of p.codes) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
  const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const out: { code: Code; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const c of (kids.get(parent) ?? []).sort((a, b) => coll.compare(a.name, b.name))) {
      out.push({ code: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function caseOfDoc(p: Project, docId: string): Case | undefined {
  return p.cases.find((c) => c.docs.includes(docId));
}

/** Find a code by id, exact path ("Parent › Child" or "Parent/Child") or name (case-insensitive). */
export function findCode(p: Project, ref: string): Code | undefined {
  const r = ref.trim();
  const byId = p.codes.find((c) => c.id === r);
  if (byId) return byId;
  const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const nr = norm(r);
  if (/[›/>]/.test(r)) {
    const want = nr.split(/\s*[›/>]\s*/).join(' › ');
    const hit = p.codes.find((c) => norm(codePath(p, c.id)) === want);
    if (hit) return hit;
  }
  const hits = p.codes.filter((c) => norm(c.name) === nr);
  return hits.length === 1 ? hits[0] : undefined;
}

export function findDoc(p: Project, ref: string): Doc | undefined {
  const r = ref.trim();
  const norm = (s: string) => s.normalize('NFC').toLowerCase().trim();
  return p.documents.find((d) => d.id === r) ?? p.documents.find((d) => norm(d.name) === norm(r)) ?? p.documents.find((d) => norm(d.name.replace(/\.[a-z0-9]+$/i, '')) === norm(r.replace(/\.[a-z0-9]+$/i, '')));
}

/** Normalise imported text: no BOM, LF line endings, NFC, no trailing spaces, at most one blank line in a row. */
export function normalizeText(s: string): string {
  return s
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t\u00A0]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\s+$/g, '');
}
