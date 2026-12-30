// Codebook, cases and attributes, memos, and the AI panel (access, suggestions to review, audit log).
import { useMemo, useRef, useState } from 'react';
import { Plus, Download, FileUp, Check, X, ShieldCheck, Trash2, Copy, Plug, Bot } from 'lucide-react';
import { codePath, codeTree, type Memo } from '../../core/model.ts';
import * as ops from '../../core/ops.ts';
import * as A from '../../core/analysis.ts';
import { paragraphs, paragraphAt } from '../../core/paragraphs.ts';
import { casesOfDoc } from '../../core/speakers.ts';
import { useCtx } from './Workspace.tsx';
import { showPassages } from './Analysis.tsx';
import { api, fileBase64 } from './api.ts';
import { t, errText, getLang, fmtDate } from './i18n.ts';
import { toast, Confirm } from './ui.tsx';
import { SpeakerCases, Textarea } from './DocView.tsx';
import { AIDialog, CodeDialog } from './dialogs.tsx';
import { aiStatement as aiStatementText } from '../../core/statement.ts';
import { DesktopLink, ONLINE } from './online.tsx';

// ---------- Codebook ----------

export function CodebookView() {
  const { p, run, me, exportFile, dialog, setCode, setView } = useCtx();
  const fr = useMemo(() => new Map(A.frequencies(p).map((f) => [f.code, f])), [p]);
  const tree = codeTree(p);
  const ai = new Set(p.users.filter((u) => u.kind === 'ai').map((u) => u.id));
  return (
    <div className="page">
      <div className="page-head">
        <h2>{t('tabCodebook')}</h2>
        <span className="muted">{t('countCodes', { n: p.codes.length })}</span>
        <span className="spacer" />
        <button
          type="button"
          className="btn small"
          onClick={() => dialog(<CodeDialog onClose={() => dialog(null)} onSave={(v) => run(() => ops.addCode(p, { ...v, user: me.id }).change, t('undoNewCode'))} />)}
        >
          <Plus size={13} /> {t('newCode')}
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('codebook-docx')}>
          <Download size={13} /> Word
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('codebook-xlsx')}>
          <Download size={13} /> Excel
        </button>
        <button type="button" className="btn small" title={t('qdcHint')} onClick={() => exportFile('codebook-qdc')}>
          <Download size={13} /> .qdc
        </button>
      </div>
      <p className="muted small">{t('codebookIntro')}</p>
      {tree.length === 0 ? (
        <p className="muted">{t('noCodesYet')}</p>
      ) : (
        <table className="table codebook">
          <thead>
            <tr>
              <th style={{ width: '28%' }}>{t('code')}</th>
              <th>{t('definition')}</th>
              <th className="num">{t('unitSegments')}</th>
              <th className="num">{p.cases.length ? t('unitCases') : t('unitDocs')}</th>
            </tr>
          </thead>
          <tbody>
            {tree.map(({ code: c, depth }) => {
              const f = fr.get(c.id)!;
              return (
                <tr key={c.id}>
                  <td style={{ paddingLeft: 8 + depth * 18 }}>
                    <div className="cb-name">
                    <label className="color-dot" title={t('color')}>
                      <span className="dot" style={{ background: c.color }} />
                      <input type="color" value={c.color} onChange={(e) => run(() => ops.updateCode(p, c.id, { color: e.target.value }), t('undoEditCode'))} />
                    </label>
                    <input
                      className="input bare code-name"
                      defaultValue={c.name}
                      key={c.name}
                      aria-label={t('codeName')}
                      onBlur={(e) => {
                        const n = e.target.value.trim();
                        if (n && n !== c.name) {
                          if (!run(() => ops.updateCode(p, c.id, { name: n }), t('undoEditCode'))) e.target.value = c.name;
                        } else e.target.value = c.name;
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    />
                    {ai.has(c.createdBy) && (
                      <span className="tag ai" title={t('madeByAI')}>
                        <Bot size={10} /> AI
                      </span>
                    )}
                    </div>
                  </td>
                  <td>
                    <Textarea rows={1} value={c.description} placeholder={t('definitionHint')} onCommit={(v, key) => run(() => ops.updateCode(p, c.id, { description: v }), t('undoEditCode'), key)} />
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="link-plain"
                      onClick={() => {
                        setCode(c.id);
                        showPassages();
                        setView('analysis');
                      }}
                    >
                      {f.segments}
                    </button>
                    {f.segmentsWithChildren > f.segments && <div className="muted small">{t('inSubcodes', { n: f.segmentsWithChildren - f.segments })}</div>}
                  </td>
                  <td className="num">
                    {p.cases.length ? f.cases : f.documents}
                    {(p.cases.length ? f.casesWithChildren > f.cases : f.documentsWithChildren > f.documents) && <div className="muted small">{t('withSubcodes', { n: p.cases.length ? f.casesWithChildren : f.documentsWithChildren })}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------- Cases ----------

export function CasesView() {
  const { p, run, dialog } = useCtx();
  const fileRef = useRef<HTMLInputElement>(null);
  const [newAttr, setNewAttr] = useState('');
  const groups = ops.groupDocuments(p);
  const unassigned = p.documents.filter((d) => !casesOfDoc(p, d.id).length && !groups.some((g) => g.doc.id === d.id));
  const free = groups.flatMap((g) => g.free.map((name) => ({ doc: g.doc, name })));
  const docName = (id: string) => p.documents.find((x) => x.id === id)?.name ?? '';
  const importTable = async (f: File) => {
    try {
      const { rows } = await api.extractTable(f.name, await fileBase64(f));
      if (rows.length < 2) throw new Error(t('tableEmpty'));
      const r = ops.casesFromTable(p, rows[0].map(String), rows.slice(1).map((x) => x.map(String)));
      if (run(() => r.change, t('undoImportCases'))) {
        const few = (l: string[]) => l.slice(0, 6).join(', ') + (l.length > 6 ? ', …' : '');
        const parts = [...(r.matched.length ? [t('attrMatched', { n: r.matched.length })] : []), ...(r.created.length ? [t('attrCreated', { n: r.created.length, names: few(r.created) })] : [])];
        toast(parts.join(' · '));
        if (r.withoutDocument.length && p.documents.length) toast(t('attrNoDoc', { names: few(r.withoutDocument) }), 'error');
      }
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  return (
    <div className="page">
      <div className="page-head">
        <h2>{t('tabCases')}</h2>
        <span className="muted">{t('countCases', { n: p.cases.length })}</span>
        <span className="spacer" />
        {unassigned.length > 0 && (
          <button
            type="button"
            className="btn small"
            onClick={() => run(() => ops.casesForDocuments(p, unassigned.map((d) => d.id)), t('undoCase'))}
          >
            <Plus size={13} /> {t('caseForEachDoc', { n: unassigned.length })}
          </button>
        )}
        <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
          <FileUp size={13} /> {t('importAttributes')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.csv,.tsv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importTable(f);
          }}
        />
      </div>
      <p className="muted small">{t('casesIntro')}</p>
      {groups.map((g) => (
        <section key={g.doc.id} className={`group-box${g.free.length ? ' todo' : ''}`}>
          <div>
            <h3>{t('groupTitle', { name: g.doc.name })}</h3>
            <p className="muted small">{g.doc && p.cases.some((c) => c.docs.includes(g.doc.id)) ? t('groupWithCase', { name: p.cases.find((c) => c.docs.includes(g.doc.id))!.name }) : t('groupIntro')}</p>
            {g.free.length > 0 && (
              <button type="button" className="btn small primary" onClick={() => run(() => ops.casesForSpeakers(p, g.doc.id, g.free), t('undoCase'))}>
                <Plus size={13} /> {t('caseForEachSpeaker', { n: g.free.length })}
              </button>
            )}
          </div>
          <SpeakerCases doc={g.doc.id} />
        </section>
      ))}
      <div className="table-wrap">
        <table className="table cases">
          <thead>
            <tr>
              <th>{t('case')}</th>
              <th>{t('documents')}</th>
              {p.variables.map((v) => (
                <th key={v.id}>
                  <input
                    className="input bare th-input"
                    defaultValue={v.name}
                    key={v.name}
                    aria-label={t('attribute')}
                    onBlur={(e) => {
                      const n = e.target.value.trim();
                      if (n && n !== v.name) run(() => ({ upsert: { variables: [{ ...v, name: n.slice(0, 200) }] } }), t('undoCase'));
                      else e.target.value = v.name;
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn hover"
                    aria-label={t('delete')}
                    title={t('deleteAttribute')}
                    onClick={() =>
                      dialog(
                        <Confirm
                          title={t('deleteAttributeQ', { name: v.name })}
                          danger
                          onClose={() => dialog(null)}
                          onConfirm={() =>
                            run(() => ({
                              remove: { variables: [v.id] },
                              upsert: { cases: p.cases.map((c) => ({ ...c, values: Object.fromEntries(Object.entries(c.values).filter(([k]) => k !== v.id)) })) },
                            }), t('undoCase'))
                          }
                        />,
                      )
                    }
                  >
                    <X size={12} />
                  </button>
                </th>
              ))}
              <th className="add-col">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newAttr.trim() && run(() => ops.addVariable(p, newAttr.trim()).change, t('undoCase'))) setNewAttr('');
                  }}
                >
                  <input className="input bare" placeholder={t('newAttribute')} value={newAttr} onChange={(e) => setNewAttr(e.target.value)} />
                </form>
              </th>
            </tr>
          </thead>
          <tbody>
            {p.cases.map((c) => (
              <tr key={c.id}>
                <td>
                  <input
                    className="input bare"
                    defaultValue={c.name}
                    key={c.name}
                    aria-label={t('case')}
                    onBlur={(e) => {
                      const n = e.target.value.trim();
                      if (n && n !== c.name) run(() => ({ upsert: { cases: [{ ...c, name: n.slice(0, 200) }] } }), t('undoCase'));
                      else e.target.value = c.name;
                    }}
                  />
                </td>
                <td>
                  <div className="chips">
                    {c.docs.map((d) => (
                      <span key={d} className="chip">
                        {p.documents.find((x) => x.id === d)?.name}
                        <button type="button" aria-label={t('remove')} onClick={() => run(() => ({ upsert: { cases: [{ ...c, docs: c.docs.filter((x) => x !== d) }] } }), t('undoCase'))}>
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    {c.speakers.map((s) => (
                      <span key={`${s.doc}|${s.name}`} className="chip" title={t('speaksIn', { name: s.name, doc: docName(s.doc) })}>
                        {s.name} · {docName(s.doc)}
                        <button type="button" aria-label={t('remove')} onClick={() => run(() => ops.assignSpeaker(p, s.doc, s.name, null), t('undoCase'))}>
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                    {unassigned.length + free.length > 0 && (
                      <select
                        className="select tiny"
                        value=""
                        aria-label={t('addDocument')}
                        onChange={(e) => {
                          const v = e.target.value;
                          const s = v.startsWith('s:') ? free[Number(v.slice(2))] : null;
                          if (v) run(() => (s ? ops.assignSpeaker(p, s.doc.id, s.name, { id: c.id }) : ops.upsertCase(p, { id: c.id, name: c.name, docs: [...c.docs, v] }).change), t('undoCase'));
                        }}
                      >
                        <option value="">+</option>
                        {unassigned.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                        {free.map((s, i) => (
                          <option key={`s${i}`} value={`s:${i}`}>
                            {s.name} · {s.doc.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </td>
                {p.variables.map((v) => (
                  <td key={v.id}>
                    <input
                      className="input bare"
                      defaultValue={c.values[v.id] ?? ''}
                      key={c.values[v.id] ?? ''}
                      aria-label={v.name}
                      onBlur={(e) => {
                        const x = e.target.value.trim();
                        if (x !== (c.values[v.id] ?? '')) run(() => ({ upsert: { cases: [{ ...c, values: { ...c.values, [v.id]: x.slice(0, 1000) } }] } }), t('undoCase'));
                      }}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className="icon-btn hover" aria-label={t('delete')} title={t('deleteCase')} onClick={() => run(() => ({ remove: { cases: [c.id] } }), t('undoCase'))}>
                    <Trash2 size={13} />
                  </button>
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={3 + p.variables.length}>
                <NewCase />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NewCase() {
  const { p, run } = useCtx();
  const [v, setV] = useState('');
  return (
    <form
      className="new-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim() && run(() => ops.upsertCase(p, { name: v.trim() }).change, t('undoCase'))) setV('');
      }}
    >
      <Plus size={13} className="muted" />
      <input className="input bare" placeholder={t('newCase')} value={v} onChange={(e) => setV(e.target.value)} />
    </form>
  );
}

// ---------- Memos ----------

export function MemosView() {
  const { p, run, me, openDoc, setCode, exportFile } = useCtx();
  const users = new Map(p.users.map((u) => [u.id, u]));
  const label = (m: Memo) => {
    const k = m.target;
    if (k.kind === 'project') return t('memoProject');
    if (k.kind === 'document') return `${t('memoDocument')}: ${p.documents.find((d) => d.id === k.id)?.name ?? ''}`;
    if (k.kind === 'code') return `${t('memoCode')}: ${codePath(p, k.id!)}`;
    if (k.kind === 'case') return `${t('memoCase')}: ${p.cases.find((c) => c.id === k.id)?.name ?? ''}`;
    const kk = p.codings.find((c) => c.id === k.id);
    return kk ? `${t('memoPassage')}: ${codePath(p, kk.code)} · ${p.documents.find((d) => d.id === kk.doc)?.name}` : t('memoPassage');
  };
  const go = (m: Memo) => {
    const k = m.target;
    if (k.kind === 'document') openDoc(k.id!);
    else if (k.kind === 'code') setCode(k.id!);
    else if (k.kind === 'coding') {
      const kk = p.codings.find((c) => c.id === k.id);
      if (kk) openDoc(kk.doc, [kk.start, kk.end]);
    }
  };
  // Newest first when the page opens; then a memo stays where it is while one writes in it
  const order = useRef<string[]>([]);
  const known = new Set(order.current);
  const fresh = p.memos.filter((m) => !known.has(m.id)).sort((a, b) => b.modified.localeCompare(a.modified));
  if (fresh.length) order.current = [...fresh.map((m) => m.id), ...order.current];
  const at = new Map(order.current.map((x, i) => [x, i]));
  const sorted = [...p.memos].sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return (
    <div className="page">
      <div className="page-head">
        <h2>{t('tabMemos')}</h2>
        <span className="muted">{p.memos.length}</span>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => {
          // An empty memo is waiting already: write in that one
          const empty = p.memos.find((m) => m.target.kind === 'project' && !m.text.trim() && m.user === me.id);
          if (empty || run(() => ops.writeMemo(p, { target: { kind: 'project' }, title: t('newMemoTitle'), text: '', user: me.id }).change, t('undoMemo'))) requestAnimationFrame(() => (document.querySelector(empty ? `[data-memo="${empty.id}"] textarea` : '.memo textarea') as HTMLElement | null)?.focus());
        }}>
          <Plus size={13} /> {t('newMemo')}
        </button>
        <button type="button" className="btn small" disabled={!p.memos.length} onClick={() => exportFile('memos-docx')}>
          <Download size={13} /> Word
        </button>
      </div>
      <p className="muted small">{t('memosIntro')}</p>
      <ul className="memos">
        {sorted.map((m) => {
          const u = users.get(m.user);
          return (
            <li key={m.id} className="memo" data-memo={m.id}>
              <div className="memo-head">
                <input
                  className="input bare memo-title"
                  defaultValue={m.title}
                  key={m.title}
                  placeholder={t('memoTitle')}
                  onBlur={(e) => e.target.value !== m.title && run(() => ({ upsert: { memos: [{ ...m, title: e.target.value.slice(0, 200), modified: new Date().toISOString() }] } }), t('undoMemo'))}
                />
                <button type="button" className="link small" onClick={() => go(m)} disabled={m.target.kind === 'project' || m.target.kind === 'case'}>
                  {label(m)}
                </button>
                <span className="spacer" />
                <span className="muted small nowrap">
                  {u?.name}
                  {u?.kind === 'ai' ? ' (AI)' : ''} · {fmtDate(m.modified)}
                </span>
                <button type="button" className="icon-btn hover" aria-label={t('delete')} onClick={() => run(() => ({ remove: { memos: [m.id] } }), t('undoMemo'))}>
                  <Trash2 size={13} />
                </button>
              </div>
              <Textarea rows={4} value={m.text} placeholder={t('memoHint')} onCommit={(v, key) => run(() => ({ upsert: { memos: [{ ...m, text: v, modified: new Date().toISOString() }] } }), t('undoMemo'), key)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------- AI ----------

export function AIView() {
  const { p, apply, run, me, openDoc, exportFile, dialog } = useCtx();
  const sug = p.codings.filter((k) => k.status === 'suggested');
  const byDoc = new Map<string, typeof sug>();
  for (const k of sug) byDoc.set(k.doc, [...(byDoc.get(k.doc) ?? []), k]);
  const users = new Map(p.users.map((u) => [u.id, u]));
  const [showLog, setShowLog] = useState(false);
  const statement = aiStatementText(p, getLang());
  const review = (ids: string[], decision: 'accept' | 'reject') => run(() => ops.reviewSuggestions(p, ids, decision, me, 'in Qualsmith'), decision === 'accept' ? t('undoAccept') : t('undoReject'));
  return (
    <div className="page ai-page">
      <section className={`ai-access${p.aiAccess ? ' on' : ''}`}>
        <ShieldCheck size={22} />
        <div>
          <h3>{p.aiAccess ? t('aiAccessOnTitle') : t('aiAccessOffTitle')}</h3>
          <p className="muted">{p.aiAccess ? t('aiAccessOnBody') : t('aiAccessOffBody')}</p>
        </div>
        <span className="spacer" />
        <button
          type="button"
          className={`btn ${p.aiAccess ? '' : 'primary'}`}
          onClick={() => {
            const on = !p.aiAccess;
            const go = () => apply({ set: { aiAccess: on }, log: [{ at: new Date().toISOString(), user: me.id, action: on ? 'ai-access-on' : 'ai-access-off', detail: on ? 'AI access switched on' : 'AI access switched off' }] }, on ? t('aiOn') : t('aiOff'));
            // Sharing interview data is a decision, not a click
            if (on) dialog(<Confirm title={t('turnOnAIQ')} body={t('aiAccessOffBody')} onClose={() => dialog(null)} onConfirm={go} />);
            else go();
          }}
        >
          {p.aiAccess ? t('turnOffAI') : t('turnOnAI')}
        </button>
        {ONLINE ? <DesktopLink app="qualsmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => dialog(<AIDialog onClose={() => dialog(null)} />)}>
          <Plug size={14} /> {t('connectAI')}
        </button>)}
      </section>

      <div className="page-head">
        <h2>{t('suggestionsTitle')}</h2>
        <span className="muted">{sug.length}</span>
        <span className="spacer" />
        {sug.length > 0 && (
          <>
            <button type="button" className="btn small" onClick={() => review(sug.map((k) => k.id), 'reject')}>
              <X size={13} /> {t('rejectAll')}
            </button>
            <button type="button" className="btn small primary" onClick={() => review(sug.map((k) => k.id), 'accept')}>
              <Check size={13} /> {t('acceptAll')}
            </button>
          </>
        )}
      </div>
      {sug.length === 0 ? (
        <p className="muted">{t('noSuggestions')}</p>
      ) : (
        <>
          <p className="muted small">{t('suggestionsIntro')}</p>
          {[...byDoc.entries()].map(([docId, list]) => {
            const d = p.documents.find((x) => x.id === docId)!;
            const paras = paragraphs(d.text);
            return (
              <section key={docId} className="sug-group">
                <h3>
                  {d.name} <span className="muted small">({list.length})</span>
                </h3>
                <ul className="segments">
                  {list
                    .sort((a, b) => a.start - b.start)
                    .map((k) => {
                      const c = p.codes.find((x) => x.id === k.code)!;
                      return (
                        <li key={k.id} className="segment sug">
                          <div className="seg-meta">
                            <span className="dot" style={{ background: c.color }} />
                            <strong>{codePath(p, c.id)}</strong>
                            <button type="button" className="link small" onClick={() => openDoc(d.id, [k.start, k.end])}>
                              ¶{paragraphAt(paras, k.start)}
                            </button>
                            <span className="spacer" />
                            <span className="muted small">
                              <Bot size={11} className="ai-ico" /> {users.get(k.user)?.name}
                            </span>
                          </div>
                          <p className="seg-text">
                            <mark>{d.text.slice(k.start, k.end)}</mark>
                          </p>
                          {k.rationale && <p className="cc-why">{k.rationale}</p>}
                          <div className="cc-actions">
                            <button type="button" className="btn small primary" onClick={() => review([k.id], 'accept')}>
                              <Check size={13} /> {t('accept')}
                            </button>
                            <button type="button" className="btn small" onClick={() => review([k.id], 'reject')}>
                              <X size={13} /> {t('reject')}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                </ul>
              </section>
            );
          })}
        </>
      )}

      <div className="page-head">
        <h2>{t('aiStatementTitle')}</h2>
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(statement).then(() => toast(t('copied')), () => toast(t('copyFailed'), 'error'))}>
          <Copy size={13} /> {t('copy')}
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('ai-statement')}>
          <Download size={13} /> .txt
        </button>
      </div>
      <p className="statement">{statement}</p>

      <div className="page-head">
        <h2>{t('auditLog')}</h2>
        <span className="muted">{p.log.length}</span>
        <span className="spacer" />
        <button type="button" className="btn small ghost" onClick={() => setShowLog(!showLog)}>
          {showLog ? t('hide') : t('show')}
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('audit-csv')}>
          <Download size={13} /> CSV
        </button>
      </div>
      {showLog && (
        <table className="table log">
          <tbody>
            {[...p.log].reverse().map((l, i) => (
              <tr key={i}>
                <td className="nowrap muted">{fmtDate(l.at, true)}</td>
                <td className="nowrap">
                  {users.get(l.user)?.name ?? '—'}
                  {users.get(l.user)?.kind === 'ai' ? ' (AI)' : ''}
                </td>
                <td className="nowrap">{l.action}</td>
                <td>{l.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
