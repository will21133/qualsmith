// Qualsmith MCP server: lets an AI assistant read a qualitative project, suggest codings for the researcher to
// accept or reject, run queries (retrieval, frequencies, co-occurrence, coder agreement) and export results.
//
// Principles (from current guidance on AI in qualitative analysis):
// - The researcher switches AI access on per project; without it, nothing but the project names can be seen.
// - The assistant can only suggest codings. Each suggestion quotes the passage (matched against the text) and gives
//   a reason; the researcher accepts or rejects it in Qualsmith. Suggestions are credited to a separate AI coder,
//   so they can be compared with the researcher's coding (kappa).
// - Every change made through this server is written to the project's audit log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import { APP_VERSION, UserError, asUserError, emptyProject, codePath, codeTree, findCode, findDoc, mergeChanges, now, applyChange, type Project, type Change, type User, type MemoTarget } from '../core/model.ts';
import { bySpeaker, casesIn, casesOfDoc, speakerCases, speakers, speakersIn } from '../core/speakers.ts';
import * as ops from '../core/ops.ts';
import * as A from '../core/analysis.ts';
import { paragraphs, paragraphAt } from '../core/paragraphs.ts';
import { Store } from '../app/store.ts';
import { documentText, DOC_EXT } from '../app/importers.ts';
import { makeExport, EXPORT_KINDS, type ExportKind } from '../app/exporters.ts';
import { saveFile } from '../app/server.ts';

const MAX_READ = 40_000;

export function createMcpServer(store: Store): McpServer {
  const server = new McpServer(
    { name: 'qualsmith', version: APP_VERSION },
    {
      instructions: [
        'Qualsmith is a qualitative data analysis app (like NVivo or ATLAS.ti) on the researcher\'s computer. You help the researcher; you do not do the analysis for them.',
        'Access: a project is visible to you only if the researcher switched on AI access for it in Qualsmith. list_projects shows which ones.',
        'Coding: you can only SUGGEST codings (suggest_codings). Quote the passage exactly as it appears in read_document and give a short reason that a reader can check. The researcher accepts or rejects each suggestion in Qualsmith. Never claim a suggestion is part of the analysis until it is accepted.',
        'Work in small batches (one document or one code at a time), use the researcher\'s codebook and its definitions (list_codes), and only create new codes when the researcher asked for inductive coding.',
        'Focus groups: a passage belongs to the person who speaks, once each speaker has a case (set_cases with speakers). Until then do not say who said something by the name of the case alone; look at the speaker label.',
        'Typical flow: list_projects → project_overview → list_codes → read_document → suggest_codings → (researcher reviews) → get_coded_segments / code_frequencies / coder_agreement → export.',
        'Do not invent quotes, participants or counts: everything you report must come from these tools. When summarising, cite document names and paragraph numbers.',
      ].join('\n'),
    },
  );
  /** Unknown arguments are refused, so that a misspelt option is not ignored in silence. */
  const tool = (name: string, def: { title: string; description: string; inputSchema: z.ZodRawShape; annotations?: { readOnlyHint?: boolean } }, fn: (a: any) => Promise<any>) => server.registerTool(name, { ...def, inputSchema: z.strictObject(def.inputSchema) } as any, fn as any);
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });
  const fail = (e: unknown) => {
    const err = asUserError(e);
    return { isError: true, content: [{ type: 'text' as const, text: err.message }] };
  };
  const wrap =
    <T,>(fn: (a: T) => Promise<unknown> | unknown) =>
    async (a: T) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        return fail(e);
      }
    };

  // ---------- helpers ----------

  const projectId = (ref: string): string => {
    const r = ref.trim();
    const list = store.list();
    const hit = list.find((x) => x.id === r) ?? list.find((x) => x.name.toLowerCase() === r.toLowerCase());
    if (!hit) throw new UserError(`No project "${ref}". Call list_projects for the names.`);
    return hit.id;
  };
  /** Open a project for the assistant; refuse if the researcher has not allowed AI access. */
  const open = (ref: string): { id: string; p: Project } => {
    const id = projectId(ref);
    const p = store.read(id);
    if (!p.aiAccess)
      throw new UserError(
        `The researcher has not allowed AI access to "${p.name}". Ask them to open the project in Qualsmith and switch on "AI access" (the sparkle button in the top bar). Interview data can be sensitive, so this is their decision.`,
      );
    return { id, p };
  };
  const aiUser = (p: Project, name?: string) => ops.ensureUser(p, name?.trim() || 'AI assistant', 'ai');
  const logEntry = (user: User, action: string, detail: string) => ({ at: now(), user: user.id, action, detail: detail.slice(0, 8000) });
  /** Apply an AI change to the latest version under the lock, with the AI coder created if needed and a log entry. */
  const aiWrite = <T,>(ref: string, assistant: string | undefined, fn: (p: Project, ai: User) => { change: Change; result: T; log: string; action: string }) => {
    const { id } = open(ref);
    return store.update(id, (p0) => {
      if (!p0.aiAccess) throw new UserError('AI access was switched off for this project.');
      const u = aiUser(p0, assistant);
      const p = applyChange(p0, u.change).project;
      const r = fn(p, u.user);
      const change = mergeChanges(mergeChanges(u.change, r.change), r.log ? { log: [logEntry(u.user, r.action, r.log)] } : {});
      return { change, result: r.result };
    }).result;
  };
  const doc = (p: Project, ref: string) => {
    const d = findDoc(p, ref);
    if (!d) {
      const want = ref.toLowerCase().replace(/\.[a-z0-9]+$/, '').trim();
      const near = p.documents.filter((x) => want && x.name.toLowerCase().includes(want)).map((x) => x.name);
      throw new UserError(`No document "${ref}" in "${p.name}".${near.length ? ` Did you mean: ${near.slice(0, 5).join('; ')}?` : ' Call list_documents for the names.'}`);
    }
    return d;
  };
  const code = (p: Project, ref: string) => {
    const c = findCode(p, ref);
    if (!c) {
      // Close names: one contains the other, or they share a long common start ("workloads" → "Workload")
      const want = ref.toLowerCase().split(/[›/>]/).pop()!.trim();
      const close = (n: string) => {
        const a = n.toLowerCase();
        if (a.includes(want) || want.includes(a)) return true;
        let k = 0;
        while (k < a.length && k < want.length && a[k] === want[k]) k++;
        return k >= Math.max(4, Math.min(a.length, want.length) - 2);
      };
      const near = p.codes.filter((x) => close(x.name)).map((x) => codePath(p, x.id));
      throw new UserError(`No code "${ref}".${near.length ? ` Did you mean: ${near.slice(0, 5).join('; ')}?` : ' Call list_codes for the codebook.'} Codes in a tree can be written "Parent › Child".`);
    }
    return c;
  };
  const userRef = (p: Project, ref: string) => {
    const u = p.users.find((x) => x.id === ref) ?? p.users.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
    if (!u) throw new UserError(`No coder "${ref}". Coders: ${p.users.map((x) => `${x.name}${x.kind === 'ai' ? ' (AI)' : ''}`).join(', ')}.`);
    return u;
  };
  /** Whose words a document holds: one case, or a case for each speaker. */
  const whose = (p: Project, d: string) => {
    const all = speakers(p, d);
    const by = speakerCases(p, d);
    return {
      case: casesOfDoc(p, d).map((c) => c.name).join(', ') || null,
      ...(all.length ? { speakers: Object.fromEntries(all.map((s) => [s.name, by.get(s.name)?.name ?? (bySpeaker(p, d) ? 'no case' : `${s.turns} turns`)])) } : {}),
    };
  };
  const caseRef = (p: Project, ref: string) => {
    const c = p.cases.find((x) => x.id === ref) ?? p.cases.find((x) => x.name.toLowerCase() === ref.trim().toLowerCase());
    if (!c) throw new UserError(`No case "${ref}". Cases: ${p.cases.slice(0, 60).map((x) => x.name).join(', ') || 'none'}.`);
    return c;
  };
  const attrFilter = (p: Project, attributes?: Record<string, string | string[]>) => {
    if (!attributes) return undefined;
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(attributes)) {
      const variable = p.variables.find((x) => x.id === k || x.name.toLowerCase() === k.toLowerCase());
      if (!variable) throw new UserError(`No attribute "${k}". Attributes: ${p.variables.map((x) => x.name).join(', ') || 'none'}.`);
      out[variable.id] = (Array.isArray(v) ? v : [v]).map(String);
    }
    return out;
  };
  const projectArg = z.string().describe('Project name or id (from list_projects)');
  const assistantArg = z.string().max(80).optional().describe('Your name as a coder, e.g. "Claude" (default "AI assistant"). Use the same name throughout, so agreement with the researcher can be computed.');

  // ---------- projects ----------

  tool(
    'list_projects',
    {
      title: 'List projects',
      description: 'Qualsmith projects on this computer: name, id, numbers of documents, codes, codings and open suggestions, and whether the researcher allowed AI access (ai_access). Only projects with ai_access can be read.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    wrap(() => ({
      projects: store.list().map((x) => ({ name: x.name, id: x.id, ai_access: x.aiAccess, documents: x.documents, codes: x.codes, codings: x.codings, open_suggestions: x.suggestions })),
      data_folder: store.root,
    })),
  );

  tool(
    'create_project',
    {
      title: 'Create project',
      description: 'Create an empty project (with AI access on, since the researcher asked you to create it). Then import_documents. researcher_name is the researcher\'s name as a coder.',
      inputSchema: { name: z.string().min(1).max(200), researcher_name: z.string().max(80).optional(), description: z.string().max(5000).optional() },
    },
    wrap(({ name, researcher_name, description }: { name: string; researcher_name?: string; description?: string }) => {
      if (store.list().some((x) => x.name.toLowerCase() === name.trim().toLowerCase())) throw new UserError(`A project "${name}" already exists.`);
      const p = { ...emptyProject(name.trim(), researcher_name?.trim() || 'Researcher'), aiAccess: true, description: description ?? '' };
      p.log.push({ at: now(), user: p.users[0].id, action: 'create', detail: 'Project created by an AI assistant at the researcher\'s request; AI access on.' });
      const id = store.create(p);
      return { id, name: p.name, next: 'import_documents' };
    }),
  );

  tool(
    'project_overview',
    {
      title: 'Project overview',
      description: 'Description, counts, coders, documents (with case and length), attributes, and the number of open suggestions.',
      inputSchema: { project: projectArg },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project }: { project: string }) => {
      const { p } = open(project);
      const o = A.overview(p);
      return {
        name: p.name,
        description: p.description,
        ...o,
        documents: p.documents.map((d) => ({ name: d.name, ...whose(p, d.id), characters: d.text.length, paragraphs: paragraphs(d.text).length, codings: p.codings.filter((k) => k.doc === d.id && k.status === 'confirmed').length })),
        attributes: p.variables.map((v) => ({ name: v.name, type: v.type, values: [...new Set(p.cases.map((c) => c.values[v.id]).filter(Boolean))].slice(0, 30) })),
        cases: p.cases.length,
      };
    }),
  );

  // ---------- documents ----------

  tool(
    'import_documents',
    {
      title: 'Import documents',
      description: `Add documents to a project: files by absolute path (${DOC_EXT.map((e) => '.' + e).join(', ')}) and/or texts given directly. Only import files the researcher asked you to import. Text is extracted (PDFs need a text layer).`,
      inputSchema: {
        project: projectArg,
        paths: z.array(z.string()).max(100).optional(),
        texts: z.array(z.object({ name: z.string().min(1).max(200), text: z.string().min(1) })).max(100).optional(),
        assistant_name: assistantArg,
      },
    },
    wrap(async ({ project, paths, texts, assistant_name }: { project: string; paths?: string[]; texts?: { name: string; text: string }[]; assistant_name?: string }) => {
      if (!paths?.length && !texts?.length) throw new UserError('Give paths (files) or texts.');
      const items: { name: string; text?: string; error?: string; note?: string }[] = [];
      for (const path of paths ?? []) {
        try {
          if (!isAbsolute(path)) throw new UserError('Give an absolute path.');
          const ext = extname(path).slice(1).toLowerCase();
          if (!DOC_EXT.includes(ext)) throw new UserError(`Only ${DOC_EXT.map((e) => '.' + e).join(', ')} files can be imported.`);
          if (statSync(path).size > 200 * 1024 * 1024) throw new UserError('The file is too large.');
          const r = await documentText(path, readFileSync(path));
          items.push({ name: basename(path), text: r.text, note: r.note?.en });
        } catch (e) {
          items.push({ name: basename(path), error: (e as any)?.code === 'ENOENT' ? 'File not found.' : asUserError(e).message });
        }
      }
      for (const t of texts ?? []) items.push({ name: t.name, text: t.text });
      return aiWrite(project, assistant_name, (p) => {
        let cur = p;
        let change: Change = {};
        const results = items.map((it) => {
          if (it.error) return { file: it.name, ok: false, error: it.error };
          try {
            const r = ops.addDocument(cur, it.name, it.text!, 'Imported by AI assistant');
            cur = applyChange(cur, r.change).project;
            change = mergeChanges(change, r.change);
            return { file: it.name, ok: true, document: r.doc.name, paragraphs: paragraphs(r.doc.text).length, ...(it.note ? { note: it.note } : {}) };
          } catch (e) {
            return { file: it.name, ok: false, error: asUserError(e).message };
          }
        });
        const added = results.filter((r) => r.ok).map((r) => (r as any).document);
        return { change, result: { results }, action: 'import', log: `Imported ${added.length} document(s): ${added.join(', ')}` };
      });
    }),
  );

  tool(
    'list_documents',
    {
      title: 'List documents',
      description: 'Documents in a project with their case, paragraphs, and numbers of codings and open suggestions.',
      inputSchema: { project: projectArg },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project }: { project: string }) => {
      const { p } = open(project);
      return p.documents.map((d) => ({
        name: d.name,
        ...whose(p, d.id),
        paragraphs: paragraphs(d.text).length,
        characters: d.text.length,
        codings: p.codings.filter((k) => k.doc === d.id && k.status === 'confirmed').length,
        open_suggestions: p.codings.filter((k) => k.doc === d.id && k.status === 'suggested').length,
      }));
    }),
  );

  tool(
    'read_document',
    {
      title: 'Read document',
      description: `Read a document as numbered paragraphs (about ${MAX_READ / 1000}k characters per call; continue with from_paragraph = next_from). With show_codings, each paragraph lists the codings that touch it. Quote from this text when suggesting codings.`,
      inputSchema: {
        project: projectArg,
        document: z.string().describe('Document name or id'),
        from_paragraph: z.number().int().min(1).optional(),
        max_paragraphs: z.number().int().min(1).max(500).optional(),
        show_codings: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project, document, from_paragraph, max_paragraphs, show_codings }: { project: string; document: string; from_paragraph?: number; max_paragraphs?: number; show_codings?: boolean }) => {
      const { p } = open(project);
      const d = doc(p, document);
      const paras = paragraphs(d.text);
      const from = Math.max(1, from_paragraph ?? 1);
      if (from > paras.length) throw new UserError(`"${d.name}" has ${paras.length} paragraphs; from_paragraph must be at most ${paras.length}.`);
      const out: { n: number; text: string; codings?: string[] }[] = [];
      let size = 0;
      const users = new Map(p.users.map((u) => [u.id, u]));
      for (const para of paras.slice(from - 1)) {
        if (out.length >= (max_paragraphs ?? 500) || (size > MAX_READ && out.length)) break;
        const text = d.text.slice(para.start, para.end);
        size += text.length;
        const item: { n: number; text: string; codings?: string[] } = { n: para.n, text };
        if (show_codings) {
          const ks = p.codings.filter((k) => k.doc === d.id && k.start < para.end && k.end > para.start);
          if (ks.length)
            item.codings = ks.map((k) => {
              const q = d.text.slice(k.start, k.end).replace(/\s+/g, ' ');
              const u = users.get(k.user);
              return `${codePath(p, k.code)} [${k.status === 'suggested' ? 'suggestion' : 'coded'} by ${u?.name ?? '?'}${u?.kind === 'ai' ? ' (AI)' : ''}]: "${q.length > 90 ? q.slice(0, 87) + '…' : q}"`;
            });
        }
        out.push(item);
      }
      const last = out[out.length - 1]?.n ?? from - 1;
      return { document: d.name, ...whose(p, d.id), paragraphs_total: paras.length, paragraphs: out, ...(last < paras.length ? { next_from: last + 1 } : { end: true }) };
    }),
  );

  tool(
    'search_text',
    {
      title: 'Search text',
      description: 'Find words or phrases (or a regular expression) in the documents. Returns document, paragraph and the surrounding text.',
      inputSchema: {
        project: projectArg,
        query: z.string().min(1).max(500),
        regex: z.boolean().optional(),
        documents: z.array(z.string()).optional(),
        max_results: z.number().int().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project, query, regex, documents, max_results }: { project: string; query: string; regex?: boolean; documents?: string[]; max_results?: number }) => {
      const { p } = open(project);
      let re: RegExp;
      try {
        re = regex ? new RegExp(query, 'giu') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu');
      } catch {
        throw new UserError('The regular expression is not valid.');
      }
      const docs = documents?.length ? documents.map((r) => doc(p, r)) : p.documents;
      const hits: { document: string; paragraph: number; case?: string; speaker?: string; match: string; context: string }[] = [];
      let total = 0;
      for (const d of docs) {
        const paras = paragraphs(d.text);
        for (const m of d.text.matchAll(re)) {
          if (!m[0]) continue;
          total++;
          if (hits.length >= (max_results ?? 50)) continue;
          const s = m.index!;
          // Context stays within the paragraph, so quotes copied from it do not cross paragraphs
          const para = paras.find((x) => x.start <= s && s < x.end) ?? { start: 0, end: d.text.length };
          const a = Math.max(para.start, s - 120);
          const b = Math.min(para.end, s + m[0].length + 120);
          const who = casesIn(p, d.id, s, s + m[0].length).map((c) => c.name).join(', ');
          const voice = speakersIn(p, d.id, s, s + m[0].length).join(', ');
          hits.push({ document: d.name, paragraph: paragraphAt(paras, s), ...(who ? { case: who } : {}), ...(voice ? { speaker: voice } : {}), match: m[0], context: `${a > para.start ? '…' : ''}${d.text.slice(a, b)}${b < para.end ? '…' : ''}` });
        }
      }
      return { total, shown: hits.length, results: hits };
    }),
  );

  // ---------- codebook ----------

  tool(
    'list_codes',
    {
      title: 'List codes',
      description: 'The codebook as a tree: each code with its path ("Parent › Child"), definition, and how often it is used (confirmed codings only).',
      inputSchema: { project: projectArg },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project }: { project: string }) => {
      const { p } = open(project);
      const fr = new Map(A.frequencies(p).map((x) => [x.code, x]));
      const ai = new Set(p.users.filter((u) => u.kind === 'ai').map((u) => u.id));
      return codeTree(p).map(({ code: c, depth }) => {
        const f = fr.get(c.id)!;
        return { code: codePath(p, c.id), depth, definition: c.description || undefined, segments: f.segments, documents: f.documents, cases: f.cases, ...(ai.has(c.createdBy) ? { created_by_ai: true } : {}) };
      });
    }),
  );

  tool(
    'create_codes',
    {
      title: 'Create codes',
      description: 'Add codes to the codebook (for inductive coding the researcher asked for, or a codebook they dictated). Give a definition for each: what the code covers and what it does not. Nest with parent ("Parent" or "Parent › Child").',
      inputSchema: {
        project: projectArg,
        codes: z.array(z.object({ name: z.string().min(1).max(200), parent: z.string().optional(), definition: z.string().max(5000).optional(), color: z.string().optional() })).min(1).max(200),
        assistant_name: assistantArg,
      },
    },
    wrap(({ project, codes, assistant_name }: { project: string; codes: { name: string; parent?: string; definition?: string; color?: string }[]; assistant_name?: string }) =>
      aiWrite(project, assistant_name, (p, ai) => {
        let cur = p;
        let change: Change = {};
        const results = codes.map((c) => {
          try {
            const parent = c.parent ? code(cur, c.parent).id : null;
            const r = ops.addCode(cur, { name: c.name, parent, description: c.definition, color: c.color, user: ai.id });
            cur = applyChange(cur, r.change).project;
            change = mergeChanges(change, r.change);
            return { code: codePath(cur, r.code.id), ok: true };
          } catch (e) {
            return { code: c.name, ok: false, error: asUserError(e).message };
          }
        });
        return { change, result: results, action: 'create-codes', log: `Created codes: ${results.filter((r) => r.ok).map((r) => r.code).join('; ')}` };
      }),
    ),
  );

  tool(
    'update_code',
    {
      title: 'Update code',
      description: 'Rename a code, change its definition or colour, or move it under another parent (parent: "" for the top level). Ask the researcher before changing codes they made.',
      inputSchema: { project: projectArg, code: z.string(), name: z.string().max(200).optional(), definition: z.string().max(20000).optional(), parent: z.string().optional(), color: z.string().optional(), assistant_name: assistantArg },
    },
    wrap((a: { project: string; code: string; name?: string; definition?: string; parent?: string; color?: string; assistant_name?: string }) =>
      aiWrite(a.project, a.assistant_name, (p) => {
        const c = code(p, a.code);
        const before = codePath(p, c.id);
        const change = ops.updateCode(p, c.id, { name: a.name, description: a.definition, color: a.color, parent: a.parent === undefined ? undefined : a.parent.trim() ? code(p, a.parent).id : null });
        const after = applyChange(p, change).project;
        return { change, result: { code: codePath(after, c.id) }, action: 'update-code', log: `Changed code ${before} → ${codePath(after, c.id)}` };
      }),
    ),
  );

  // ---------- suggestions ----------

  tool(
    'suggest_codings',
    {
      title: 'Suggest codings',
      description:
        'Suggest codings for the researcher to review. For each: the document, the exact quote (copied from read_document; white space and curly quotes do not matter; a whole sentence or more, not a single word), the code (path or name), and a one-sentence rationale tied to the code\'s definition. If a quote occurs more than once, give occurrence (1 = first). Suggestions appear in Qualsmith marked as AI suggestions; they count only after the researcher accepts them. Unknown codes are an error unless create_missing_codes is true (only for inductive coding the researcher asked for).',
      inputSchema: {
        project: projectArg,
        suggestions: z
          .array(z.object({ document: z.string(), quote: z.string().min(3).max(5000), code: z.string(), rationale: z.string().min(3).max(1000), occurrence: z.number().int().min(1).optional() }))
          .min(1)
          .max(100),
        create_missing_codes: z.boolean().optional(),
        assistant_name: assistantArg,
      },
    },
    wrap(({ project, suggestions, create_missing_codes, assistant_name }: { project: string; suggestions: ops.QuoteItem[]; create_missing_codes?: boolean; assistant_name?: string }) =>
      aiWrite(project, assistant_name, (p, ai) => {
        const r = ops.suggestCodings(p, suggestions, ai, !!create_missing_codes);
        const okN = r.results.filter((x) => x.ok).length;
        return {
          change: r.change,
          result: {
            added: okN,
            failed: r.results.length - okN,
            results: r.results.map((x) => {
              if (!x.ok) return { index: x.index, ok: false, error: x.error };
              const d = p.documents.find((y) => y.name === x.document)!;
              const text = d.text.slice(x.start!, x.end!);
              const warnings: string[] = [];
              if (text.trim().length < 15) warnings.push('Very short quote: a reader may not see why it fits the code. Prefer a whole sentence.');
              if (text.includes('\n')) warnings.push('The quote spans more than one paragraph (speaker turns).');
              return { index: x.index, ok: true, id: x.id, code: x.code, document: x.document, paragraph: paragraphAt(paragraphs(d.text), x.start!), matched: text.length > 120 ? text.slice(0, 117) + '…' : text, ...(warnings.length ? { warnings } : {}) };
            }),
            note: okN ? 'The researcher will see these as AI suggestions in Qualsmith and accept or reject each one.' : undefined,
          },
          action: 'suggest',
          log: `${okN} suggestion(s): ${r.results.filter((x) => x.ok).map((x) => `${x.code} @ ${x.document}`).join('; ')}`,
        };
      }),
    ),
  );

  tool(
    'list_suggestions',
    {
      title: 'List suggestions',
      description: 'Open (unreviewed) AI suggestions, numbered in document order, with their quote, code, paragraph, rationale and who made them. For decisions already made, see suggestion_history.',
      inputSchema: { project: projectArg, document: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project, document }: { project: string; document?: string }) => {
      const { p } = open(project);
      const d = document ? doc(p, document) : null;
      const users = new Map(p.users.map((u) => [u.id, u.name]));
      const docs = new Map(p.documents.map((x) => [x.id, x]));
      const order = new Map(p.documents.map((x, i) => [x.id, i]));
      return p.codings
        .filter((k) => k.status === 'suggested' && (!d || k.doc === d.id))
        .sort((a, b) => order.get(a.doc)! - order.get(b.doc)! || a.start - b.start)
        .map((k, i) => {
          const dd = docs.get(k.doc)!;
          return { n: i + 1, id: k.id, document: dd.name, paragraph: paragraphAt(paragraphs(dd.text), k.start), code: codePath(p, k.code), quote: dd.text.slice(k.start, k.end), rationale: k.rationale, by: users.get(k.user) };
        });
    }),
  );

  tool(
    'review_suggestions',
    {
      title: 'Review suggestions',
      description:
        'decision "withdraw": take back your OWN open suggestions (for example ones you made by mistake); logged as yours, no instruction needed. decision "accept" or "reject": ONLY on the researcher\'s explicit instruction after they have read the suggestions (normally they review in Qualsmith). Put the researcher\'s own words in researcher_instruction; they are written to the audit log, and these decisions are reported as relayed through you. Never accept your own suggestions on your own initiative.',
      inputSchema: { project: projectArg, ids: z.array(z.string()).min(1).max(500), decision: z.enum(['accept', 'reject', 'withdraw']), researcher_instruction: z.string().max(1000).optional(), assistant_name: assistantArg },
    },
    wrap(({ project, ids, decision, researcher_instruction, assistant_name }: { project: string; ids: string[]; decision: 'accept' | 'reject' | 'withdraw'; researcher_instruction?: string; assistant_name?: string }) => {
      if (decision !== 'withdraw' && (researcher_instruction ?? '').trim().length < 3)
        throw new UserError('Accepting or rejecting is the researcher\'s decision: give their words in researcher_instruction. To take back your own suggestions, use decision "withdraw".');
      return aiWrite<Record<string, unknown>>(project, assistant_name, (p, ai) => {
        const open = (x: string) => p.codings.some((k) => k.id === x && k.status === 'suggested' && (decision !== 'withdraw' || k.user === ai.id));
        const n = ids.filter(open).length;
        if (decision === 'withdraw') {
          const change = ops.reviewSuggestions(p, ids, 'withdraw', ai, `withdrawn by ${ai.name}`);
          return { change, result: { withdrawn: n }, action: 'withdraw-suggestions', log: '' };
        }
        const human = p.users.find((u) => u.kind === 'human') ?? ai;
        const change = ops.reviewSuggestions(p, ids, decision, human, `via ${ai.name} on the researcher's instruction ("${researcher_instruction!.slice(0, 300)}")`);
        return { change, result: { [decision === 'accept' ? 'accepted' : 'rejected']: n, recorded_as: `${human.name}'s decision, relayed through ${ai.name}` }, action: 'review-via-assistant', log: `${n} suggestion(s) ${decision}ed through ${ai.name} on the researcher's instruction` };
      });
    }),
  );

  tool(
    'suggestion_history',
    {
      title: 'Suggestion history',
      description: 'What happened to AI suggestions: accepted ones (still in the project, with who accepted them and when), and every accept, reject and withdraw decision from the audit log, with time and whether it was made in Qualsmith or relayed through an assistant.',
      inputSchema: { project: projectArg },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project }: { project: string }) => {
      const { p } = open(project);
      const users = new Map(p.users.map((u) => [u.id, u]));
      const docs = new Map(p.documents.map((x) => [x.id, x]));
      const accepted = p.codings
        .filter((k) => users.get(k.user)?.kind === 'ai' && k.status === 'confirmed')
        .map((k) => {
          const dd = docs.get(k.doc)!;
          return { id: k.id, document: dd.name, paragraph: paragraphAt(paragraphs(dd.text), k.start), code: codePath(p, k.code), quote: dd.text.slice(k.start, k.end), suggested_by: users.get(k.user)?.name, accepted_by: k.reviewedBy ? users.get(k.reviewedBy)?.name : undefined, accepted_at: k.reviewedAt };
        });
      const decisions = p.log
        .filter((l) => /^(accept|reject|withdraw)-suggestions$/.test(l.action))
        .map((l) => ({ at: l.at, decision: l.action.split('-')[0], by: users.get(l.user)?.name, channel: l.detail.startsWith('in Qualsmith') ? 'in Qualsmith' : l.detail.startsWith('withdrawn') ? 'withdrawn by the assistant' : 'relayed through an assistant', detail: l.detail }));
      return { accepted, decisions, open: p.codings.filter((k) => k.status === 'suggested').length };
    }),
  );

  // ---------- queries ----------

  const filterShape = {
    attributes: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional().describe('Only cases with these attribute values, e.g. {"Gender": "Female"} or {"School": ["A", "B"]}'),
    coders: z.array(z.string()).optional().describe('Only codings by these coders (names)'),
    cases: z.array(z.string()).optional().describe('Only these cases (names); in a focus group only their own words'),
    documents: z.array(z.string()).optional(),
    include_suggestions: z.boolean().optional().describe('Also count unreviewed AI suggestions (default false)'),
  };
  type FilterArgs = { cases?: string[]; attributes?: Record<string, string | string[]>; coders?: string[]; documents?: string[]; include_suggestions?: boolean };
  const filterOf = (p: Project, a: FilterArgs): A.Filter => ({
    cases: a.cases?.map((c) => caseRef(p, c).id),
    attributes: attrFilter(p, a.attributes),
    users: a.coders?.map((c) => userRef(p, c).id),
    docs: a.documents?.map((d) => doc(p, d).id),
    suggestions: a.include_suggestions,
  });

  tool(
    'get_coded_segments',
    {
      title: 'Get coded segments',
      description: 'All passages coded with a code (and its subcodes unless include_subcodes is false), with document, case, speaker, paragraph, coders and memo. Overlapping codings of the same code are one passage, whoever made them. In a focus group the case is the person who speaks. Use this to quote participants accurately.',
      inputSchema: { project: projectArg, code: z.string(), include_subcodes: z.boolean().optional(), max_results: z.number().int().min(1).max(1000).optional(), ...filterShape },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; code: string; include_subcodes?: boolean; max_results?: number } & FilterArgs) => {
      const { p } = open(a.project);
      const c = code(p, a.code);
      const segs = A.retrieve(p, c.id, filterOf(p, a), a.include_subcodes !== false, 0);
      const docs = new Map(p.documents.map((d) => [d.id, d]));
      return {
        code: codePath(p, c.id),
        definition: c.description || undefined,
        total: segs.length,
        segments: segs.slice(0, a.max_results ?? 200).map((s) => ({
          document: s.docName,
          case: s.caseName,
          ...(s.speakers.length ? { speaker: s.speakers.join(', ') } : {}),
          paragraph: paragraphAt(paragraphs(docs.get(s.doc)!.text), s.start),
          code: s.codePath,
          text: s.text,
          coders: s.coders,
          ...(s.differ ? { note: 'the coders marked it with different limits; the text is all of it' } : {}),
          ...(s.status === 'suggested' ? { unreviewed_suggestion: true } : {}),
          ...(() => {
            const kk = p.codings.find((x) => s.codings.includes(x.id) && x.reviewedBy);
            return kk?.reviewedBy ? { accepted_by: p.users.find((u) => u.id === kk.reviewedBy)?.name } : {};
          })(),
          ...(s.memo ? { memo: s.memo } : {}),
        })),
      };
    }),
  );

  tool(
    'code_frequencies',
    {
      title: 'Code frequencies',
      description:
        'For each code: coded segments, documents and cases (participants), also including subcodes. With by_attribute, also how many cases in each group (e.g. each gender) have the code. Report cases ("7 of 12 participants") rather than segments when describing how common a theme is.',
      inputSchema: { project: projectArg, by_attribute: z.string().optional(), ...filterShape },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; by_attribute?: string } & FilterArgs) => {
      const { p } = open(a.project);
      const f = filterOf(p, a);
      const fr = A.frequencies(p, f);
      const docsIn = A.docsMatching(p, f);
      const out: Record<string, unknown> = {
        cases_total: p.cases.filter((c) => (c.docs.some((d) => docsIn.has(d)) || c.speakers.some((x) => docsIn.has(x.doc))) && (!f.cases?.length || f.cases.includes(c.id)) && Object.entries(f.attributes ?? {}).every(([k, v]) => !v.length || v.includes(c.values[k] ?? ''))).length,
        counting: 'Overlapping codings of one code are one passage, whoever made them; with subcodes the passages of each are added.',
        documents_total: docsIn.size,
        codes: fr.map((x) => ({ code: x.path, segments: x.segments, documents: x.documents, cases: x.cases, segments_with_subcodes: x.segmentsWithChildren, cases_with_subcodes: x.casesWithChildren })),
      };
      if (a.by_attribute) {
        const v = p.variables.find((x) => x.name.toLowerCase() === a.by_attribute!.toLowerCase() || x.id === a.by_attribute);
        if (!v) throw new UserError(`No attribute "${a.by_attribute}". Attributes: ${p.variables.map((x) => x.name).join(', ') || 'none'}.`);
        const m = A.matrix(p, undefined, v.id, f, true);
        out.by_attribute = {
          attribute: v.name,
          groups: m.cols.map((c, j) => ({ value: c.name, cases: m.colSize[j] })),
          cases_with_code: m.rows.map((r, i) => ({ code: r.name, ...Object.fromEntries(m.cols.map((c, j) => [c.name, m.casesWith[i][j]])) })),
        };
      }
      return out;
    }),
  );

  tool(
    'codes_by_case',
    {
      title: 'Codes by case',
      description: 'For each case (participant): the codes in their documents (in a focus group: in their own turns) and how many passages, including subcodes under their parents. Answers "which themes does each participant mention?".',
      inputSchema: { project: projectArg, codes: z.array(z.string()).optional(), ...filterShape },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; codes?: string[] } & FilterArgs) => {
      const { p } = open(a.project);
      if (!p.cases.length) throw new UserError('This project has no cases yet. Create them with set_cases (usually one per participant).');
      const m = A.matrix(p, a.codes?.map((c) => code(p, c).id), 'case', filterOf(p, a), true);
      return m.cols.map((c, j) => ({
        case: c.name,
        codes: Object.fromEntries(m.rows.map((r, i) => [r.name, m.cells[i][j]]).filter(([, v]) => (v as number) > 0)),
      }));
    }),
  );

  tool(
    'co_occurrence',
    {
      title: 'Code co-occurrence',
      description: 'How often codes overlap on the same passage: for each pair, the number of segments of the first code that overlap a segment of the second, and the number of documents where both occur.',
      inputSchema: { project: projectArg, codes: z.array(z.string()).optional().describe('Codes to compare (default: all used codes, up to 30)'), ...filterShape },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; codes?: string[] } & FilterArgs) => {
      const { p } = open(a.project);
      const f = filterOf(p, a);
      const used = new Set(A.codingsMatching(p, f).map((k) => k.code));
      const ids = a.codes?.length ? a.codes.map((c) => code(p, c).id) : codeTree(p).map((x) => x.code.id).filter((c) => used.has(c)).slice(0, 30);
      const co = A.cooccurrence(p, ids, f);
      const pairs: { a: string; b: string; overlapping_segments: number; documents_with_both: number }[] = [];
      co.codes.forEach((_, i) => co.codes.forEach((_, j) => j > i && (co.cells[i][j] || co.cells[j][i]) && pairs.push({ a: co.names[i], b: co.names[j], overlapping_segments: Math.max(co.cells[i][j], co.cells[j][i]), documents_with_both: co.docs[i][j] })));
      return { pairs: pairs.sort((x, y) => y.overlapping_segments - x.overlapping_segments), segments: Object.fromEntries(co.names.map((n, i) => [n, co.cells[i][i]])) };
    }),
  );

  tool(
    'coder_agreement',
    {
      title: 'Coder agreement',
      description:
        "Inter-coder agreement between two coders (e.g. the researcher and a second coder, or the researcher and an AI coder): Cohen's kappa per code on characters, as NVivo's coding comparison, with the counts behind it, percent agreement, and a pooled kappa over codes. Interpret with care: percent agreement is inflated by text nobody coded.",
      inputSchema: { project: projectArg, coder_a: z.string(), coder_b: z.string(), codes: z.array(z.string()).optional(), documents: z.array(z.string()).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; coder_a: string; coder_b: string; codes?: string[]; documents?: string[] }) => {
      const { p } = open(a.project);
      const ua = userRef(p, a.coder_a);
      const ub = userRef(p, a.coder_b);
      const r = A.agreement(p, ua.id, ub.id, { codes: a.codes?.map((c) => code(p, c).id), docs: a.documents?.map((d) => doc(p, d).id) });
      const k = (x: number | null) => (x === null ? null : Number(x.toFixed(3)));
      const docSet = new Set(r.docs);
      const n = (u: string) => p.codings.filter((x) => x.user === u && x.status === 'confirmed' && docSet.has(x.doc)).length;
      const warnings: string[] = [];
      for (const u of [ua, ub]) if (!n(u.id)) warnings.push(`${u.name} has no codings in the compared documents, so the comparison is not meaningful. Choose documents both coders coded.`);
      if (r.leftOut.length) warnings.push(`Only documents both coders coded are compared; left out: ${r.leftOut.map((d) => p.documents.find((x) => x.id === d)!.name).join(', ')}. Name documents to compare others.`);
      if ([ua, ub].some((u) => u.kind === 'ai')) warnings.push("An AI coder's suggestions count as its coding once accepted; they are not the researcher's own coding. For human-vs-AI agreement the researcher must code the same documents independently.");
      return {
        ...(warnings.length ? { warnings } : {}),
        coder_a: ua.name,
        coder_b: ub.name,
        method: "Cohen's kappa on characters per code (NVivo coding comparison); pooled over documents. Overall: pooled kappa (mean observed and chance agreement over codes).",
        overall: { kappa: k(r.overall.kappa), interpretation: A.kappaWord(r.overall.kappa).en, percent_agreement: Number((r.overall.agreement * 100).toFixed(2)), codes: r.overall.codes },
        per_code: r.perCode.map((c) => ({
          code: c.path,
          kappa: k(c.pooled.kappa),
          interpretation: A.kappaWord(c.pooled.kappa).en,
          percent_agreement: Number((c.pooled.agreement * 100).toFixed(2)),
          characters: { both: c.pooled.both, only_a: c.pooled.onlyA, only_b: c.pooled.onlyB, neither: c.pooled.neither },
          mean_kappa_over_documents: k(c.meanKappa),
        })),
        note: 'Landis & Koch (1977): ≤ .20 slight, .21–.40 fair, .41–.60 moderate, .61–.80 substantial, > .80 almost perfect. Report kappa per code, not only the overall value.',
      };
    }),
  );

  tool(
    'word_frequency',
    {
      title: 'Word frequency',
      description: 'Most frequent words (common words left out; Chinese is split into words), in all documents, some documents, or only text coded with a code.',
      inputSchema: { project: projectArg, documents: z.array(z.string()).optional(), code: z.string().optional(), without_speaker: z.string().optional().describe('Leave out this speaker\'s turns, e.g. "Interviewer"'), top: z.number().int().min(1).max(500).optional(), min_length: z.number().int().min(1).max(20).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; documents?: string[]; code?: string; without_speaker?: string; top?: number; min_length?: number }) => {
      const { p } = open(a.project);
      if (a.without_speaker && !A.speakers(p).some((x) => x.name === a.without_speaker)) throw new UserError(`No speaker label "${a.without_speaker}". Labels found: ${A.speakers(p).map((x) => x.name).join(', ') || 'none'}.`);
      return A.wordFrequency(p, { docs: a.documents?.map((d) => doc(p, d).id), code: a.code ? code(p, a.code).id : undefined, top: a.top ?? 50, minLength: a.min_length, withoutSpeaker: a.without_speaker });
    }),
  );

  // ---------- memos and cases ----------

  const aboutShape = { about: z.enum(['project', 'document', 'code', 'case']), target: z.string().optional().describe('The document, code or case (not needed for project)') };
  const targetOf = (p: Project, about: string, target?: string): MemoTarget => {
    if (about === 'project') return { kind: 'project' };
    if (!target) throw new UserError(`Give target: the ${about}.`);
    if (about === 'document') return { kind: 'document', id: doc(p, target).id };
    if (about === 'code') return { kind: 'code', id: code(p, target).id };
    const c = p.cases.find((x) => x.name.toLowerCase() === target.toLowerCase() || x.id === target);
    if (!c) throw new UserError(`No case "${target}".`);
    return { kind: 'case', id: c.id };
  };

  tool(
    'write_memo',
    {
      title: 'Write memo',
      description: 'Add a memo (analytic note) to the project, a document, a code or a case. Memos you write are marked as yours. Write what the researcher asked for; keep interpretations tentative and cite paragraphs.',
      inputSchema: { project: projectArg, ...aboutShape, title: z.string().max(200).optional(), text: z.string().min(1).max(50000), assistant_name: assistantArg },
    },
    wrap((a: { project: string; about: string; target?: string; title?: string; text: string; assistant_name?: string }) =>
      aiWrite(a.project, a.assistant_name, (p, ai) => {
        const r = ops.writeMemo(p, { target: targetOf(p, a.about, a.target), text: a.text, title: a.title ?? `${ai.name} memo`, user: ai.id });
        return { change: r.change, result: { memo: r.memo.title, about: a.about, target: a.target ?? null }, action: 'memo', log: `Memo "${r.memo.title}" on ${a.about}${a.target ? ` ${a.target}` : ''}` };
      }),
    ),
  );

  tool(
    'list_memos',
    {
      title: 'List memos',
      description: 'Memos in the project (optionally only those about one document, code or case), with author and date.',
      inputSchema: { project: projectArg, about: z.enum(['project', 'document', 'code', 'case', 'coding']).optional(), target: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project: string; about?: string; target?: string }) => {
      const { p } = open(a.project);
      const t = a.about && a.about !== 'coding' ? targetOf(p, a.about, a.target) : null;
      const users = new Map(p.users.map((u) => [u.id, u]));
      const label = (m: (typeof p.memos)[number]) => {
        const k = m.target;
        if (k.kind === 'project') return 'project';
        if (k.kind === 'document') return `document ${p.documents.find((d) => d.id === k.id)?.name}`;
        if (k.kind === 'code') return `code ${codePath(p, k.id!)}`;
        if (k.kind === 'case') return `case ${p.cases.find((c) => c.id === k.id)?.name}`;
        const kk = p.codings.find((c) => c.id === k.id);
        return kk ? `passage coded ${codePath(p, kk.code)} in ${p.documents.find((d) => d.id === kk.doc)?.name}` : 'passage';
      };
      return p.memos
        .filter((m) => (!a.about || m.target.kind === a.about) && (!t || m.target.id === t.id))
        .map((m) => ({ title: m.title, about: label(m), text: m.text, author: `${users.get(m.user)?.name ?? '?'}${users.get(m.user)?.kind === 'ai' ? ' (AI)' : ''}`, modified: m.modified }));
    }),
  );

  tool(
    'set_cases',
    {
      title: 'Set cases and attributes',
      description: 'Create or update cases (usually one per participant) with their documents and attributes (e.g. {"Gender": "Female", "Age": "34"}). In a transcript with several participants (focus group) do not give the document to one person: give each case its speaker label with speakers, so that every passage counts for the one who said it. list_documents shows the labels. Only use information the researcher gave you.',
      inputSchema: {
        project: projectArg,
        cases: z.array(z.object({ name: z.string().min(1).max(200), documents: z.array(z.string()).optional(), speakers: z.array(z.strictObject({ document: z.string(), speaker: z.string().describe('Label in the transcript, e.g. "P3"') })).optional(), attributes: z.record(z.string(), z.union([z.string(), z.number()])).optional() })).min(1).max(1000),
        assistant_name: assistantArg,
      },
    },
    wrap((a: { project: string; cases: { name: string; documents?: string[]; speakers?: { document: string; speaker: string }[]; attributes?: Record<string, string | number> }[]; assistant_name?: string }) =>
      aiWrite(a.project, a.assistant_name, (p) => {
        let cur = p;
        let change: Change = {};
        const results = a.cases.map((c) => {
          try {
            const values: Record<string, string> = {};
            for (const [k, v] of Object.entries(c.attributes ?? {})) {
              const r = ops.addVariable(cur, k, typeof v === 'number' ? 'number' : 'text');
              cur = applyChange(cur, r.change).project;
              change = mergeChanges(change, r.change);
              values[r.variable.id] = String(v);
            }
            const r = ops.upsertCase(cur, { name: c.name, docs: c.documents?.map((d) => doc(cur, d).id), values });
            cur = applyChange(cur, r.change).project;
            change = mergeChanges(change, r.change);
            for (const s of c.speakers ?? []) {
              const ch = ops.assignSpeaker(cur, doc(cur, s.document).id, s.speaker, { id: r.kase.id });
              cur = applyChange(cur, ch).project;
              change = mergeChanges(change, ch);
            }
            const kase = cur.cases.find((x) => x.id === r.kase.id)!;
            const groups = c.documents?.length ? ops.groupDocuments(cur).filter((g) => kase.docs.includes(g.doc.id)) : [];
            const nameOf = (d: string) => cur.documents.find((x) => x.id === d)?.name;
            return { case: kase.name, ok: true, documents: kase.docs.map(nameOf), ...(kase.speakers.length ? { speaks_as: kase.speakers.map((s) => ({ document: nameOf(s.doc), speaker: s.name })) } : {}), ...(groups.length ? { warning: `Several people speak in ${groups.map((g) => `${g.doc.name} (${g.people.join(', ')})`).join('; ')}: the whole document now counts for ${kase.name}. Use speakers instead.` } : {}) };
          } catch (e) {
            return { case: c.name, ok: false, error: asUserError(e).message };
          }
        });
        return { change, result: results, action: 'cases', log: `Set ${results.filter((r) => r.ok).length} case(s): ${results.map((r) => r.case).join(', ')}` };
      }),
    ),
  );

  // ---------- export ----------

  tool(
    'export',
    {
      title: 'Export',
      description:
        'Save a file to the researcher\'s export folder (normally Downloads) and return its path. kinds: quotes-docx / quotes-xlsx (quotes by code, optionally only some codes), codebook-docx / codebook-xlsx / codebook-qdc, memos-docx (all memos), words-xlsx (word frequency), analysis-xlsx (frequencies, co-occurrence, code × case; with coder_a and coder_b also agreement; with attribute also code × attribute), qdpx (the whole project as REFI-QDA, for NVivo, ATLAS.ti, MAXQDA), ai-statement (a draft paragraph on AI use for a methods section), audit-csv (the audit log).',
      inputSchema: {
        project: projectArg,
        kind: z.enum(EXPORT_KINDS.filter((k) => k !== 'project') as [ExportKind, ...ExportKind[]]),
        language: z.enum(['en', 'zh']).optional(),
        codes: z.array(z.string()).optional(),
        coder_a: z.string().optional(),
        coder_b: z.string().optional(),
        attribute: z.string().optional(),
      },
    },
    wrap((a: { project: string; kind: ExportKind; language?: 'en' | 'zh'; codes?: string[]; coder_a?: string; coder_b?: string; attribute?: string }) => {
      const { p } = open(a.project);
      const v = a.attribute ? p.variables.find((x) => x.name.toLowerCase() === a.attribute!.toLowerCase() || x.id === a.attribute) : undefined;
      if (a.attribute && !v) throw new UserError(`No attribute "${a.attribute}".`);
      if (!!a.coder_a !== !!a.coder_b) throw new UserError('Give both coder_a and coder_b, or neither.');
      const r = makeExport(p, a.kind, {
        lang: a.language ?? 'en',
        codes: a.codes?.map((c) => code(p, c).id),
        coderA: a.coder_a ? userRef(p, a.coder_a).id : undefined,
        coderB: a.coder_b ? userRef(p, a.coder_b).id : undefined,
        attribute: v?.id,
      });
      const saved = saveFile(r.fileName, r.data);
      return { saved: saved.path, ...(r.report?.length ? { notes: r.report } : {}), ...(a.kind === 'ai-statement' ? { text: String(r.data) } : {}) };
    }),
  );

  tool(
    'ai_use_statement',
    {
      title: 'AI use statement',
      description: 'A draft paragraph describing how AI was used in this project (suggestions made, accepted, rejected), from the audit log, for the methods section. The researcher must complete the bracketed parts.',
      inputSchema: { project: projectArg, language: z.enum(['en', 'zh']).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project, language }: { project: string; language?: 'en' | 'zh' }) => {
      const { p } = open(project);
      return makeExport(p, 'ai-statement', { lang: language ?? 'en' }).data;
    }),
  );

  return server;
}
