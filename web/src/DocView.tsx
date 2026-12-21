// Reading and coding a document: highlights, coding stripes in the margin, a popover to code the selected
// text, and an inspector for the codings at a place, the selected code, or the document.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, X, Trash2, Quote, Search, Sparkles, ChevronUp, ChevronDown, Wand2, FileUp } from 'lucide-react';
import { codePath, codeTree, caseOfDoc, type Coding, type Project } from '../../core/model.ts';
import * as ops from '../../core/ops.ts';
import { paragraphs } from '../../core/paragraphs.ts';
import { useCtx } from './Workspace.tsx';
import { t, errText, fmtDate } from './i18n.ts';
import { toast } from './ui.tsx';
import { recentCodes } from './state.ts';

interface Seg {
  a: number;
  b: number;
  codings: Coding[];
}

/** Cut a line [from, to) at every coding boundary (and the pending selection), listing the codings over each piece. */
function segments(from: number, to: number, codings: Coding[], cuts: number[]): Seg[] {
  const bounds = new Set<number>([from, to]);
  for (const k of codings) {
    if (k.start > from && k.start < to) bounds.add(k.start);
    if (k.end > from && k.end < to) bounds.add(k.end);
  }
  for (const c of cuts) if (c > from && c < to) bounds.add(c);
  const xs = [...bounds].sort((x, y) => x - y);
  const out: Seg[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const a = xs[i];
    const b = xs[i + 1];
    out.push({ a, b, codings: codings.filter((k) => k.start <= a && k.end >= b) });
  }
  return out;
}

const hexA = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

export function DocView({ onImport }: { onImport: () => void }) {
  const ctx = useCtx();
  const { p, doc: docId, me, code: selCode, focusSpan, selection, onlyMine, setOnlyMine } = ctx;
  const d = p.documents.find((x) => x.id === docId);
  const textRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ start: number; end: number; x: number; y: number } | null>(null);
  const [at, setAt] = useState<{ pos: number; ids: string[] } | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [find, setFind] = useState('');
  const [findIdx, setFindIdx] = useState(0);
  const [flash, setFlash] = useState<[number, number] | null>(null);

  // Coded from the tree on the left
  useEffect(() => {
    const f = () => {
      setPending(null);
      window.getSelection()?.removeAllRanges();
    };
    window.addEventListener('qualsmith:coded', f);
    return () => window.removeEventListener('qualsmith:coded', f);
  }, []);

  // Reset when the document changes
  useEffect(() => {
    setPending(null);
    setAt(null);
    selection.current = null;
    scrollRef.current?.scrollTo({ top: 0 });
  }, [docId, selection]);

  const visible = useMemo(() => {
    if (!d) return [];
    return p.codings.filter((k) => k.doc === d.id && (!onlyMine || k.user === me.id) && (showSuggestions || k.status === 'confirmed'));
  }, [p.codings, d, onlyMine, me.id, showSuggestions]);
  const codes = useMemo(() => new Map(p.codes.map((c) => [c.id, c])), [p.codes]);
  const users = useMemo(() => new Map(p.users.map((u) => [u.id, u])), [p.users]);

  const matches = useMemo(() => {
    if (!d || find.trim().length < 2) return [] as [number, number][];
    return ops.findQuote(d.text, find.trim());
  }, [d, find]);
  useEffect(() => setFindIdx(0), [find]);

  // Lines of the document with their pieces
  const lines = useMemo(() => {
    if (!d) return [];
    const cuts: number[] = [];
    if (pending) cuts.push(pending.start, pending.end);
    if (flash) cuts.push(flash[0], flash[1]);
    for (const [a, b] of matches) cuts.push(a, b);
    const paras = paragraphs(d.text);
    const pnum = new Map(paras.map((x) => [x.start, x.n]));
    const out: { start: number; end: number; n: number | null; segs: Seg[] }[] = [];
    let i = 0;
    for (;;) {
      const j = d.text.indexOf('\n', i);
      const end = j < 0 ? d.text.length : j;
      const segsHere = visible.filter((k) => k.start < end && k.end > i);
      out.push({ start: i, end, n: pnum.get(i) ?? null, segs: end > i ? segments(i, end, segsHere, cuts) : [] });
      if (j < 0) break;
      i = j + 1;
    }
    return out;
  }, [d, visible, pending, flash, matches]);

  // Position in the text from a DOM point
  const posOf = (node: Node, offset: number): number | null => {
    const root = textRef.current;
    if (!root || !root.contains(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) {
      const span = (node.parentElement as HTMLElement).closest('[data-s]') as HTMLElement | null;
      return span ? Number(span.dataset.s) + offset : null;
    }
    const el = node as HTMLElement;
    const spans = [...el.querySelectorAll('[data-s]')] as HTMLElement[];
    if (el.dataset?.s !== undefined) spans.unshift(el);
    if (!spans.length) {
      const line = el.closest('[data-line]') as HTMLElement | null;
      return line ? Number(line.dataset.line) : null;
    }
    if (offset < el.childNodes.length) {
      const child = el.childNodes[offset] as HTMLElement;
      const s = child.nodeType === Node.ELEMENT_NODE ? ((child.dataset?.s !== undefined ? child : child.querySelector('[data-s]')) as HTMLElement | null) : null;
      if (s) return Number(s.dataset.s);
    }
    const last = spans[spans.length - 1];
    return Number(last.dataset.s) + (last.textContent?.length ?? 0);
  };

  const onMouseUp = (e: React.MouseEvent) => {
    if (!d) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const r = sel.getRangeAt(0);
    if (r.collapsed) {
      // A click: show the codings at this place
      const pos = posOf(r.startContainer, r.startOffset);
      setPending(null);
      selection.current = null;
      if (pos === null) return;
      const ids = visible.filter((k) => k.start <= pos && k.end > pos).map((k) => k.id);
      setAt(ids.length ? { pos, ids } : null);
      return;
    }
    let a = posOf(r.startContainer, r.startOffset);
    let b = posOf(r.endContainer, r.endOffset);
    const root = textRef.current!;
    if (a === null && root && r.intersectsNode(root)) a = 0;
    if (b === null && root && r.intersectsNode(root)) b = d.text.length;
    if (a === null || b === null) return;
    const [s0, e0] = ops.trimSpan(d.text, Math.min(a, b), Math.max(a, b));
    if (e0 <= s0) return;
    const [s, en] = e.altKey ? [s0, e0] : ops.wholeWords(d.text, s0, e0);
    const rect = r.getBoundingClientRect();
    selection.current = { doc: d.id, start: s, end: en };
    setAt(null);
    setPending({ start: s, end: en, x: Math.min(rect.right, window.innerWidth - 330), y: rect.bottom + 6 });
  };

  // Jump to a span (from retrieval or search) and flash it
  useEffect(() => {
    if (!focusSpan || !d) return;
    setFlash(focusSpan);
    const tm = setTimeout(() => setFlash(null), 1800);
    requestAnimationFrame(() => {
      const el = textRef.current?.querySelector(`[data-s="${focusSpan[0]}"]`) as HTMLElement | null;
      el?.scrollIntoView({ block: 'center' });
    });
    return () => clearTimeout(tm);
  }, [focusSpan, d]);
  useEffect(() => {
    if (!matches.length) return;
    const m = matches[findIdx % matches.length];
    requestAnimationFrame(() => (textRef.current?.querySelector(`[data-s="${m[0]}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'center' }));
  }, [findIdx, matches]);

  // Coding stripes: measured after layout
  const [stripes, setStripes] = useState<{ id: string; top: number; height: number; lane: number; color: string; label: string; suggested: boolean }[]>([]);
  const [lanes, setLanes] = useState(0);
  useLayoutEffect(() => {
    const root = textRef.current;
    if (!root || !d) {
      setStripes([]);
      return;
    }
    const measure = () => {
      const base = root.getBoundingClientRect().top;
      const spans = [...root.querySelectorAll('[data-s]')] as HTMLElement[];
      const starts = spans.map((s) => Number(s.dataset.s));
      const spanAt = (pos: number) => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
          const m = (lo + hi + 1) >> 1;
          if (starts[m] <= pos) lo = m;
          else hi = m - 1;
        }
        return spans[lo];
      };
      const items = visible
        .map((k) => {
          const s0 = spanAt(k.start);
          const s1 = spanAt(k.end - 1);
          if (!s0 || !s1) return null;
          const r0 = s0.getClientRects()[0] ?? s0.getBoundingClientRect();
          const rs = s1.getClientRects();
          const r1 = rs[rs.length - 1] ?? s1.getBoundingClientRect();
          const c = codes.get(k.code);
          return { id: k.id, top: r0.top - base, height: Math.max(12, r1.bottom - r0.top), color: c?.color ?? '#888', label: c?.name ?? '', suggested: k.status === 'suggested', lane: 0 };
        })
        .filter((x): x is NonNullable<typeof x> => !!x)
        .sort((x, y) => x.top - y.top || y.height - x.height);
      const ends: number[] = [];
      for (const it of items) {
        let lane = ends.findIndex((e) => e < it.top - 2);
        if (lane < 0) lane = ends.length;
        ends[lane] = it.top + it.height;
        it.lane = lane;
      }
      setStripes(items);
      setLanes(ends.length);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [lines, visible, codes, d]);

  if (!d) {
    return (
      <div className="empty-view">
        <FileUp size={28} className="muted" />
        <h2>{t('noDocsTitle')}</h2>
        <p className="muted">{t('noDocsBody')}</p>
        <button type="button" className="btn primary" onClick={onImport}>
          {t('importDocs')}
        </button>
      </div>
    );
  }

  const atCodings = at ? p.codings.filter((k) => at.ids.includes(k.id)) : [];
  const laneW = 16;
  // Room for a few stripes from the start, so that lines do not re-wrap with every new code
  const shownLanes = Math.max(5, Math.min(lanes, 10));

  return (
    <div className="docview">
      <div className="doc-col">
        <header className="doc-head">
          <h2 title={d.name}>{d.name}</h2>
          <span className="spacer" />
          <div className="find">
            <Search size={13} className="muted" />
            <input
              className="input bare"
              placeholder={t('findInDoc')}
              value={find}
              onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches.length) setFindIdx((i) => (e.shiftKey ? i - 1 + matches.length : i + 1) % matches.length);
                if (e.key === 'Escape') setFind('');
              }}
            />
            {find.trim().length >= 2 && (
              <>
                <span className="muted small">{matches.length ? `${(findIdx % matches.length) + 1}/${matches.length}` : '0'}</span>
                <button type="button" className="icon-btn" aria-label={t('previous')} disabled={!matches.length} onClick={() => setFindIdx((i) => (i - 1 + matches.length) % matches.length)}>
                  <ChevronUp size={13} />
                </button>
                <button type="button" className="icon-btn" aria-label={t('next')} disabled={!matches.length} onClick={() => setFindIdx((i) => (i + 1) % matches.length)}>
                  <ChevronDown size={13} />
                </button>
              </>
            )}
          </div>
          <label className="check small" title={t('blindNote')}>
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
            {t('onlyMine')}
          </label>
          {p.codings.some((k) => k.status === 'suggested') && (
            <label className="check small">
              <input type="checkbox" checked={showSuggestions} onChange={(e) => setShowSuggestions(e.target.checked)} />
              {t('showSuggestions')}
            </label>
          )}
        </header>
        <div className="doc-scroll" ref={scrollRef}>
          <div className="doc-page" style={{ paddingRight: 24 + shownLanes * laneW }}>
            <div className="doc-text" ref={textRef} onMouseUp={onMouseUp} lang="und">
              {lines.map((ln) =>
                ln.end === ln.start ? (
                  <div key={ln.start} className="line blank" data-line={ln.start} />
                ) : (
                  <div key={ln.start} className="line" data-line={ln.start}>
                    {ln.n !== null && <span className="pnum" aria-hidden>{ln.n}</span>}
                    {ln.segs.map((sg) => (
                      <Piece key={sg.a} sg={sg} text={d.text} p={p} selCode={selCode} pending={pending} flash={flash} matches={matches} findIdx={findIdx} atIds={at?.ids ?? null} />
                    ))}
                  </div>
                ),
              )}
            </div>
            <div className="stripes" style={{ width: shownLanes * laneW }} aria-hidden>
              {stripes
                .filter((s) => s.lane < 10)
                .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    tabIndex={-1}
                    className={`stripe${s.suggested ? ' sug' : ''}${at?.ids.includes(s.id) ? ' on' : ''}`}
                    style={{ top: s.top, height: s.height, left: s.lane * laneW, ['--c' as any]: s.color }}
                    title={s.label}
                    onClick={() => {
                      const k = p.codings.find((x) => x.id === s.id);
                      if (k) setAt({ pos: k.start, ids: [k.id] });
                    }}
                  >
                    <span className="stripe-label">{s.label}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>
      <Inspector atCodings={atCodings} onCloseAt={() => setAt(null)} users={users} />
      {pending && (
        <CodePopover
          x={pending.x}
          y={pending.y}
          text={d.text.slice(pending.start, pending.end)}
          onClose={() => {
            setPending(null);
            selection.current = null;
            window.getSelection()?.removeAllRanges();
          }}
          onDone={() => {
            setPending(null);
            selection.current = null;
            window.getSelection()?.removeAllRanges();
          }}
        />
      )}
    </div>
  );
}

function Piece({
  sg,
  text,
  p,
  selCode,
  pending,
  flash,
  matches,
  findIdx,
  atIds,
}: {
  sg: Seg;
  text: string;
  p: Project;
  selCode: string | null;
  pending: { start: number; end: number } | null;
  flash: [number, number] | null;
  matches: [number, number][];
  findIdx: number;
  atIds: string[] | null;
}) {
  const conf = sg.codings.filter((k) => k.status === 'confirmed');
  const sug = sg.codings.filter((k) => k.status === 'suggested');
  const style: React.CSSProperties = {};
  let cls = 'seg';
  if (conf.length) {
    // The innermost coding (shortest) gives the colour; more codings → stronger
    const k = conf.reduce((x, y) => (y.end - y.start < x.end - x.start ? y : x));
    const color = p.codes.find((c) => c.id === k.code)?.color ?? '#888';
    const strong = selCode ? conf.some((x) => x.code === selCode) : true;
    style.background = hexA(color, strong ? Math.min(0.42, 0.18 + 0.08 * (conf.length - 1)) : 0.07);
    cls += ' coded';
  }
  if (sug.length) cls += ' suggested';
  if (atIds && sg.codings.some((k) => atIds.includes(k.id))) cls += ' at';
  if (pending && sg.a >= pending.start && sg.b <= pending.end) cls += ' pending';
  if (flash && sg.a >= flash[0] && sg.b <= flash[1]) cls += ' flash';
  if (matches.length) {
    const i = matches.findIndex(([a, b]) => sg.a >= a && sg.b <= b);
    if (i >= 0) cls += i === findIdx % matches.length ? ' match cur' : ' match';
  }
  return (
    <span className={cls} style={style} data-s={sg.a}>
      {text.slice(sg.a, sg.b)}
    </span>
  );
}

// ---------- Popover for coding the selected text ----------

function CodePopover({ x, y, text, onClose, onDone }: { x: number; y: number; text: string; onClose: () => void; onDone: () => void }) {
  const { p, s, me, run, codeSelection, setCode } = useCtx();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const recent = recentCodes(s.id).filter((id) => p.codes.some((c) => c.id === id));
  const all = codeTree(p).map((x) => x.code);
  const f = q.trim().toLowerCase();
  const list = f ? all.filter((c) => codePath(p, c.id).toLowerCase().includes(f)) : [...recent.map((id) => p.codes.find((c) => c.id === id)!), ...all.filter((c) => !recent.includes(c.id))];
  const exact = all.some((c) => c.name.toLowerCase() === f);
  const options: { kind: 'code' | 'new'; id?: string; label: string }[] = [
    ...list.slice(0, 50).map((c) => ({ kind: 'code' as const, id: c.id, label: codePath(p, c.id) })),
    ...(f && !exact ? [{ kind: 'new' as const, label: q.trim() }] : []),
  ];
  useEffect(() => {
    const away = (e: MouseEvent) => {
      // A click on a code in the tree codes the selected text
      if ((e.target as HTMLElement).closest?.('.code-row .side-open')) return;
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const tm = setTimeout(() => window.addEventListener('mousedown', away), 0);
    return () => {
      clearTimeout(tm);
      window.removeEventListener('mousedown', away);
    };
  }, [onClose]);
  useEffect(() => setHi(0), [q]);

  const pick = (o: (typeof options)[number]) => {
    if (o.kind === 'code') {
      if (codeSelection(o.id!)) onDone();
      return;
    }
    let id: string | null = null;
    const ok = run(() => {
      const r = ops.addCode(p, { name: o.label, user: me.id });
      id = r.code.id;
      return r.change;
    }, t('undoNewCode'));
    if (ok && id && codeSelection(id)) {
      setCode(id);
      onDone();
    }
  };
  const inVivo = () => {
    const name = text.replace(/\s+/g, ' ').trim().slice(0, 60);
    pick({ kind: 'new', label: name });
  };
  const top = Math.min(y, window.innerHeight - 330);
  return (
    <div
      className="popover code-pop"
      ref={ref}
      style={{ left: Math.max(8, x - 300), top }}
      role="dialog"
      aria-label={t('codeSelection')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
        else if (e.key === 'ArrowDown') (e.preventDefault(), setHi((h) => Math.min(options.length - 1, h + 1)));
        else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((h) => Math.max(0, h - 1)));
        else if (e.key === 'Enter' && options[hi]) (e.preventDefault(), pick(options[hi]));
        else if (!q && /^[1-9]$/.test(e.key) && recent[Number(e.key) - 1]) {
          e.preventDefault();
          pick({ kind: 'code', id: recent[Number(e.key) - 1], label: '' });
        }
      }}
    >
      <div className="pop-head">
        <input className="input" autoFocus placeholder={t('codeAsPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('codeAsPlaceholder')} />
        <button type="button" className="icon-btn" title={t('inVivo')} aria-label={t('inVivo')} onClick={inVivo}>
          <Quote size={14} />
        </button>
      </div>
      <ul className="pop-list" role="listbox">
        {options.map((o, i) => {
          const c = o.id ? p.codes.find((x) => x.id === o.id) : null;
          const ri = o.id ? recent.indexOf(o.id) : -1;
          return (
            <li key={o.id ?? 'new'}>
              <button type="button" role="option" aria-selected={i === hi} className={`pop-item${i === hi ? ' hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => pick(o)}>
                {c ? <span className="dot" style={{ background: c.color }} /> : <Wand2 size={13} />}
                <span className="pop-label">{o.kind === 'new' ? t('createCode', { name: o.label }) : o.label}</span>
                {!q && ri >= 0 && <kbd>{ri + 1}</kbd>}
              </button>
            </li>
          );
        })}
        {!options.length && <li className="muted small pop-empty">{t('typeToCreate')}</li>}
      </ul>
      <p className="pop-foot muted small">{t('codeAsFoot')}</p>
    </div>
  );
}

// ---------- Inspector ----------

function Inspector({ atCodings, onCloseAt, users }: { atCodings: Coding[]; onCloseAt: () => void; users: Map<string, { name: string; kind: string }> }) {
  const ctx = useCtx();
  const { p: full, doc: docId, code: selCode, setCode, run, me, openDoc, onlyMine } = ctx;
  // Blind coding: the other coder's work is neither listed nor counted
  const p = useMemo(() => (onlyMine ? { ...full, codings: full.codings.filter((k) => k.user === me.id) } : full), [full, onlyMine, me.id]);
  const d = p.documents.find((x) => x.id === docId)!;
  if (atCodings.length) {
    return (
      <aside className="inspector">
        <header className="insp-head">
          <h3>{t('codingsHere')}</h3>
          <button type="button" className="icon-btn" aria-label={t('close')} onClick={onCloseAt}>
            <X size={14} />
          </button>
        </header>
        {atCodings.map((k) => (
          <CodingCard key={k.id} k={k} users={users} />
        ))}
      </aside>
    );
  }
  if (selCode) {
    const c = p.codes.find((x) => x.id === selCode);
    if (c) {
      const here = p.codings.filter((k) => k.doc === d.id && k.code === c.id).sort((a, b) => a.start - b.start);
      return (
        <aside className="inspector">
          <header className="insp-head">
            <span className="dot" style={{ background: c.color }} />
            <h3 title={codePath(p, c.id)}>{codePath(p, c.id)}</h3>
            <button type="button" className="icon-btn" aria-label={t('close')} onClick={() => setCode(null)}>
              <X size={14} />
            </button>
          </header>
          <label className="field">
            <span>{t('definition')}</span>
            <Textarea value={c.description} placeholder={t('definitionHint')} onCommit={(v) => run(() => ops.updateCode(p, c.id, { description: v }), t('undoEditCode'))} />
          </label>
          <h4>{t('inThisDoc', { n: here.length })}</h4>
          <ul className="mini-list">
            {here.map((k) => (
              <li key={k.id}>
                <button type="button" className="mini-quote" onClick={() => openDoc(d.id, [k.start, k.end])}>
                  {k.status === 'suggested' && <Sparkles size={11} className="ai-ico" />}
                  {k.end - k.start > 160 ? d.text.slice(k.start, k.start + 160).trimEnd() + '…' : d.text.slice(k.start, k.end)}
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">{t('codeSelectedHint')}</p>
        </aside>
      );
    }
  }
  // The document: case, attributes, memo, codes used
  const kase = caseOfDoc(p, d.id);
  const memo = p.memos.find((m) => m.target.kind === 'document' && m.target.id === d.id);
  const used = new Map<string, number>();
  for (const k of p.codings) if (k.doc === d.id && k.status === 'confirmed') used.set(k.code, (used.get(k.code) ?? 0) + 1);
  return (
    <aside className="inspector">
      <header className="insp-head">
        <h3>{t('aboutDoc')}</h3>
      </header>
      <label className="field">
        <span>{t('case')}</span>
        <select
          className="select"
          value={kase?.id ?? ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__new') run(() => ops.upsertCase(p, { name: d.name.replace(/\.[a-z0-9]+$/i, ''), docs: [d.id] }).change, t('undoCase'));
            else if (v === '') kase && run(() => ({ upsert: { cases: [{ ...kase, docs: kase.docs.filter((x) => x !== d.id) }] } }), t('undoCase'));
            else {
              const c = p.cases.find((x) => x.id === v)!;
              run(() => ops.upsertCase(p, { id: c.id, name: c.name, docs: [...c.docs, d.id] }).change, t('undoCase'));
            }
          }}
        >
          <option value="">{t('noCase')}</option>
          {p.cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="__new">{t('newCaseFromDoc')}</option>
        </select>
      </label>
      {kase && p.variables.length > 0 && (
        <dl className="attrs">
          {p.variables.map((v) => (
            <Fragment key={v.id}>
              <dt>{v.name}</dt>
              <dd>{kase.values[v.id] || '—'}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      <label className="field">
        <span>{t('docMemo')}</span>
        <Textarea
          value={memo?.text ?? ''}
          placeholder={t('memoHint')}
          onCommit={(v) => run(() => (v.trim() || memo ? ops.writeMemo(p, { id: memo?.id, target: { kind: 'document', id: d.id }, text: v, user: me.id }).change : null), t('undoMemo'))}
        />
      </label>
      <h4>{t('codesInDoc')}</h4>
      {used.size === 0 ? (
        <p className="muted small">{t('noCodingYet')}</p>
      ) : (
        <ul className="mini-list">
          {[...used.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([cid, n]) => {
              const c = p.codes.find((x) => x.id === cid)!;
              return (
                <li key={cid}>
                  <button type="button" className="mini-code" onClick={() => setCode(cid)}>
                    <span className="dot" style={{ background: c.color }} />
                    <span className="side-name">{codePath(p, cid)}</span>
                    <span className="count">{n}</span>
                  </button>
                </li>
              );
            })}
        </ul>
      )}
      <p className="muted small tip">{t('codingTip')}</p>
    </aside>
  );
}

function CodingCard({ k, users }: { k: Coding; users: Map<string, { name: string; kind: string }> }) {
  const { p, run, me } = useCtx();
  const c = p.codes.find((x) => x.id === k.code);
  const d = p.documents.find((x) => x.id === k.doc)!;
  const u = users.get(k.user);
  const memo = p.memos.find((m) => m.target.kind === 'coding' && m.target.id === k.id);
  const reviewer = k.reviewedBy ? users.get(k.reviewedBy) : null;
  return (
    <div className={`coding-card${k.status === 'suggested' ? ' sug' : ''}`}>
      <div className="cc-head">
        <span className="dot" style={{ background: c?.color }} />
        <strong title={codePath(p, k.code)}>{codePath(p, k.code)}</strong>
      </div>
      <blockquote className="cc-quote">{d.text.slice(k.start, k.end)}</blockquote>
      <p className="muted small">
        {k.status === 'suggested' ? (
          <>
            <Sparkles size={11} className="ai-ico" /> {t('suggestedBy', { name: u?.name ?? '?' })}
          </>
        ) : (
          <>
            {t('codedBy', { name: u?.name ?? '?' })}
            {u?.kind === 'ai' && reviewer ? ` · ${t('acceptedBy', { name: reviewer.name })}` : ''}
          </>
        )}{' '}
        · {fmtDate(k.created)}
      </p>
      {k.rationale && <p className="cc-why">{k.rationale}</p>}
      {k.status === 'suggested' ? (
        <div className="cc-actions">
          <button type="button" className="btn small primary" onClick={() => run(() => ops.reviewSuggestions(p, [k.id], 'accept', me, 'in Qualsmith'), t('undoAccept'))}>
            <Check size={13} /> {t('accept')}
          </button>
          <button type="button" className="btn small" onClick={() => run(() => ops.reviewSuggestions(p, [k.id], 'reject', me, 'in Qualsmith'), t('undoReject'))}>
            <X size={13} /> {t('reject')}
          </button>
        </div>
      ) : (
        <>
          <label className="field">
            <span>{t('passageMemo')}</span>
            <Textarea
              value={memo?.text ?? ''}
              placeholder={t('memoHint')}
              onCommit={(v) => run(() => (v.trim() || memo ? ops.writeMemo(p, { id: memo?.id, target: { kind: 'coding', id: k.id }, text: v, user: me.id }).change : null), t('undoMemo'))}
            />
          </label>
          <div className="cc-actions">
            <button type="button" className="btn small ghost danger-text" onClick={() => run(() => ops.removeCodings(p, [k.id]), t('undoUncode'))}>
              <Trash2 size={13} /> {t('removeCoding')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** A text area that commits on blur. */
export function Textarea({ value, onCommit, placeholder, rows = 3 }: { value: string; onCommit: (v: string) => void; placeholder?: string; rows?: number }) {
  const [v, setV] = useState(value);
  const focused = useRef(false);
  const el = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focused.current) setV(value);
  }, [value]);
  // Grow with the text
  useLayoutEffect(() => {
    const x = el.current;
    if (!x) return;
    x.style.height = 'auto';
    x.style.height = `${Math.min(420, x.scrollHeight + 2)}px`;
  }, [v]);
  return (
    <textarea
      ref={el}
      className="input textarea"
      rows={rows}
      value={v}
      placeholder={placeholder}
      onFocus={() => (focused.current = true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        focused.current = false;
        if (v !== value) {
          try {
            onCommit(v);
          } catch (e) {
            toast(errText(e), 'error');
          }
        }
      }}
    />
  );
}
