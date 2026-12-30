// The project workspace: top bar, sidebar with documents and the code tree, and the main views.
import { Boundary } from './Boundary.tsx';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Undo2,
  Redo2,
  Download,
  FileText,
  Plus,
  ChevronRight,
  MoreHorizontal,
  Search,
  Languages,
  Home as HomeIcon,
  Highlighter,
  BookMarked,
  Users,
  BarChart3,
  NotebookPen,
  PanelLeft,
  Bot,
  UserRound,
  Plug,
} from 'lucide-react';
import { aboutFile, codeTree, codePath, applyChange, mergeChanges, descendants, normalizeText, type Project, type User, type Change, type Code } from '../../core/model.ts';
import * as ops from '../../core/ops.ts';
import { frequencies, regions, retrieve } from '../../core/analysis.ts';
import { casesOfDoc } from '../../core/speakers.ts';
import { api, fileBase64, type Saved } from './api.ts';
import { t, errText, getLang, setLang, useLang, loc } from './i18n.ts';
import { Confirm, Menu, Modal, toast } from './ui.tsx';
import { useProject, useProjectState, currentCoder, setCurrentCoder, useCode, type ProjectState } from './state.ts';
import { DocView } from './DocView.tsx';
import { Analysis, showPassages } from './Analysis.tsx';
import { CodebookView, CasesView, MemosView, AIView } from './Views.tsx';
import { AIDialog, CodeDialog, MergeDialog, MoveDialog, CoderDialog, CodeMemoDialog, Logo, savedToast } from './dialogs.tsx';
import { DesktopLink, ONLINE } from './online.tsx';

export type View = 'code' | 'codebook' | 'cases' | 'analysis' | 'memos' | 'ai';

export interface Ctx {
  s: ProjectState;
  p: Project;
  me: User;
  apply: (change: Change, label?: string) => boolean;
  /** Run an operation that may throw a user error; shows the message instead. */
  run: (f: () => Change | null, label?: string, key?: string) => boolean;
  view: View;
  setView: (v: View) => void;
  doc: string | null;
  openDoc: (id: string, span?: [number, number]) => void;
  focusSpan: [number, number] | null;
  code: string | null;
  setCode: (id: string | null) => void;
  /** Set by the document view: the text selected now, if any. */
  selection: React.MutableRefObject<{ doc: string; start: number; end: number } | null>;
  /** Show and count only this coder's work (blind coding) */
  onlyMine: boolean;
  setOnlyMine: (v: boolean) => void;
  /** Apply a code to the current selection. */
  codeSelection: (codeId: string) => boolean;
  exportFile: (kind: string, extra?: Record<string, unknown>) => void;
  dialog: (d: ReactNode) => void;
}

const C = createContext<Ctx | null>(null);
export const useCtx = () => useContext(C)!;

export function Workspace({ id, onClose }: { id: string; onClose: () => void }) {
  useLang();
  const { state, error } = useProjectState(id);
  if (error)
    return (
      <div className="center-msg">
        <p className="error">{error}</p>
        <button type="button" className="btn" onClick={onClose}>
          {t('backToProjects')}
        </button>
      </div>
    );
  if (!state) return <div className="center-msg muted">{t('loading')}</div>;
  return <Loaded s={state} onClose={onClose} />;
}

/** Passages, and codings where several coders marked the same ones. */
export const amount = (passages: number, codings: number) => (passages === codings ? t('nPassages', { n: passages }) : t('nPassagesCodings', { n: passages, k: codings }));

function kept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private window: only not remembered
  }
}

function Loaded({ s, onClose }: { s: ProjectState; onClose: () => void }) {
  useProject(s);
  const p = s.project;
  const [coderId, setCoderId] = useState(() => currentCoder(s.id, p).id);
  const me = p.users.find((u) => u.id === coderId) ?? currentCoder(s.id, p);
  const [view, setView] = useState<View>('code');
  const [doc, setDoc] = useState<string | null>(() => {
    // Where one was working last
    const last = kept(`qualsmith.doc.${s.id}`);
    return p.documents.some((d) => d.id === last) ? last : (p.documents[0]?.id ?? null);
  });
  const [focusSpan, setFocusSpan] = useState<[number, number] | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [dialogNode, setDialogNode] = useState<ReactNode>(null);
  // A second coder starts blind: agreement means nothing if one has seen the other's codes
  const [blind, setBlind] = useState<Record<string, boolean>>(() => JSON.parse(kept(`qualsmith.blind.${s.id}`) || '{}'));
  const onlyMine = blind[me.id] ?? p.users.find((u) => u.kind === 'human')?.id !== me.id;
  const setOnlyMine = (v: boolean) => {
    const next = { ...blind, [me.id]: v };
    setBlind(next);
    keep(`qualsmith.blind.${s.id}`, JSON.stringify(next));
  };
  /** In a narrow window the lists on the left open over the page */
  const [side, setSide] = useState(false);
  const selection = useRef<{ doc: string; start: number; end: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Keep a valid document open
  useEffect(() => {
    if (doc && !p.documents.some((d) => d.id === doc)) setDoc(p.documents[0]?.id ?? null);
    if (!doc && p.documents.length) setDoc(p.documents[0].id);
    if (code && !p.codes.some((c) => c.id === code)) setCode(null);
  }, [p, doc, code]);

  useEffect(() => {
    if (doc) keep(`qualsmith.doc.${s.id}`, doc);
  }, [doc, s.id]);

  useEffect(() => {
    s.onExternal = (n) => {
      if (n > 0) toast(t('newSuggestions', { n }), 'info', { label: t('review'), run: () => setView('ai') });
      else toast(t('updatedElsewhere'));
    };
    return () => {
      s.onExternal = undefined;
    };
  }, [s]);

  const apply = useCallback((change: Change, label = '') => s.apply(change, label), [s]);
  const run = useCallback(
    (f: () => Change | null, label = '', key?: string) => {
      try {
        const ch = f();
        return ch ? s.apply(ch, label, key) : false;
      } catch (e) {
        toast(errText(e), 'error');
        return false;
      }
    },
    [s],
  );
  const openDoc = useCallback((docId: string, span?: [number, number]) => {
    setView('code');
    setDoc(docId);
    setFocusSpan(span ?? null);
  }, []);
  const codeSelection = useCallback(
    (codeId: string) => {
      const sel = selection.current;
      if (!sel) return false;
      const ok = run(() => ops.codeSpan(s.project, { doc: sel.doc, start: sel.start, end: sel.end, code: codeId, user: me.id }).change, t('undoCode'));
      if (ok) {
        useCode(s.id, codeId);
        setCode(codeId);
        selection.current = null;
        window.dispatchEvent(new Event('qualsmith:coded'));
      }
      return ok;
    },
    [run, s, me.id],
  );
  const exportFile = useCallback(
    (kind: string, extra: Record<string, unknown> = {}) => {
      api.export(s.id, { kind, lang: getLang(), ...extra }).then(
        (r) => {
          savedToast(r);
          if (r.report?.length) setDialogNode(<ReportDialog report={r.report} onClose={() => setDialogNode(null)} />);
        },
        (e) => toast(errText(e), 'error'),
      );
    },
    [s.id],
  );

  const ctx: Ctx = {
    s,
    p,
    me,
    apply,
    run,
    view,
    setView,
    doc,
    openDoc,
    focusSpan,
    code,
    setCode,
    selection,
    onlyMine,
    setOnlyMine,
    codeSelection,
    exportFile,
    dialog: (d) => setDialogNode(d),
  };

  // Keyboard shortcuts and native menu commands
  useEffect(() => {
    const cmd = (c: string) => {
      if (c === 'undo') s.undo();
      else if (c === 'redo') s.redo();
      else if (c === 'import') fileRef.current?.click();
      else if (c === 'exportQuotes') exportFile('quotes-docx');
      else if (c === 'exportProject') exportFile('qdpx');
    };
    (window as any).__qualsmithEditor = cmd;
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !typing && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && !typing && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      (window as any).__qualsmithEditor = undefined;
    };
  }, [s, exportFile]);

  // Closing or reloading the page keeps what is being typed
  useEffect(() => {
    const f = () => (document.activeElement as HTMLElement | null)?.blur?.();
    window.addEventListener('pagehide', f);
    return () => window.removeEventListener('pagehide', f);
  }, []);

  const importDocs = async (files: File[]) => {
    if (!files.length) return;
    toast(t('importing', { n: files.length }));
    try {
      const payload = [];
      for (const f of files) {
        if (f.size > 150 * 1024 * 1024) {
          toast(t('fileTooLarge', { name: f.name }), 'error');
          continue;
        }
        payload.push({ name: f.name, data: await fileBase64(f) });
      }
      const out = await api.extract(payload);
      let cur = s.project;
      let change: Change = {};
      let first: string | null = null;
      let added = 0;
      const errors: string[] = [];
      const notes: string[] = [];
      for (const x of out) {
        if (x.error) {
          errors.push(aboutFile(x.name, getLang() === 'zh' ? (x.zh ?? x.error) : x.error));
          continue;
        }
        try {
          const same = cur.documents.find((d) => d.text === normalizeText(x.text!));
          if (same) {
            notes.push(t('sameText', { name: x.name, other: same.name }));
            first ??= same.id;
            continue;
          }
          const r = ops.addDocument(cur, x.name, x.text!, x.name);
          added++;
          cur = applyChange(cur, r.change).project;
          change = mergeChanges(change, r.change);
          first ??= r.doc.id;
          if (x.note) notes.push(`${x.name}: ${loc(x.note)}`);
        } catch (e) {
          errors.push(aboutFile(x.name, errText(e)));
        }
      }
      if (apply(change, t('undoImport'))) {
        if (first) openDoc(first);
        toast(t('imported', { n: added }));
        // Several people in one document: whose words are whose decides every count
        const ids = new Set(change.upsert?.documents?.map((d) => d.id));
        const g = ops.groupDocuments(s.project).filter((x) => ids.has(x.doc.id) && x.free.length);
        if (g.length) toast(t('groupFound', { name: g[0].doc.name, names: g[0].free.join(', ') }), 'info', { label: t('caseForEachSpeaker', { n: g[0].free.length }), run: () => run(() => ops.casesForSpeakers(s.project, g[0].doc.id, g[0].free), t('undoCase')) });
      } else if (first) openDoc(first);
      if (errors.length || notes.length) setDialogNode(<ReportDialog report={[...errors, ...notes]} onClose={() => setDialogNode(null)} />);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const suggestions = p.codings.filter((k) => k.status === 'suggested').length;
  const tabs: { id: View; label: string; icon: ReactNode; badge?: number }[] = [
    { id: 'code', label: t('tabCoding'), icon: <Highlighter size={14} /> },
    { id: 'codebook', label: t('tabCodebook'), icon: <BookMarked size={14} /> },
    { id: 'cases', label: t('tabCases'), icon: <Users size={14} /> },
    { id: 'analysis', label: t('tabAnalysis'), icon: <BarChart3 size={14} /> },
    { id: 'memos', label: t('tabMemos'), icon: <NotebookPen size={14} /> },
    { id: 'ai', label: t('tabAI'), icon: <Bot size={14} />, badge: suggestions },
  ];

  return (
    <C.Provider value={ctx}>
      <div
        className="ws"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          void importDocs([...e.dataTransfer.files]);
        }}
      >
        <header className="topbar">
          <button type="button" className="icon-btn" title={t('backToProjects')} aria-label={t('backToProjects')} onClick={onClose}>
            <HomeIcon size={15} />
          </button>
          <button type="button" className="icon-btn side-toggle" title={t('documentsAndCodes')} aria-label={t('documentsAndCodes')} aria-expanded={side} onClick={() => setSide(!side)}>
            <PanelLeft size={15} />
          </button>
          <Logo small />
          <ProjectName />
          <button type="button" className="icon-btn" title={`${t('undo')}${s.undoLabel ? ': ' + s.undoLabel : ''}`} aria-label={t('undo')} disabled={!s.canUndo} onClick={() => s.undo()}>
            <Undo2 size={15} />
          </button>
          <button type="button" className="icon-btn" title={t('redo')} aria-label={t('redo')} disabled={!s.canRedo} onClick={() => s.redo()}>
            <Redo2 size={15} />
          </button>
          <span className={`save-status ${s.status}`}>{s.status === 'saving' || s.typing ? t('saving') : s.status === 'error' ? t('saveFailed') : t('saved')}</span>
          <span className="spacer" />
          <Menu
            align="right"
            trigger={(open) => (
              <button type="button" className="btn ghost coder-btn" title={t('codingAsHint')} onClick={open}>
                <UserRound size={14} /> <span className="wide-only">{t('codingAs', { name: me.name })}</span>
                <span className="narrow-only">{me.name}</span>
              </button>
            )}
            items={[
              ...p.users
                .filter((u) => u.kind === 'human')
                .map((u) => ({
                  label: `${u.id === me.id ? '✓ ' : ''}${u.name}`,
                  run: () => {
                    setCurrentCoder(s.id, u.id);
                    setCoderId(u.id);
                  },
                })),
              { label: t('addCoder'), run: () => setDialogNode(<CoderDialog onClose={() => setDialogNode(null)} onDone={(u) => (setCurrentCoder(s.id, u), setCoderId(u))} />) },
            ]}
          />
          {ONLINE ? <DesktopLink app="qualsmith" className="label" size={14} /> : (<button
            type="button"
            className={`btn ghost ai-toggle${p.aiAccess ? ' on' : ''}`}
            title={p.aiAccess ? t('aiAccessOnHint') : t('aiAccessOffHint')}
            onClick={() => setView('ai')}
          >
            <Plug size={14} /> <span className="label">{p.aiAccess ? t('aiOn') : t('aiOff')}</span>
            {suggestions > 0 && <span className="badge ai">{suggestions}</span>}
          </button>)}
          <Menu
            align="right"
            trigger={(open) => (
              <button type="button" className="btn ghost" onClick={open}>
                <Download size={14} /> <span className="label">{t('export')}</span>
              </button>
            )}
            items={[
              { label: t('exportQuotesWord'), run: () => exportFile('quotes-docx') },
              { label: t('exportQuotesExcel'), run: () => exportFile('quotes-xlsx') },
              { label: t('exportCodebookWord'), run: () => exportFile('codebook-docx') },
              { label: t('exportCodebookExcel'), run: () => exportFile('codebook-xlsx') },
              { label: t('exportCodebookQdc'), run: () => exportFile('codebook-qdc') },
              { label: t('exportMemos'), run: () => exportFile('memos-docx') },
              { label: t('exportAnalysis'), run: () => exportFile('analysis-xlsx') },
              { label: t('exportQdpx'), run: () => exportFile('qdpx') },
              { label: t('exportBackup'), run: () => exportFile('project') },
            ]}
          />
          <button type="button" className="icon-btn" title={t('language')} aria-label={t('language')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
            <Languages size={15} />
          </button>
        </header>
        <div className="ws-body">
          <aside className={`sidebar${side ? ' open' : ''}`} onClick={(e) => (e.target as HTMLElement).closest('.side-open') && setSide(false)}>
            <DocList onImport={() => fileRef.current?.click()} />
            <CodeTree />
          </aside>
          <main className="main">
            <nav className="tabs" role="tablist">
              {tabs.map((x) => (
                <button key={x.id} type="button" role="tab" aria-selected={view === x.id} className={`tab${view === x.id ? ' on' : ''}`} onClick={() => setView(x.id)}>
                  {x.icon}
                  {x.label}
                  {!!x.badge && <span className="badge ai">{x.badge}</span>}
                </button>
              ))}
            </nav>
            <div className="view">
              <Boundary key={view}>
              {view === 'code' && <DocView onImport={() => fileRef.current?.click()} />}
              {view === 'codebook' && <CodebookView />}
              {view === 'cases' && <CasesView />}
              {view === 'analysis' && <Analysis />}
              {view === 'memos' && <MemosView />}
              {view === 'ai' && <AIView />}
              </Boundary>
            </div>
          </main>
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".txt,.md,.docx,.odt,.rtf,.pdf,.vtt,.srt"
          hidden
          onChange={(e) => {
            const fs = [...(e.target.files ?? [])];
            e.target.value = '';
            void importDocs(fs);
          }}
        />
        {dialogNode}
      </div>
    </C.Provider>
  );
}

function ReportDialog({ report, onClose }: { report: string[]; onClose: () => void }) {
  return (
    <Modal title={t('notes')} onClose={onClose} footer={<button type="button" className="btn primary" onClick={onClose}>{t('ok')}</button>}>
      <ul className="report-list">
        {report.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </Modal>
  );
}

function ProjectName() {
  const { p, apply } = useCtx();
  const [v, setV] = useState(p.name);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setV(p.name);
  }, [p.name, editing]);
  const commit = () => {
    setEditing(false);
    const n = v.trim();
    if (n && n !== p.name) apply({ set: { name: n.slice(0, 200) } }, t('undoRename'));
    else setV(p.name);
  };
  return (
    <input
      className="project-title"
      value={v}
      aria-label={t('projectName')}
      title={p.name}
      style={{ width: `calc(${Math.min(48, Math.max(10, [...v].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0) + 2))}ch + 12px)` }}
      onFocus={() => setEditing(true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(p.name);
          setEditing(false);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

// ---------- Documents ----------

function DocList({ onImport }: { onImport: () => void }) {
  const { p, me, onlyMine, doc, openDoc, run, dialog, view } = useCtx();
  const counts = useMemo(() => {
    // Passages, counted as everywhere else
    const m = new Map(p.documents.map((d) => [d.id, { c: 0, s: 0 }]));
    for (const byDoc of regions(p, onlyMine ? { users: [me.id] } : {}).values()) for (const [d, l] of byDoc) m.get(d)!.c += l.length;
    for (const k of p.codings) if (k.status === 'suggested' && (!onlyMine || k.user === me.id)) m.get(k.doc)!.s++;
    return m;
  }, [p, onlyMine, me.id]);
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <section className="side-section docs">
      <header className="side-head">
        <span>{t('documents')}</span>
        <span className="muted small">{p.documents.length}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" title={t('importDocs')} aria-label={t('importDocs')} onClick={onImport}>
          <Plus size={15} />
        </button>
      </header>
      <ul className="side-list">
        {p.documents.length === 0 && (
          <li className="side-empty">
            <button type="button" className="link" onClick={onImport}>
              {t('importDocs')}
            </button>
            <span className="muted small">{t('importDocsHint')}</span>
          </li>
        )}
        {p.documents.map((d) => {
          const c = counts.get(d.id);
          const who = casesOfDoc(p, d.id);
          return (
            <li key={d.id} className={`side-item${doc === d.id && view === 'code' ? ' on' : ''}`}>
              {renaming === d.id ? (
                <input
                  className="input inline"
                  autoFocus
                  defaultValue={d.name}
                  onBlur={(e) => {
                    const n = e.target.value.trim();
                    setRenaming(null);
                    if (n && n !== d.name) run(() => ({ upsert: { documents: [{ ...d, name: n.slice(0, 200) }] } }), t('undoRename'));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <button type="button" className="side-open" onClick={() => openDoc(d.id)} title={d.name}>
                  <FileText size={14} className="muted" />
                  <span className="side-name">{d.name}</span>
                  {who.length > 0 && <span className="case-tag" title={who.map((x) => x.name).join(', ')}>{who.length > 1 ? t('nCases', { n: who.length }) : who[0].name}</span>}
                  {c?.s ? <span className="badge ai" title={t('openSuggestions')}>{c.s}</span> : null}
                  <span className="count">{c?.c ?? 0}</span>
                </button>
              )}
              <Menu
                align="right"
                trigger={(open) => (
                  <button type="button" className="icon-btn hover" aria-label={t('more')} onClick={open}>
                    <MoreHorizontal size={14} />
                  </button>
                )}
                items={[
                  { label: t('rename'), run: () => setRenaming(d.id) },
                  {
                    label: t('delete'),
                    danger: true,
                    run: () =>
                      dialog(
                        <Confirm
                          title={t('deleteDocQ', { name: d.name })}
                          body={t('deleteDocBody', { n: amount([...regions(p).values()].reduce((n, m) => n + (m.get(d.id)?.length ?? 0), 0), p.codings.filter((k) => k.doc === d.id).length) })}
                          danger
                          onClose={() => dialog(null)}
                          onConfirm={() => run(() => ops.removeDocuments(p, [d.id]), t('undoDeleteDoc'))}
                        />,
                      ),
                  },
                ]}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------- Code tree ----------

function CodeTree() {
  const { p, me, onlyMine, run, code, setCode, codeSelection, dialog, view } = useCtx();
  const [filter, setFilter] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const tree = codeTree(p);
  const kids = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of p.codes) if (c.parent) m.set(c.parent, (m.get(c.parent) ?? 0) + 1);
    return m;
  }, [p.codes]);
  const counts = useMemo(() => {
    // The same numbers as in Analysis and the codebook
    const own = new Map(frequencies(p, onlyMine ? { users: [me.id] } : {}).map((x) => [x.code, x.segmentsWithChildren]));
    const sug = new Map<string, number>();
    for (const k of p.codings) if (k.status === 'suggested' && (!onlyMine || k.user === me.id)) sug.set(k.code, (sug.get(k.code) ?? 0) + 1);
    return { own, sug };
  }, [p, onlyMine, me.id]);
  const f = filter.trim().toLowerCase();
  const visible = tree.filter(({ code: c }) => {
    if (f) return codePath(p, c.id).toLowerCase().includes(f);
    // Hidden when an ancestor is collapsed
    for (let q = c.parent; q; q = p.codes.find((x) => x.id === q)?.parent ?? null) if (closed.has(q)) return false;
    return true;
  });
  const newCode = (parent: string | null = null) =>
    dialog(
      <CodeDialog
        parent={parent}
        onClose={() => dialog(null)}
        onSave={(v) => {
          let id: string | null = null;
          const ok = run(() => {
            const r = ops.addCode(p, { ...v, parent: v.parent, user: me.id });
            id = r.code.id;
            return r.change;
          }, t('undoNewCode'));
          if (ok && id) {
            // Code the selected text right away
            codeSelection(id);
            setCode(id);
          }
          return ok;
        }}
      />,
    );
  const move = (from: string, to: string | null) => run(() => ops.updateCode(p, from, { parent: to }), t('undoMoveCode'));
  return (
    <section className="side-section codes">
      <header className="side-head">
        <span>{t('codes')}</span>
        <span className="muted small">{p.codes.length}</span>
        <span className="spacer" />
        <button type="button" className="icon-btn" title={t('newCode')} aria-label={t('newCode')} onClick={() => newCode(null)}>
          <Plus size={15} />
        </button>
      </header>
      {p.codes.length > 8 && (
        <div className="side-search">
          <Search size={13} className="muted" />
          <input className="input bare" placeholder={t('findCode')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
      )}
      <ul
        className={`side-list tree${drag ? ' dragging' : ''}`}
        onDragOver={(e) => {
          if (drag) {
            e.preventDefault();
            setOver('');
          }
        }}
        onDrop={(e) => {
          if (drag && over === '') {
            e.preventDefault();
            move(drag, null);
          }
          setDrag(null);
          setOver(null);
        }}
      >
        {p.codes.length === 0 && (
          <li className="side-empty">
            <button type="button" className="link" onClick={() => newCode(null)}>
              {t('newCode')}
            </button>
            <span className="muted small">{t('newCodeHint')}</span>
          </li>
        )}
        {visible.map(({ code: c, depth }) => {
          // Parents show their own codings plus those of their subcodes
          const n = counts.own.get(c.id) ?? 0;
          const sg = counts.sug.get(c.id) ?? 0;
          const hasKids = (kids.get(c.id) ?? 0) > 0;
          return (
            <li
              key={c.id}
              onContextMenu={(e) => {
                e.preventDefault();
                (e.currentTarget.querySelector('.menu-wrap button') as HTMLButtonElement | null)?.click();
              }}
              className={`side-item code-row${code === c.id ? ' on' : ''}${over === c.id ? ' drop' : ''}`}
              style={{ paddingLeft: 4 + depth * 14 }}
              draggable
              onDragStart={(e) => {
                setDrag(c.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', c.name);
              }}
              onDragEnd={() => (setDrag(null), setOver(null))}
              onDragOver={(e) => {
                if (!drag || drag === c.id || descendants(p, drag).has(c.id)) return;
                e.preventDefault();
                e.stopPropagation();
                setOver(c.id);
              }}
              onDrop={(e) => {
                if (!drag || over !== c.id) return;
                e.preventDefault();
                e.stopPropagation();
                move(drag, c.id);
                setDrag(null);
                setOver(null);
              }}
            >
              <button
                type="button"
                className={`caret-btn${hasKids ? '' : ' none'}`}
                aria-label={closed.has(c.id) ? t('expand') : t('collapse')}
                tabIndex={hasKids ? 0 : -1}
                onClick={() => {
                  const nx = new Set(closed);
                  if (nx.has(c.id)) nx.delete(c.id);
                  else nx.add(c.id);
                  setClosed(nx);
                }}
              >
                {hasKids && <ChevronRight size={12} className={`caret${closed.has(c.id) ? '' : ' open'}`} />}
              </button>
              <button
                type="button"
                className="side-open"
                title={c.description ? `${codePath(p, c.id)}\n\n${c.description}` : codePath(p, c.id)}
                onClick={() => {
                  // With text selected, clicking a code codes it (as in NVivo); otherwise it selects the code
                  if (view === 'code' && codeSelection(c.id)) return;
                  setCode(code === c.id ? null : c.id);
                }}
              >
                <span className="dot" style={{ background: c.color }} />
                <span className="side-name">{f ? codePath(p, c.id) : c.name}</span>
                {sg > 0 && <span className="badge ai">{sg}</span>}
                <span className="count">{n}</span>
              </button>
              <CodeMenu c={c} onNewChild={() => newCode(c.id)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CodeMenu({ c, onNewChild }: { c: Code; onNewChild: () => void }) {
  const { p, run, dialog, setView, setCode } = useCtx();
  return (
    <Menu
      align="right"
      trigger={(open) => (
        <button type="button" className="icon-btn hover" aria-label={t('more')} onClick={open}>
          <MoreHorizontal size={14} />
        </button>
      )}
      items={[
        {
          label: t('editCode'),
          run: () =>
            dialog(
              <CodeDialog
                code={c}
                onClose={() => dialog(null)}
                onSave={(v) => run(() => ops.updateCode(p, c.id, { name: v.name, description: v.description, color: v.color, parent: v.parent }), t('undoEditCode'))}
              />,
            ),
        },
        { label: t('memoOnCode'), run: () => dialog(<CodeMemoDialog code={c} onClose={() => dialog(null)} />) },
        { label: t('newSubcode'), run: onNewChild },
        {
          label: t('showSegments'),
          run: () => {
            setCode(c.id);
            showPassages();
            setView('analysis');
          },
        },
        { label: t('moveTo'), run: () => dialog(<MoveDialog code={c} onClose={() => dialog(null)} />) },
        ...(c.parent ? [{ label: t('moveTop'), run: () => run(() => ops.updateCode(p, c.id, { parent: null }), t('undoMoveCode')) }] : []),
        { label: t('mergeInto'), run: () => dialog(<MergeDialog from={c} onClose={() => dialog(null)} />) },
        {
          label: t('delete'),
          danger: true,
          run: () => {
            const n = amount(retrieve(p, c.id, {}, false, 0).length, p.codings.filter((k) => k.code === c.id).length);
            dialog(
              <Confirm
                title={t('deleteCodeQ', { name: c.name })}
                body={t('deleteCodeBody', { n })}
                danger
                onClose={() => dialog(null)}
                onConfirm={() => run(() => ops.deleteCode(p, c.id), t('undoDeleteCode'))}
              />,
            );
          },
        },
      ]}
    />
  );
}

/** Saved-file toast with a link to the file. */
export function saved(r: Saved) {
  savedToast(r);
}
