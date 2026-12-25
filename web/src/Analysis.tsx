// Queries: retrieve segments by code, frequencies, code × case/attribute matrix, co-occurrence,
// inter-coder agreement, word frequency.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Download, Search, Sparkles, Info, X } from 'lucide-react';
import { codePath, codeTree } from '../../core/model.ts';
import * as A from '../../core/analysis.ts';
import { bySpeaker } from '../../core/speakers.ts';
import { paragraphs, paragraphAt } from '../../core/paragraphs.ts';
import { useCtx } from './Workspace.tsx';
import { t, loc } from './i18n.ts';
import { Segmented } from './ui.tsx';

type Sub = 'retrieve' | 'search' | 'freq' | 'matrix' | 'cooc' | 'agree' | 'words';

interface Preset {
  attr?: string;
  value?: string;
  /** Only this case */
  kase?: string;
}

/** The query one was looking at, and one that another page asks for */
let last: Sub = 'freq';
let wanted: Sub | null = null;
export const showPassages = () => {
  wanted = 'retrieve';
};

export function Analysis() {
  const { setCode } = useCtx();
  const [sub, setSub] = useState<Sub>(() => wanted ?? last);
  useEffect(() => {
    wanted = null;
    last = sub;
  }, [sub]);
  const [preset, setPreset] = useState<Preset>({});
  const [query, setQuery] = useState('');
  const [whole, setWhole] = useState(false);
  // A cell of a table opens the passages behind its number
  const openCell = (codeId: string, x: Preset) => {
    setCode(codeId);
    setPreset(x);
    setSub('retrieve');
  };
  return (
    <div className="analysis">
      <div className="sub-tabs">
        <Segmented
          value={sub}
          onChange={(v) => (setPreset({}), setSub(v))}
          options={[
            { value: 'retrieve', label: t('subRetrieve') },
            { value: 'search', label: t('subSearch') },
            { value: 'freq', label: t('subFreq') },
            { value: 'matrix', label: t('subMatrix') },
            { value: 'cooc', label: t('subCooc') },
            { value: 'agree', label: t('subAgree') },
            { value: 'words', label: t('subWords') },
          ]}
        />
      </div>
      <div className="analysis-body">
        {sub === 'retrieve' && <Retrieve preset={preset} />}
        {sub === 'search' && <TextSearch query={query} setQuery={setQuery} whole={whole} setWhole={setWhole} />}
        {sub === 'freq' && <Frequencies onOpen={openCell} />}
        {sub === 'matrix' && <MatrixView onOpen={openCell} />}
        {sub === 'cooc' && <Cooc />}
        {sub === 'agree' && <Agreement />}
        {sub === 'words' && <Words onFind={(w) => (setQuery(w), setWhole(true), setSub('search'))} />}
      </div>
    </div>
  );
}

/** Filters by attribute values and coder, shared by several queries. */
function useFilter(preset: Preset = {}) {
  const { p } = useCtx();
  const [attr, setAttr] = useState<string>(preset.attr ?? '');
  const [value, setValue] = useState<string>(preset.value ?? '');
  const [kase, setKase] = useState<string>(preset.kase ?? '');
  const [coder, setCoder] = useState<string>('');
  const only = p.cases.find((c) => c.id === kase);
  const filter: A.Filter = { ...(only ? { cases: [only.id] } : {}), ...(attr && value ? { attributes: { [attr]: [value] } } : {}), ...(coder ? { users: [coder] } : {}) };
  const values = attr ? [...new Set(p.cases.map((c) => c.values[attr] ?? ''))].filter(Boolean).sort() : [];
  const ui = (
    <div className="filters">
      {only && (
        <span className="chip">
          {only.name}
          <button type="button" aria-label={t('remove')} onClick={() => setKase('')}>
            <X size={10} />
          </button>
        </span>
      )}
      {p.variables.length > 0 && (
        <>
          <select className="select" value={attr} onChange={(e) => (setAttr(e.target.value), setValue(''))} aria-label={t('filterAttribute')}>
            <option value="">{t('allCases')}</option>
            {p.variables.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          {attr && (
            <select className="select" value={value} onChange={(e) => setValue(e.target.value)} aria-label={t('filterValue')}>
              <option value="">{t('anyValue')}</option>
              {values.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {p.users.length > 1 && (
        <select className="select" value={coder} onChange={(e) => setCoder(e.target.value)} aria-label={t('coder')}>
          <option value="">{t('allCoders')}</option>
          {p.users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
              {u.kind === 'ai' ? ' (AI)' : ''}
            </option>
          ))}
        </select>
      )}
    </div>
  );
  return { filter, ui };
}

function CodeSelect({ value, onChange, allowEmpty }: { value: string; onChange: (v: string) => void; allowEmpty?: string }) {
  const { p } = useCtx();
  return (
    <select className="select code-select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('code')}>
      {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
      {codeTree(p).map(({ code: c, depth }) => (
        <option key={c.id} value={c.id}>
          {' '.repeat(depth)}
          {c.name}
        </option>
      ))}
    </select>
  );
}

function Retrieve({ preset }: { preset: Preset }) {
  const { p, code, setCode, openDoc, exportFile } = useCtx();
  const [withKids, setWithKids] = useState(true);
  const { filter, ui } = useFilter(preset);
  const cid = code ?? codeTree(p)[0]?.code.id ?? '';
  const segs = useMemo(() => (cid ? A.retrieve(p, cid, filter, withKids, 160) : []), [p, cid, filter, withKids]);
  const c = p.codes.find((x) => x.id === cid);
  if (!p.codes.length) return <p className="muted">{t('noCodesYet')}</p>;
  const cases = new Set(segs.flatMap((s) => (s.cases.length ? s.cases : bySpeaker(p, s.doc) ? [] : [s.doc]))).size;
  return (
    <div>
      <div className="query-bar">
        <CodeSelect value={cid} onChange={(v) => setCode(v || null)} />
        <label className="check small">
          <input type="checkbox" checked={withKids} onChange={(e) => setWithKids(e.target.checked)} />
          {t('includeSubcodes')}
        </label>
        {ui}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('quotes-docx', { codes: [cid], filter, subcodes: withKids })}>
          <Download size={13} /> Word
        </button>
        <button type="button" className="btn small" onClick={() => exportFile('quotes-xlsx', { codes: [cid], filter, subcodes: withKids })}>
          <Download size={13} /> Excel
        </button>
      </div>
      {c?.description && <p className="definition">{c.description}</p>}
      <p className="muted small">{t('segmentsSummary', { n: segs.length, c: cases })}</p>
      <ul className="segments">
        {segs.map((s) => {
          const d = p.documents.find((x) => x.id === s.doc)!;
          const para = paragraphAt(paragraphs(d.text, d), s.start);
          return (
            <li key={s.coding} className={`segment${s.status === 'suggested' ? ' sug' : ''}`}>
              <div className="seg-meta">
                <button type="button" className="link" onClick={() => openDoc(s.doc, [s.start, s.end])}>
                  {s.caseName ? `${s.caseName} · ` : bySpeaker(p, s.doc) && s.speakers.length ? `${s.speakers.join(', ')} · ` : ''}
                  {s.docName}, ¶{para}
                </button>
                {s.codePath !== codePath(p, cid) && <span className="tag">{s.codePath}</span>}
                <span className="spacer" />
                {s.status === 'suggested' && (
                  <span className="tag ai">
                    <Sparkles size={11} /> {t('suggestion')}
                  </span>
                )}
                <span className="muted small" title={s.differ ? t('differentLimits') : undefined}>
                  {s.coders.join(', ')}
                  {s.differ ? ' ≠' : ''}
                </span>
              </div>
              <p className="seg-text">
                <span className="ctx">{s.before.length >= 160 ? '…' : ''}{s.before}</span>
                <mark>{s.text}</mark>
                <span className="ctx">{s.after}{s.after.length >= 160 ? '…' : ''}</span>
              </p>
              {s.memo && <p className="seg-memo">{s.memo}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Find a word or phrase everywhere, with its context. */
function TextSearch({ query, setQuery, whole, setWhole }: { query: string; setQuery: (v: string) => void; whole: boolean; setWhole: (v: boolean) => void }) {
  const { p, openDoc } = useCtx();
  const found = useMemo(() => A.searchText(p, query, { wholeWords: whole, limit: 300 }), [p, query, whole]);
  const codes = new Map(p.codes.map((c) => [c.id, c]));
  return (
    <div>
      <div className="query-bar">
        <div className="find wide">
          <Search size={13} className="muted" />
          <input className="input bare" autoFocus placeholder={t('searchAll')} aria-label={t('searchAll')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="check small">
          <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
          {t('wholeWords')}
        </label>
      </div>
      {query.trim() ? (
        <>
          <p className="muted small">
            {t('foundSummary', { n: found.total, d: found.docs })}
            {found.hits.length < found.total ? ` ${t('foundShown', { n: found.hits.length })}` : ''}
          </p>
          <table className="table kwic">
            <tbody>
              {found.hits.map((h) => {
                const d = p.documents.find((x) => x.id === h.doc)!;
                return (
                  <tr key={`${h.doc}${h.start}`} className="clickable" onClick={() => openDoc(h.doc, [h.start, h.end])}>
                    <td className="kwic-where">
                      <button type="button" className="link-plain" title={h.docName}>
                        {h.caseName ?? (h.speakers.join(', ') || h.docName)}
                      </button>{' '}
                      <span className="muted small">
                        {h.caseName || h.speakers.length ? `${h.docName}, ` : ''}¶{paragraphAt(paragraphs(d.text, d), h.start)}
                      </span>
                    </td>
                    <td className="kwic-text">
                      {h.before}
                      <mark>{h.text}</mark>
                      {h.after}
                    </td>
                    <td className="nowrap">
                      {h.codes.map((c) => (
                        <span key={c} className="dot" style={{ background: codes.get(c)?.color }} title={codePath(p, c)} />
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : (
        <p className="muted small">{t('searchIntro')}</p>
      )}
    </div>
  );
}

function Bar({ v, max }: { v: number; max: number }) {
  return (
    <span className="bar">
      <span style={{ width: `${max ? (100 * v) / max : 0}%` }} />
    </span>
  );
}

function Frequencies({ onOpen }: { onOpen: (code: string, x: Preset) => void }) {
  const { p, exportFile } = useCtx();
  const { filter, ui } = useFilter();
  const [unit, setUnit] = useState<'cases' | 'segments' | 'documents'>('cases');
  const [kids, setKids] = useState(true);
  const fr = useMemo(() => A.frequencies(p, filter), [p, filter]);
  if (!p.codes.length) return <p className="muted">{t('noCodesYet')}</p>;
  const val = (f: A.Frequency) => (unit === 'cases' ? (kids ? f.casesWithChildren : f.cases) : unit === 'segments' ? (kids ? f.segmentsWithChildren : f.segments) : kids ? f.documentsWithChildren : f.documents);
  const totalCases = p.cases.length || p.documents.length;
  // Cases and documents against all of them: half of the people fill half of the bar
  const max = unit === 'cases' ? Math.max(1, totalCases, ...fr.map(val)) : unit === 'documents' ? Math.max(1, p.documents.length) : Math.max(1, ...fr.map(val));
  return (
    <div>
      <div className="query-bar">
        <Segmented
          value={unit}
          onChange={setUnit}
          options={[
            { value: 'cases', label: t('unitCases') },
            { value: 'segments', label: t('unitSegments') },
            { value: 'documents', label: t('unitDocs') },
          ]}
        />
        {(
          <label className="check small">
            <input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} />
            {t('includeSubcodes')}
          </label>
        )}
        {ui}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('analysis-xlsx')}>
          <Download size={13} /> Excel
        </button>
      </div>
      <p className="muted small">{unit === 'cases' ? t('casesNote', { n: totalCases }) : unit === 'segments' ? t('segmentsNote') : ''}</p>
      <table className="table freq">
        <thead>
          <tr>
            <th>{t('code')}</th>
            <th className="num">{t('unitCases')}</th>
            <th className="num">{t('unitSegments')}</th>
            <th className="num">{t('unitDocs')}</th>
            <th className="barcol" />
          </tr>
        </thead>
        <tbody>
          {fr.map((f) => {
            const c = p.codes.find((x) => x.id === f.code)!;
            return (
              <tr key={f.code}>
                <td style={{ paddingLeft: 8 + f.depth * 16 }}>
                  <button type="button" className="link-plain" title={t('showSegments')} onClick={() => onOpen(f.code, {})}>
                    <span className="dot" style={{ background: c.color }} />
                    {c.name}
                  </button>
                </td>
                <td className="num">{kids ? f.casesWithChildren : f.cases}</td>
                <td className="num">{kids ? f.segmentsWithChildren : f.segments}</td>
                <td className="num">{kids ? f.documentsWithChildren : f.documents}</td>
                <td className="barcol">
                  <Bar v={val(f)} max={max} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MatrixView({ onOpen }: { onOpen: (code: string, x: Preset) => void }) {
  const { p, exportFile } = useCtx();
  const [by, setBy] = useState<string>(p.variables[0]?.id ?? 'case');
  const [unit, setUnit] = useState<'cases' | 'segments'>('cases');
  const { filter, ui } = useFilter();
  const m = useMemo(() => {
    try {
      return A.matrix(p, undefined, by, filter, true);
    } catch {
      return null;
    }
  }, [p, by, filter]);
  if (!p.codes.length) return <p className="muted">{t('noCodesYet')}</p>;
  if (!p.cases.length) return <p className="muted">{t('matrixNeedsCases')}</p>;
  if (!m) return null;
  const cells = unit === 'cases' ? m.casesWith : m.cells;
  // Groups differ in size: 1 of 1 is more than 3 of 10
  const share = by !== 'case' && unit === 'cases';
  const max = Math.max(1, ...cells.flat());
  const tree = new Map(codeTree(p).map((x) => [x.code.id, x.depth]));
  return (
    <div>
      <div className="query-bar">
        <label className="inline-field">
          {t('columns')}
          <select className="select" value={by} onChange={(e) => setBy(e.target.value)}>
            <option value="case">{t('eachCase')}</option>
            {p.variables.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        {by !== 'case' && (
          <Segmented
            value={unit}
            onChange={setUnit}
            options={[
              { value: 'cases', label: t('unitCases') },
              { value: 'segments', label: t('unitSegments') },
            ]}
          />
        )}
        {ui}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('analysis-xlsx', by !== 'case' ? { attribute: by } : {})}>
          <Download size={13} /> Excel
        </button>
      </div>
      <p className="muted small">{by === 'case' ? t('matrixCaseNote') : unit === 'cases' ? t('matrixAttrNote') : t('segmentsNote')}</p>
      <div className="table-wrap">
        <table className="table matrix">
          <thead>
            <tr>
              <th>{t('code')}</th>
              {m.cols.map((c, j) => (
                <th key={c.id} className="num" title={c.name}>
                  {c.name}
                  {by !== 'case' && <span className="muted small"> (n={m.colSize[j]})</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {m.rows.map((r, i) => {
              const c = p.codes.find((x) => x.id === r.id)!;
              return (
                <tr key={r.id}>
                  <td style={{ paddingLeft: 8 + (tree.get(r.id) ?? 0) * 16 }}>
                    <button type="button" className="link-plain" title={t('showSegments')} onClick={() => onOpen(r.id, {})}>
                      <span className="dot" style={{ background: c.color }} />
                      {c.name}
                    </button>
                  </td>
                  {(by === 'case' ? m.cells : cells)[i].map((v, j) => (
                    <td key={j} className="num heat" style={{ background: v ? `rgba(43, 107, 90, ${0.08 + 0.5 * (share ? v / Math.max(1, m.colSize[j]) : v / max)})` : undefined }}>
                      {v ? (
                        <button type="button" className="link-plain" title={t('showSegments')} onClick={() => onOpen(r.id, by === 'case' ? { kase: m.cols[j].id } : { attr: by, value: m.cols[j].name })}>
                          {v}
                          {share && <span className="pct"> {Math.round((100 * v) / Math.max(1, m.colSize[j]))}%</span>}
                        </button>
                      ) : (
                        ''
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cooc() {
  const { p, exportFile } = useCtx();
  const { filter, ui } = useFilter();
  const [kids, setKids] = useState(false);
  const used = useMemo(() => new Set(A.regions(p, filter, kids).keys()), [p, filter, kids]);
  const ids = codeTree(p).map((x) => x.code.id).filter((c) => used.has(c)).slice(0, 30);
  const co = useMemo(() => A.cooccurrence(p, ids, filter, kids), [p, ids.join(), filter, kids]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ids.length) return <p className="muted">{t('noCodingYet')}</p>;
  const max = Math.max(1, ...co.cells.flatMap((r, i) => r.filter((_, j) => j !== i)));
  return (
    <div>
      <div className="query-bar">
        <label className="check small">
          <input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} />
          {t('includeSubcodes')}
        </label>
        {ui}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('analysis-xlsx')}>
          <Download size={13} /> Excel
        </button>
      </div>
      <p className="muted small">{t('coocNote')}</p>
      <div className="table-wrap">
        <table className="table matrix cooc">
          <thead>
            <tr>
              <th />
              {co.codes.map((c) => (
                <th key={c} className="rot" title={codePath(p, c)}>
                  <span>{p.codes.find((x) => x.id === c)!.name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {co.codes.map((c, i) => (
              <tr key={c}>
                <td title={codePath(p, c)}>
                  <span className="dot" style={{ background: p.codes.find((x) => x.id === c)!.color }} />
                  {p.codes.find((x) => x.id === c)!.name}
                </td>
                {co.cells[i].map((v, j) => (
                  <td key={j} className={`num heat${i === j ? ' diag' : ''}`} style={{ background: i !== j && v ? `rgba(43, 107, 90, ${0.08 + (0.55 * v) / max})` : undefined }} title={i === j ? t('coocDiag') : t('coocCell', { a: co.names[i], b: co.names[j], n: v, d: co.docs[i][j] })}>
                    {v || ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Agreement() {
  const { p, exportFile, openDoc } = useCtx();
  const coders = p.users;
  const [a, setA] = useState(coders[0]?.id ?? '');
  const [b, setB] = useState(coders[1]?.id ?? '');
  const [docs, setDocs] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const pick = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const f = (e: MouseEvent) => {
      if (pick.current && !pick.current.contains(e.target as Node)) pick.current.open = false;
    };
    window.addEventListener('mousedown', f);
    return () => window.removeEventListener('mousedown', f);
  }, []);
  const r = useMemo(() => {
    if (!a || !b || a === b) return null;
    try {
      return A.agreement(p, a, b, { docs });
    } catch {
      return null;
    }
  }, [p, a, b, docs]);
  if (coders.length < 2)
    return (
      <div className="explain">
        <h3>{t('agreeTitle')}</h3>
        <p>{t('agreeNeedTwo')}</p>
      </div>
    );
  const k = (x: number | null) => (x === null ? '—' : x.toFixed(3));
  const name = (u: string) => {
    const x = p.users.find((y) => y.id === u);
    return x ? `${x.name}${x.kind === 'ai' ? ' (AI)' : ''}` : '?';
  };
  return (
    <div>
      <div className="query-bar">
        <label className="inline-field">
          {t('coderA')}
          <select className="select" value={a} onChange={(e) => setA(e.target.value)}>
            {coders.map((u) => (
              <option key={u.id} value={u.id}>
                {name(u.id)}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-field">
          {t('coderB')}
          <select className="select" value={b} onChange={(e) => setB(e.target.value)}>
            {coders.map((u) => (
              <option key={u.id} value={u.id}>
                {name(u.id)}
              </option>
            ))}
          </select>
        </label>
        <details
          className="doc-pick"
          ref={pick}
        >
          <summary>{docs.length ? t('nDocsChosen', { n: docs.length }) : r && r.docs.length < p.documents.length ? t('bothCoded', { n: r.docs.length }) : t('allDocs')}</summary>
          <div className="doc-pick-list">
            {p.documents.map((d) => (
              <label key={d.id} className="check small">
                <input type="checkbox" checked={docs.includes(d.id)} onChange={(e) => setDocs(e.target.checked ? [...docs, d.id] : docs.filter((x) => x !== d.id))} />
                {d.name}
              </label>
            ))}
          </div>
        </details>
        <span className="spacer" />
        <button type="button" className="btn small" disabled={!r} onClick={() => exportFile('analysis-xlsx', { coderA: a, coderB: b, docs })}>
          <Download size={13} /> Excel
        </button>
      </div>
      {a === b && <p className="error">{t('chooseTwoCoders')}</p>}
      {r && r.leftOut.length > 0 && (
        <p className="muted small">
          <Info size={12} /> {t('leftOutNote', { names: r.leftOut.map((d) => p.documents.find((x) => x.id === d)?.name).join(', ') })}
        </p>
      )}
      {r && (
        <>
          <div className="kappa-overall">
            <div>
              <span className="big">{k(r.overall.kappa)}</span>
              <span className="muted">
                {t('pooledKappa')} · {loc(A.kappaWord(r.overall.kappa))}
              </span>
            </div>
            <div>
              <span className="big">{(r.overall.agreement * 100).toFixed(1)}%</span>
              <span className="muted">{t('percentAgreement')}</span>
            </div>
            <div>
              <span className="big">{r.overall.codes}</span>
              <span className="muted">{t('codesCompared')}</span>
            </div>
          </div>
          {r.perCode.length === 0 ? (
            <p className="muted">{t('agreeNothing')}</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t('code')}</th>
                  <th className="num">kappa</th>
                  <th>{t('interpretation')}</th>
                  <th className="num">{t('percentAgreement')}</th>
                  <th className="num" title={t('bothHint')}>
                    {t('both')}
                  </th>
                  <th className="num">{t('onlyX', { name: name(a) })}</th>
                  <th className="num">{t('onlyX', { name: name(b) })}</th>
                  <th className="num">{t('neither')}</th>
                </tr>
              </thead>
              <tbody>
                {r.perCode.map((c) => (
                  <Fragment key={c.code}>
                    <tr className="clickable" onClick={() => setOpen(open === c.code ? null : c.code)}>
                      <td>
                        <button type="button" className="link-plain" aria-expanded={open === c.code} title={t('showDifferences')}>
                          <ChevronRight size={12} className={`caret${open === c.code ? ' open' : ''}`} /> {c.path}
                        </button>
                      </td>
                      <td className={`num${c.pooled.kappa !== null && c.pooled.kappa < 0.4 ? ' low' : ''}`}>{k(c.pooled.kappa)}</td>
                      <td>{loc(A.kappaWord(c.pooled.kappa))}</td>
                      <td className="num">{(c.pooled.agreement * 100).toFixed(1)}%</td>
                      <td className="num">{c.pooled.both}</td>
                      <td className="num">{c.pooled.onlyA}</td>
                      <td className="num">{c.pooled.onlyB}</td>
                      <td className="num">{c.pooled.neither}</td>
                    </tr>
                    {open === c.code &&
                      c.perDoc
                        .filter((x) => x.cell.both + x.cell.onlyA + x.cell.onlyB > 0)
                        .map((x) => (
                          <tr key={x.doc} className="sub-row">
                            <td>↳ {x.name}</td>
                            <td className="num">{k(x.cell.kappa)}</td>
                            <td />
                            <td className="num">{(x.cell.agreement * 100).toFixed(1)}%</td>
                            <td className="num">{x.cell.both}</td>
                            <td className="num">{x.cell.onlyA}</td>
                            <td className="num">{x.cell.onlyB}</td>
                            <td className="num">{x.cell.neither}</td>
                          </tr>
                        ))}
                    {open === c.code && (
                      <tr className="sub-row">
                        <td colSpan={8}>
                          <Differences code={c.code} a={a} b={b} docs={r.docs} name={name} onOpen={openDoc} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
          <div className="explain">
            <h4>
              <Info size={13} /> {t('howComputed')}
            </h4>
            <p>{t('kappaExplain')}</p>
            <p className="formula">κ = (P₀ − Pₑ) / (1 − Pₑ), Pₑ = (n_A/N)(n_B/N) + (1 − n_A/N)(1 − n_B/N)</p>
            <p className="muted small">{t('kappaScale')}</p>
          </div>
        </>
      )}
    </div>
  );
}

function Differences({ code, a, b, docs, name, onOpen }: { code: string; a: string; b: string; docs: string[]; name: (u: string) => string; onOpen: (doc: string, span: [number, number]) => void }) {
  const { p } = useCtx();
  const l = A.differences(p, code, a, b, docs);
  if (!l.length) return <p className="muted small">{t('noDifferences')}</p>;
  return (
    <ul className="diffs">
      {l.slice(0, 40).map((x) => {
        const d = p.documents.find((y) => y.id === x.doc)!;
        const text = d.text.slice(x.start, x.end).trim();
        return (
          <li key={`${x.doc}${x.start}${x.only}`}>
            <span className="tag">{t('onlyX', { name: name(x.only === 'A' ? a : b) })}</span>
            <button type="button" className="mini-quote" onClick={() => onOpen(x.doc, [x.start, x.end])}>
              {text.length > 170 ? `${text.slice(0, 170)}…` : text}
            </button>
            <span className="muted small nowrap">
              {d.name}, ¶{paragraphAt(paragraphs(d.text, d), x.start)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Words({ onFind }: { onFind: (word: string) => void }) {
  const { p, exportFile } = useCtx();
  const [without, setWithout] = useState('');
  const who = useMemo(() => A.speakers(p).slice(0, 12), [p]);
  const [cid, setCid] = useState('');
  const [min, setMin] = useState(2);
  const [speakers, setSpeakers] = useState(false);
  const words = useMemo(() => A.wordFrequency(p, { code: cid || undefined, minLength: min, top: 80, speakers, withoutSpeaker: without || undefined }), [p, cid, min, speakers, without]);
  const max = Math.max(1, ...words.map((w) => w.count));
  return (
    <div>
      <div className="query-bar">
        <CodeSelect value={cid} onChange={setCid} allowEmpty={t('allText')} />
        <label className="inline-field">
          {t('minLength')}
          <select className="select" value={min} onChange={(e) => setMin(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="check small">
          <input type="checkbox" checked={speakers} onChange={(e) => setSpeakers(e.target.checked)} />
          {t('countSpeakers')}
        </label>
        {who.length > 0 && (
          <select className="select" value={without} onChange={(e) => setWithout(e.target.value)} aria-label={t('everyone')}>
            <option value="">{t('everyone')}</option>
            {who.map((x) => (
              <option key={x.name} value={x.name}>
                {t('leaveOutSpeaker', { name: x.name })}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button type="button" className="btn small" onClick={() => exportFile('words-xlsx', { ...(cid ? { codes: [cid] } : {}), ...(without ? { withoutSpeaker: without } : {}) })}>
          <Download size={13} /> Excel
        </button>
      </div>
      <p className="muted small">{t('wordsNote')}</p>
      {words.length === 0 ? (
        <p className="muted">{t('noWords')}</p>
      ) : (
        <div className="words">
          <div className="cloud">
            {words.slice(0, 50).map((w) => (
              <button key={w.word} type="button" title={t('findWord', { word: w.word })} onClick={() => onFind(w.word)} style={{ fontSize: 11 + 22 * Math.sqrt(w.count / max), opacity: 0.55 + 0.45 * (w.count / max) }}>
                {w.word}
              </button>
            ))}
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>{t('word')}</th>
                <th className="num">{t('count')}</th>
                <th className="num">{t('unitDocs')}</th>
                <th className="barcol" />
              </tr>
            </thead>
            <tbody>
              {words.map((w) => (
                <tr key={w.word}>
                  <td>
                    <button type="button" className="link-plain" title={t('findWord', { word: w.word })} onClick={() => onFind(w.word)}>
                      {w.word}
                    </button>
                  </td>
                  <td className="num">{w.count}</td>
                  <td className="num">{w.docs}</td>
                  <td className="barcol">
                    <Bar v={w.count} max={max} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
