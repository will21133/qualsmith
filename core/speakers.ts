// Who speaks where in a transcript, and to which case a passage belongs.
// Recognised labels at the start of a line: "Leo:", "[00:12:31] Leo:", "Leo (00:12):", "小林：", "**Leo:**" (Markdown), and a line of its own "Leo 00:12:31".
import type { Case, Doc, Project } from './model.ts';

export interface Turn {
  name: string;
  /** Start of the line with the label */
  start: number;
  /** Start of what is said */
  text: number;
  /** End of the turn (exclusive) */
  end: number;
}

const CLOCK = '\\d{1,2}:\\d{2}(?::\\d{2})?(?:[.,]\\d{1,3})?';
const TIME = `[\\[(（【<]?\\s*${CLOCK}(?:\\s*(?:-->|[-–—])\\s*${CLOCK})?\\s*[\\])）】>]?`;
const NAME = '[\\p{L}\\p{N}][^\\n:：\\[\\]?!;,"“”。，？！；、]{0,39}?';
const BOLD = '(?:\\*\\*|__)?';
const LABEL = new RegExp(`^[ \\t]*${BOLD}(${TIME}[ \\t]*[-–—]?[ \\t]*)?${BOLD}(${NAME})${BOLD}[ \\t]*(${TIME}[ \\t]*)?${BOLD}[:：]${BOLD}(?!\\d\\d)[ \\t]*`, 'u');
/** Name and time on a line of their own, as Teams and Zoom write them */
const HEADING = new RegExp(`^[ \\t]*(?:(${NAME})[ \\t]+${TIME}|${TIME}[ \\t]+(${NAME}))[ \\t]*$`, 'u');

interface Hit {
  name: string;
  start: number;
  text: number;
  timed: boolean;
}

function hits(text: string): Hit[] {
  const out: Hit[] = [];
  let i = 0;
  while (i < text.length) {
    const j = text.indexOf('\n', i);
    const end = j < 0 ? text.length : j;
    const line = text.slice(i, Math.min(end, i + 160));
    const m = line.match(LABEL);
    if (m && /\p{L}/u.test(m[2]) && m[2].trim().split(/\s+/).length <= 5) out.push({ name: m[2].trim(), start: i, text: i + m[0].length, timed: !!(m[1] || m[3]) });
    else if (end - i <= 90) {
      const h = line.match(HEADING);
      const name = (h?.[1] ?? h?.[2])?.trim();
      if (name && /\p{L}/u.test(name) && name.split(/\s+/).length <= 5) out.push({ name, start: i, text: end, timed: true });
    }
    if (j < 0) break;
    i = j + 1;
  }
  return out;
}

const looksLikeName = (s: string) => /^[\p{Lu}\p{Lo}\p{N}]/u.test(s) && s.split(/\s+/).length <= 3;
const cache = new WeakMap<object, Map<string, Turn[]>>();

/** Turns of every document. A label counts as a speaker when it occurs at least twice in the project, or once among other speakers. */
function allTurns(documents: Doc[]): Map<string, Turn[]> {
  const old = cache.get(documents);
  if (old) return old;
  const found = new Map(documents.map((d) => [d.id, hits(d.text)]));
  const n = new Map<string, number>();
  for (const l of found.values()) for (const h of l) n.set(h.name, (n.get(h.name) ?? 0) + 1);
  const out = new Map<string, Turn[]>();
  for (const d of documents) {
    const l = found.get(d.id)!;
    const sure = l.filter((h) => n.get(h.name)! > 1);
    const first = sure[0]?.start ?? Infinity;
    // In a transcript with time stamps, only lines with one are labels
    const timed = sure.length > 0 && sure.filter((h) => h.timed).length > sure.length / 2;
    const use = l.filter((h) => (n.get(h.name)! > 1 ? !timed || h.timed : h.start > first && looksLikeName(h.name) && (!timed || h.timed)));
    out.set(
      d.id,
      use.map((h, i) => ({ name: h.name, start: h.start, text: h.text, end: i + 1 < use.length ? use[i + 1].start : d.text.length })),
    );
  }
  cache.set(documents, out);
  return out;
}

export const turnsOf = (p: Project, doc: string): Turn[] => allTurns(p.documents).get(doc) ?? [];

/** Speakers of one document or of the whole project, with the number of turns, most first. */
export function speakers(p: Project, doc?: string): { name: string; turns: number }[] {
  const n = new Map<string, number>();
  for (const d of p.documents) if (!doc || d.id === doc) for (const t of turnsOf(p, d.id)) n.set(t.name, (n.get(t.name) ?? 0) + 1);
  return [...n].map(([name, turns]) => ({ name, turns })).sort((a, b) => b.turns - a.turns);
}

/** Speakers whose words lie in a span. */
export function speakersIn(p: Project, doc: string, start: number, end: number): string[] {
  const l = turnsOf(p, doc);
  let lo = 0;
  let hi = l.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (l[m].end <= start) lo = m + 1;
    else hi = m;
  }
  const out: string[] = [];
  const text = p.documents.find((d) => d.id === doc)?.text ?? '';
  for (let i = lo; i < l.length && l[i].start < end; i++) if (!out.includes(l[i].name) && text.slice(Math.max(start, l[i].text), Math.min(end, l[i].end)).trim()) out.push(l[i].name);
  return out;
}

const owners = new WeakMap<object, { doc: Map<string, Case>; speaker: Map<string, Map<string, Case>> }>();
function ownersOf(p: Project) {
  let o = owners.get(p.cases);
  if (!o) {
    o = { doc: new Map(), speaker: new Map() };
    for (const c of p.cases) {
      for (const d of c.docs) if (!o.doc.has(d)) o.doc.set(d, c);
      for (const s of c.speakers) {
        const m = o.speaker.get(s.doc) ?? new Map<string, Case>();
        o.speaker.set(s.doc, m);
        if (!m.has(s.name)) m.set(s.name, c);
      }
    }
    owners.set(p.cases, o);
  }
  return o;
}

/** Whether the words of a document are shared out among cases by speaker. */
export const bySpeaker = (p: Project, doc: string): boolean => ownersOf(p).speaker.has(doc);
export const speakerCases = (p: Project, doc: string): Map<string, Case> => ownersOf(p).speaker.get(doc) ?? new Map();

/** The cases a passage belongs to: those of the people who speak in it, else the case of the document. */
export function casesIn(p: Project, doc: string, start: number, end: number): Case[] {
  const o = ownersOf(p);
  const whole = o.doc.get(doc);
  const m = o.speaker.get(doc);
  if (!m) return whole ? [whole] : [];
  const out: Case[] = [];
  const who = speakersIn(p, doc, start, end);
  for (const w of who) {
    const c = m.get(w) ?? whole;
    if (c && !out.includes(c)) out.push(c);
  }
  return who.length ? out : whole ? [whole] : [];
}

/** All cases with words in a document. */
export function casesOfDoc(p: Project, doc: string): Case[] {
  const o = ownersOf(p);
  const whole = o.doc.get(doc);
  return [...new Set([...(whole ? [whole] : []), ...(o.speaker.get(doc)?.values() ?? [])])];
}
