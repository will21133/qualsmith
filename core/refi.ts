// REFI-QDA project exchange (.qdpx: a zip with project.qde and a sources/ folder) and codebook exchange (.qdc).
// Standard 1.5, schema QDA-XML 1.0 (urn:QDA-XML:project:1.0). Positions in the standard are Unicode code
// points from 0; Qualsmith stores UTF-16 offsets, so they are converted here. Spans are written half-open.
import { APP_VERSION, codeTree, newId, now, normalizeText, type Case, type Coding, type Project, type User } from './model.ts';
import { speakerCases, speakersIn, turnsOf, type Turn } from './speakers.ts';
import { escapeXml, escapeAttr, parseXml, kids, kid, attr, elements, type XmlNode } from './xml.ts';

const GUID = /^\{?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\}?$/;
const xmlDate = (s: string) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s) ? s.replace(/\.\d+Z$/, 'Z') : new Date().toISOString().replace(/\.\d+Z$/, 'Z'));

/** UTF-16 offsets ↔ code points for one text. */
export function positionMap(text: string) {
  // Indices of the first unit of each astral character
  const highs: number[] = [];
  for (let i = 0; i < text.length - 1; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) (highs.push(i), i++);
    }
  }
  const countBelow = (arr: number[], x: number) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (arr[m] < x) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  // Code point index of each astral character
  const highCp = highs.map((h, k) => h - k);
  return {
    toCp: (u: number) => u - countBelow(highs, u - 1),
    toUnits: (cp: number) => cp + countBelow(highCp, cp),
    length: text.length - highs.length,
  };
}

export interface RefiFile {
  name: string;
  data: string;
}

/** Make a GUID from any id (ids that are already GUIDs are kept). */
function guidMap() {
  const m = new Map<string, string>();
  return (id: string) => {
    if (GUID.test(id)) return id.replace(/[{}]/g, '').toLowerCase();
    if (!m.has(id)) m.set(id, newId());
    return m.get(id)!;
  };
}

/**
 * The project as REFI-QDA files: project.qde and sources/<guid>.txt.
 * Suggestions that were not reviewed are left out (they are not part of the analysis).
 */
export function exportProject(p: Project): { files: RefiFile[]; report: string[] } {
  const g = guidMap();
  const report: string[] = [];
  const lines: string[] = [];
  const out = (s: string) => lines.push(s);
  const user = (id: string) => g(id);
  const firstUser = p.users[0]?.id ?? newId();
  out('<?xml version="1.0" encoding="UTF-8"?>');
  out(
    `<Project xmlns="urn:QDA-XML:project:1.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="urn:QDA-XML:project:1.0 http://schema.qdasoftware.org/versions/Project/v1.0/Project.xsd" name="${escapeAttr(p.name)}" origin="Qualsmith ${APP_VERSION}" creatingUserGUID="${user(firstUser)}" creationDateTime="${xmlDate(now())}">`,
  );
  // Users
  if (p.users.length) {
    out('<Users>');
    for (const u of p.users) out(`<User guid="${g(u.id)}" name="${escapeAttr(u.kind === 'ai' ? `${u.name} (AI)` : u.name)}"/>`);
    out('</Users>');
  }
  // Memos by target
  const memosOf = (kind: string, id?: string) => p.memos.filter((m) => m.target.kind === kind && (kind === 'project' || m.target.id === id));
  const noteRefs = (kind: string, id?: string) => memosOf(kind, id).map((m) => `<NoteRef targetGUID="${g(m.id)}"/>`).join('');
  // Codebook (nested)
  const tree = codeTree(p);
  if (tree.length) {
    out('<CodeBook><Codes>');
    const kidsOf = new Map<string | null, string[]>();
    for (const { code } of tree) kidsOf.set(code.parent, [...(kidsOf.get(code.parent) ?? []), code.id]);
    const byId = new Map(p.codes.map((c) => [c.id, c]));
    const write = (id: string) => {
      const c = byId.get(id)!;
      out(`<Code guid="${g(c.id)}" name="${escapeAttr(c.name)}" isCodable="true" color="${c.color}">`);
      if (c.description) out(`<Description>${escapeXml(c.description)}</Description>`);
      const refs = noteRefs('code', c.id);
      if (refs) out(refs);
      for (const k of kidsOf.get(id) ?? []) write(k);
      out('</Code>');
    };
    for (const k of kidsOf.get(null) ?? []) write(k);
    out('</Codes></CodeBook>');
  }
  const texts = new Map(p.documents.map((d) => [d.id, d.text]));
  const hasWords = (doc: string, t: Turn) => !!texts.get(doc)?.slice(t.text, t.end).trim();
  // Variables and cases
  if (p.variables.length) {
    out('<Variables>');
    for (const v of p.variables) out(`<Variable guid="${g(v.id)}" name="${escapeAttr(v.name)}" typeOfVariable="${v.type === 'number' ? 'Float' : 'Text'}"/>`);
    out('</Variables>');
  }
  if (p.cases.length) {
    out('<Cases>');
    for (const c of p.cases) {
      out(`<Case guid="${g(c.id)}" name="${escapeAttr(c.name)}">`);
      for (const v of p.variables) {
        const val = c.values[v.id];
        if (val === undefined || val === '') continue;
        const num = v.type === 'number' && /^-?\d+(\.\d+)?$/.test(val);
        out(`<VariableValue><VariableRef targetGUID="${g(v.id)}"/>${num ? `<FloatValue>${val}</FloatValue>` : `<TextValue>${escapeXml(val)}</TextValue>`}</VariableValue>`);
      }
      for (const d of c.docs) out(`<SourceRef targetGUID="${g(d)}"/>`);
      // One speaker's turns in a group: the case refers to them as selections
      for (const s of c.speakers) for (const t of turnsOf(p, s.doc)) if (t.name === s.name && hasWords(s.doc, t)) out(`<SelectionRef targetGUID="${g(`turn|${s.doc}|${t.start}`)}"/>`);
      out('</Case>');
    }
    out('</Cases>');
  }
  // Sources with selections: one PlainTextSelection per distinct span, one Coding per code and coder
  const files: RefiFile[] = [];
  const skipped = p.codings.filter((k) => k.status !== 'confirmed').length;
  if (skipped) report.push(`${skipped} unreviewed AI suggestion(s) were not exported.`);
  if (p.documents.length) {
    out('<Sources>');
    for (const d of p.documents) {
      const file = `${g(d.id)}.txt`;
      files.push({ name: `sources/${file}`, data: d.text });
      const pm = positionMap(d.text);
      out(`<TextSource guid="${g(d.id)}" name="${escapeAttr(d.name)}" plainTextPath="internal://${file}" creatingUser="${user(firstUser)}" creationDateTime="${xmlDate(d.created)}">`);
      const spans = new Map<string, Coding[]>();
      for (const k of p.codings) if (k.doc === d.id && k.status === 'confirmed') spans.set(`${k.start}:${k.end}`, [...(spans.get(`${k.start}:${k.end}`) ?? []), k]);
      const ordered = [...spans.values()].sort((a, b) => a[0].start - b[0].start || a[0].end - b[0].end);
      for (const ks of ordered) {
        const k0 = ks[0];
        const name = d.text.slice(k0.start, k0.end).replace(/\s+/g, ' ').slice(0, 60);
        out(`<PlainTextSelection guid="${newId()}" name="${escapeAttr(name)}" startPosition="${pm.toCp(k0.start)}" endPosition="${pm.toCp(k0.end)}" creatingUser="${user(k0.user)}" creationDateTime="${xmlDate(k0.created)}">`);
        const rationale = ks.map((k) => k.rationale).filter(Boolean);
        if (rationale.length) out(`<Description>${escapeXml(rationale.join('\n'))}</Description>`);
        for (const k of ks) out(`<Coding guid="${g(k.id)}" creatingUser="${user(k.user)}" creationDateTime="${xmlDate(k.created)}"><CodeRef targetGUID="${g(k.code)}"/>${noteRefs('coding', k.id)}</Coding>`);
        out('</PlainTextSelection>');
      }
      const linked = speakerCases(p, d.id);
      for (const t of turnsOf(p, d.id)) {
        if (!linked.has(t.name) || !hasWords(d.id, t)) continue;
        const end = t.end - (d.text.slice(t.text, t.end).length - d.text.slice(t.text, t.end).trimEnd().length);
        out(`<PlainTextSelection guid="${g(`turn|${d.id}|${t.start}`)}" name="${escapeAttr(t.name)}" startPosition="${pm.toCp(t.start)}" endPosition="${pm.toCp(end)}" creatingUser="${user(firstUser)}" creationDateTime="${xmlDate(d.created)}"/>`);
      }
      const refs = noteRefs('document', d.id);
      if (refs) out(refs);
      out('</TextSource>');
    }
    out('</Sources>');
  }
  if (p.memos.length) {
    out('<Notes>');
    for (const m of p.memos) {
      const title = m.title || (m.target.kind === 'case' ? `Memo on case ${p.cases.find((c) => c.id === m.target.id)?.name ?? ''}` : m.target.kind === 'code' ? `Memo on code ${p.codes.find((c) => c.id === m.target.id)?.name ?? ''}` : m.target.kind === 'document' ? `Memo on ${p.documents.find((d) => d.id === m.target.id)?.name ?? ''}` : m.target.kind === 'coding' ? 'Memo on a passage' : 'Memo').slice(0, 200);
      out(`<Note guid="${g(m.id)}" name="${escapeAttr(title)}" creatingUser="${user(m.user)}" creationDateTime="${xmlDate(m.modified)}"><PlainTextContent>${escapeXml(m.text)}</PlainTextContent></Note>`);
    }
    out('</Notes>');
    if (p.memos.some((m) => m.target.kind === 'case')) report.push('Memos on cases are exported as notes without a link (the standard has no memo link on cases).');
  }
  if (p.description) out(`<Description>${escapeXml(p.description)}</Description>`);
  const pr = noteRefs('project');
  if (pr) out(pr);
  out('</Project>');
  return { files: [{ name: 'project.qde', data: lines.join('\n') }, ...files], report };
}

/** The code book alone (.qdc). */
export function exportCodebook(p: Project): string {
  const g = guidMap();
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<CodeBook xmlns="urn:QDA-XML:codebook:1.0" origin="Qualsmith ${APP_VERSION}"><Codes>`];
  const kidsOf = new Map<string | null, string[]>();
  for (const { code } of codeTree(p)) kidsOf.set(code.parent, [...(kidsOf.get(code.parent) ?? []), code.id]);
  const byId = new Map(p.codes.map((c) => [c.id, c]));
  const write = (id: string) => {
    const c = byId.get(id)!;
    lines.push(`<Code guid="${g(c.id)}" name="${escapeAttr(c.name)}" isCodable="true" color="${c.color}">`);
    if (c.description) lines.push(`<Description>${escapeXml(c.description)}</Description>`);
    for (const k of kidsOf.get(id) ?? []) write(k);
    lines.push('</Code>');
  };
  for (const k of kidsOf.get(null) ?? []) write(k);
  lines.push('</Codes></CodeBook>');
  return lines.join('\n');
}

// ---------- Import ----------

export interface ImportResult {
  project: Project;
  /** What was not imported, and why (the standard asks importers to say). */
  report: string[];
}

const normColor = (c?: string) => {
  if (!c) return undefined;
  const m = c.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!m) return undefined;
  const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1];
  return `#${h.toLowerCase()}`;
};

/**
 * Read a REFI-QDA project. `readSource(path)` returns the text of a file inside the archive (by its name
 * after internal://), or undefined. Text and positions are taken as written; line endings are made LF
 * and positions moved accordingly.
 */
export function importProject(xml: string, readSource: (name: string) => string | undefined, coderName = 'Me'): ImportResult {
  const doc = parseXml(xml);
  const root = doc.children.find((c) => c.local === 'Project');
  if (!root) throw new Error('This is not a REFI-QDA project (no <Project> element).');
  const report: string[] = [];
  const origin = attr(root, 'origin') ?? '';
  const atlas = /atlas/i.test(origin);
  const t = now();
  const p: Project = {
    format: 'qualsmith',
    version: 1,
    name: (attr(root, 'name') || 'Imported project').slice(0, 200),
    description: kid(root, 'Description')?.text.trim() ?? '',
    aiAccess: false,
    users: [],
    codes: [],
    documents: [],
    codings: [],
    variables: [],
    cases: [],
    memos: [],
    log: [{ at: t, user: '', action: 'import', detail: `Imported from REFI-QDA (${origin || 'unknown software'})` }],
  };
  const id = (g?: string) => (g ? g.replace(/[{}]/g, '').toLowerCase() : newId());
  // Users
  const users = new Map<string, User>();
  for (const u of kids(kid(root, 'Users'), 'User')) {
    const user: User = { id: id(attr(u, 'guid')), name: (attr(u, 'name') || 'Coder').slice(0, 200), kind: /\(AI\)$/.test(attr(u, 'name') ?? '') ? 'ai' : 'human' };
    if (user.kind === 'ai') user.name = user.name.replace(/\s*\(AI\)$/, '');
    users.set(user.id, user);
  }
  const fallback: User = { id: newId(), name: coderName, kind: 'human' };
  const userOf = (g?: string): string => {
    const k = g ? id(g) : '';
    if (k && users.has(k)) return k;
    if (k) {
      // A creator that is not in <Users>
      users.set(k, { id: k, name: 'Unknown coder', kind: 'human' });
      return k;
    }
    users.set(fallback.id, fallback);
    return fallback.id;
  };
  // Notes: collected first, attached where they are referenced
  const notes = new Map<string, { title: string; text: string; user: string; modified: string }>();
  for (const n of kids(kid(root, 'Notes'), 'Note')) {
    const content = kid(n, 'PlainTextContent')?.text ?? readSource(String(attr(n, 'plainTextPath') ?? '').replace(/^internal:\/\//, '')) ?? '';
    notes.set(id(attr(n, 'guid')), { title: attr(n, 'name') ?? '', text: normalizeText(content), user: userOf(attr(n, 'creatingUser')), modified: attr(n, 'modifiedDateTime') ?? attr(n, 'creationDateTime') ?? t });
  }
  const usedNotes = new Set<string>();
  const attachNotes = (node: XmlNode, kind: 'project' | 'document' | 'code' | 'coding' | 'case', target?: string) => {
    for (const r of kids(node, 'NoteRef')) {
      const nid = id(attr(r, 'targetGUID'));
      const n = notes.get(nid);
      if (!n || usedNotes.has(nid)) continue;
      usedNotes.add(nid);
      p.memos.push({ id: nid, title: n.title.slice(0, 200), text: n.text.slice(0, 100_000), target: kind === 'project' ? { kind } : { kind, id: target }, user: n.user, modified: n.modified });
    }
  };
  // Codes
  const codeIds = new Set<string>();
  let folders = 0;
  const walk = (node: XmlNode, parent: string | null) => {
    for (const c of kids(node, 'Code')) {
      const cid = id(attr(c, 'guid'));
      if (codeIds.has(cid)) continue;
      codeIds.add(cid);
      if (attr(c, 'isCodable') === 'false') folders++;
      p.codes.push({
        id: cid,
        name: (attr(c, 'name') || 'Code').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Code',
        color: normColor(attr(c, 'color')) ?? '#2f6fdf',
        description: (kid(c, 'Description')?.text.trim() ?? '').slice(0, 20000),
        parent,
        created: t,
        createdBy: '',
      });
      attachNotes(c, 'code', cid);
      walk(c, cid);
    }
  };
  walk(kid(kid(root, 'CodeBook'), 'Codes') ?? ({ children: [] } as unknown as XmlNode), null);
  if (folders) report.push(`${folders} code folder(s) that cannot be applied to text were imported as ordinary codes.`);
  // Duplicate sibling names get a number, so codes stay distinguishable
  const seen = new Map<string, number>();
  for (const c of p.codes) {
    const k = `${c.parent}|${c.name.toLowerCase()}`;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > 1) c.name = `${c.name} (${n})`;
  }
  // Variables
  const varType = new Map<string, string>();
  for (const v of kids(kid(root, 'Variables'), 'Variable')) {
    const vid = id(attr(v, 'guid'));
    const tv = attr(v, 'typeOfVariable') ?? 'Text';
    varType.set(vid, tv);
    p.variables.push({ id: vid, name: (attr(v, 'name') || 'Attribute').slice(0, 200), type: tv === 'Integer' || tv === 'Float' ? 'number' : 'text' });
  }
  const valueOf = (vv: XmlNode): [string, string] | null => {
    const ref = kid(vv, 'VariableRef');
    if (!ref) return null;
    const vid = id(attr(ref, 'targetGUID'));
    if (!varType.has(vid)) return null;
    const val = elements(vv).find((c) => /Value$/.test(c.local));
    return val ? [vid, val.text.trim()] : null;
  };
  // Sources
  let dropped = 0;
  let badSel = 0;
  let dupes = 0;
  const seenCoding = new Set<string>();
  const kinds = new Map<string, number>();
  const docVars = new Map<string, Record<string, string>>();
  const selections = new Map<string, { doc: string; start: number; end: number }>();
  const bare = new Set<string>();
  const addText = (src: XmlNode, textNode: XmlNode | undefined, name: string): void => {
    const docId = id(attr(src, 'guid'));
    const holder = textNode ?? src;
    const path = String(attr(holder, 'plainTextPath') ?? '');
    let raw = kid(holder, 'PlainTextContent')?.text ?? (path ? readSource(path.replace(/^internal:\/\//, '')) : undefined);
    if (raw === undefined) {
      dropped++;
      report.push(`"${name}": its text was not found in the file, so it was not imported.`);
      return;
    }
    raw = raw.replace(/^\uFEFF/, '');
    // Positions: code points in the text as written (ATLAS.ti counts CR LF as one character)
    const lf = raw.replace(/\r\n?/g, '\n');
    const base = atlas ? lf : raw;
    const pm = positionMap(base);
    // Map from positions in `base` (UTF-16) to positions in the LF text
    const crs: number[] = [];
    if (!atlas) for (let i = 0; i < raw.length; i++) if (raw[i] === '\r' && raw[i + 1] === '\n') crs.push(i);
    const toLf = (u: number) => {
      let lo = 0;
      let hi = crs.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (crs[m] < u) lo = m + 1;
        else hi = m;
      }
      return u - lo;
    };
    const text = lf.replace(/\r/g, '\n');
    p.documents.push({ id: docId, name: name.slice(0, 200) || 'Document', text, source: 'REFI-QDA', created: attr(src, 'creationDateTime') ?? t });
    for (const sel of kids(holder, 'PlainTextSelection')) {
      const s0 = Number(attr(sel, 'startPosition'));
      const e0 = Number(attr(sel, 'endPosition'));
      if (!Number.isFinite(s0) || !Number.isFinite(e0) || s0 < 0 || e0 <= s0 || e0 > pm.length + 1) {
        badSel++;
        continue;
      }
      const start = toLf(pm.toUnits(s0));
      const end = Math.min(text.length, toLf(pm.toUnits(Math.min(e0, pm.length))));
      if (end <= start) {
        badSel++;
        continue;
      }
      const sid = id(attr(sel, 'guid'));
      selections.set(sid, { doc: docId, start, end });
      const description = kid(sel, 'Description')?.text.trim() ?? '';
      const ids: string[] = [];
      for (const c of kids(sel, 'Coding')) {
        const code = id(attr(kid(c, 'CodeRef')!, 'targetGUID'));
        if (!codeIds.has(code)) {
          badSel++;
          continue;
        }
        const kidId = id(attr(c, 'guid'));
        const user = userOf(attr(c, 'creatingUser') ?? attr(sel, 'creatingUser'));
        const key = `${docId}|${start}|${end}|${code}|${user}`;
        if (seenCoding.has(key)) {
          dupes++;
          continue;
        }
        seenCoding.add(key);
        p.codings.push({ id: kidId, doc: docId, start, end, code, user, created: attr(c, 'creationDateTime') ?? t, status: 'confirmed', rationale: description.slice(0, 4000) });
        ids.push(kidId);
        attachNotes(c, 'coding', kidId);
      }
      if (ids.length) attachNotes(sel, 'coding', ids[0]);
      else if (!kids(sel, 'Coding').length) bare.add(sid);
    }
    if (kids(holder, 'Coding').length) report.push(`Codes applied to the whole of "${name}" were not imported.`);
    attachNotes(src, 'document', docId);
    const vals: Record<string, string> = {};
    for (const vv of kids(src, 'VariableValue')) {
      const r = valueOf(vv);
      if (r) vals[r[0]] = r[1];
    }
    if (Object.keys(vals).length) docVars.set(docId, vals);
  };
  for (const src of elements(kid(root, 'Sources'))) {
    const name = attr(src, 'name') ?? 'Document';
    if (src.local === 'TextSource') addText(src, undefined, name);
    else if (src.local === 'PDFSource') {
      const rep = kid(src, 'Representation');
      if (rep) addText(src, rep, name);
      else {
        dropped++;
        report.push(`PDF "${name}" has no text layer in the file, so it was not imported. Import the PDF itself instead.`);
      }
    } else {
      dropped++;
      kinds.set(src.local, (kinds.get(src.local) ?? 0) + 1);
    }
  }
  for (const [k, n] of kinds) report.push(`${n} ${k.replace('Source', '').toLowerCase()} source(s) were not imported (Qualsmith works with text).`);
  if (dupes) report.push(`${dupes} duplicate coding(s) (same passage, code and coder) were merged.`);
  if (badSel) report.push(`${badSel} coded passage(s) with positions outside the text or unknown codes were skipped.`);
  // Cases
  const docIds = new Set(p.documents.map((d) => d.id));
  const inCase = new Set<string>();
  for (const c of kids(kid(root, 'Cases'), 'Case')) {
    const values: Record<string, string> = {};
    for (const vv of kids(c, 'VariableValue')) {
      const r = valueOf(vv);
      if (r) values[r[0]] = r[1];
    }
    let docs = kids(c, 'SourceRef').map((r) => id(attr(r, 'targetGUID'))).filter((d) => docIds.has(d) && !inCase.has(d));
    // Cases made of selections: the turns of one speaker, or else the documents of those selections
    const linked: Case['speakers'] = [];
    const byDoc = new Map<string, { start: number; end: number }[]>();
    for (const r of kids(c, 'SelectionRef')) {
      const sid = id(attr(r, 'targetGUID'));
      const s = selections.get(sid);
      bare.delete(sid);
      if (s && !docs.includes(s.doc)) byDoc.set(s.doc, [...(byDoc.get(s.doc) ?? []), s]);
    }
    let whole = 0;
    for (const [doc, l] of byDoc) {
      const who = [...new Set(l.flatMap((s) => speakersIn(p, doc, s.start, s.end)))];
      if (who.length === 1) linked.push({ doc, name: who[0] });
      else if (!inCase.has(doc)) (docs = [...docs, doc]), whole++;
    }
    if (whole) report.push(`Case "${attr(c, 'name')}" was made of passages; it now holds their whole documents.`);
    docs.forEach((d) => inCase.add(d));
    linked.forEach((s) => inCase.add(s.doc));
    p.cases.push({ id: id(attr(c, 'guid')), name: (attr(c, 'name') || 'Case').slice(0, 200), docs, speakers: linked, values });
  }
  // Document variables (MAXQDA) → a case per document that is not in a case yet
  for (const [d, vals] of docVars) {
    if (inCase.has(d)) continue;
    const doc = p.documents.find((x) => x.id === d)!;
    p.cases.push({ id: newId(), name: doc.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 200), docs: [d], speakers: [], values: vals });
    inCase.add(d);
  }
  if (bare.size) report.push(`${bare.size} marked passage(s) without a code (quotations) were not imported; Qualsmith keeps coded passages.`);
  attachNotes(root, 'project');
  // Notes not referenced anywhere become project memos
  for (const [nid, n] of notes) if (!usedNotes.has(nid)) p.memos.push({ id: nid, title: n.title.slice(0, 200), text: n.text.slice(0, 100_000), target: { kind: 'project' }, user: n.user, modified: n.modified });
  for (const what of ['Sets', 'Links', 'Graphs']) if (elements(kid(root, what)).length) report.push(`${what} were not imported.`);
  // Coders: everyone referenced; the importing researcher first
  if (!users.size) users.set(fallback.id, fallback);
  p.users = [...users.values()];
  p.log[0].user = p.users[0].id;
  for (const c of p.codes) c.createdBy = p.users[0].id;
  if (dropped) report.unshift(`${dropped} source(s) were not imported.`);
  return { project: p, report };
}
