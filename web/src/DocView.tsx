// Reading and coding a document: highlights, coding stripes in the margin, a popover to code the selected
// text, and an inspector for the codings at a place, the selected code, or the document.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, X, Trash2, Quote, Search, ChevronUp, ChevronDown, Wand2, FileUp, MoveHorizontal, Bot, Pencil } from 'lucide-react';
import { codePath, codeTree, caseOfDoc, descendants, type Coding, type Project } from '../../core/model.ts';
import { bySpeaker, speakerCases, speakers, speakersIn, casesIn } from '../../core/speakers.ts';
import { regions, retrieve } from '../../core/analysis.ts';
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
  const { p, doc: docId, me, code: selCode, focusSpan, selection, onlyMine, setOnlyMine, run } = ctx;
  const d = p.documents.find((x) => x.id === docId);
  const textRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ start: number; end: number; x: number; y: number } | null>(null);
  const [at, setAt] = useState<{ pos: number; ids: string[] } | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const [find, setFind] = useState('');
  const [findIdx, setFindIdx] = useState(0);
  const [flash, setFlash] = useState<[number, number] | null>(null);
  /** The passage whose limits the next selection sets */
  const [resizing, setResizing] = useState<string | null>(null);
  useEffect(() => {
    if (!resizing) return;
    const f = (e: KeyboardEvent) => e.key === 'Escape' && setResizing(null);
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [resizing]);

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
    setResizing(null);
    selection.current = null;
    scrollRef.current?.scrollTo({ top: 0 });
  }, [docId, selection]);

  const visible = useMemo(() => {
    if (!d) return [];
    return p.codings.filter((k) => k.doc === d.id && (!onlyMine || k.user === me.id) && (showSuggestions || k.status === 'confirmed'));
  }, [p.codings, d, onlyMine, me.id, showSuggestions]);
  const codes = useMemo(() => new Map(p.codes.map((c) => [c.id, c])), [p.codes]);
  /** The chosen code with its subcodes: these stand out in the text */
  const selCodes = useMemo(() => (selCode ? descendants(p, selCode) : null), [p, selCode]);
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
      if (resizing) return;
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
    if (resizing) {
      if (run(() => ops.resizeCoding(p, resizing, s, en), t('undoResize'))) {
        setAt({ pos: s, ids: [resizing] });
        setResizing(null);
      }
      sel.removeAllRanges();
      return;
    }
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
  const [stripes, setStripes] = useState<{ id: string; top: number; height: number; lane: number; color: string; label: string; who: string; suggested: boolean }[]>([]);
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
          return { id: k.id, top: r0.top - base, height: Math.max(12, r1.bottom - r0.top), color: c?.color ?? '#888', label: c?.name ?? '', who: users.get(k.user)?.name ?? '', suggested: k.status === 'suggested', lane: 0 };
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
  }, [lines, visible, codes, users, d]);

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
  const several = new Set(visible.map((k) => k.user)).size > 1;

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
        {resizing && (
          <p className="notice">
            {t('resizeHint')}{' '}
            <button type="button" className="link" onClick={() => setResizing(null)}>
              {t('cancel')}
            </button>
          </p>
        )}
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
                      <Piece key={sg.a} sg={sg} text={d.text} p={p} selCodes={selCodes} pending={pending} flash={flash} matches={matches} findIdx={findIdx} atIds={at?.ids ?? null} />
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
                    title={several ? `${s.label} · ${s.who}` : s.label}
                    onClick={() => {
                      const k = p.codings.find((x) => x.id === s.id);
                      if (k) setAt({ pos: k.start, ids: [k.id] });
                    }}
                  >
                    {several && <span className="stripe-who">{[...s.who][0]?.toUpperCase()}</span>}
                    {/* A name that would be cut to a few letters helps nobody: it is in the tooltip */}
                    {s.height >= (several ? 13 : 0) + Math.min(90, [...s.label].reduce((n, ch) => n + (ch > '\u2fff' ? 10.5 : 5.6), 4)) && <span className={`stripe-label${several ? ' below' : ''}`}>{s.label}</span>}
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>
      <Inspector atCodings={atCodings} onCloseAt={() => setAt(null)} onResize={setResizing} users={users} />
      {pending && (
        <CodePopover
          x={pending.x}
          y={pending.y}
          text={d.text.slice(pending.start, pending.end)}
          doc={d.id}
          start={pending.start}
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
  selCodes,
  pending,
  flash,
  matches,
  findIdx,
  atIds,
}: {
  sg: Seg;
  text: string;
  p: Project;
  selCodes: Set<string> | null;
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
    const strong = selCodes ? conf.some((x) => selCodes.has(x.code)) : true;
    style.background = hexA(color, strong ? Math.min(0.42, 0.18 + 0.08 * (conf.length - 1)) : 0.07);
    cls += ' coded';
  }
  if (sug.length) cls += ' suggested';
  if (atIds && sg.codings.some((k) => atIds.includes(k.id))) cls += ' at';
  if (pending && sg.a >= pending.start && sg.b <= pending.end) cls += ' pending';
  if (flash && sg.a >= flash[0] && sg.b <= flash[1]) cls += ' flash';
  if (matches.length) {
    const i = matches.findIndex(([a, b]) => sg.a >= a && sg.b <= b);
    if (i >= 0) {
      cls += i === findIdx % matches.length ? ' match cur' : ' match';
      // The colour of a code must not hide what was looked for
      delete style.background;
    }
  }
  return (
    <span className={cls} style={style} data-s={sg.a}>
      {text.slice(sg.a, sg.b)}
    </span>
  );
}

// ---------- Popover for coding the selected text ----------

function CodePopover({ x, y, text, doc, start, onClose, onDone }: { x: number; y: number; text: string; doc: string; start: number; onClose: () => void; onDone: () => void }) {
  const { p, s, me, run, codeSelection, setCode } = useCtx();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  /** The passage while it is being corrected */
  const [fixed, setFixed] = useState<string | null>(null);
  const [everywhere, setEverywhere] = useState(false);
  const others = useMemo(() => (fixed === null || text.length > 200 ? 0 : ops.placesOf(p.documents.find((x) => x.id === doc)?.text ?? '', text).filter((i) => i !== start).length), [fixed === null, p.documents, doc, text, start]);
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
  // Measured, so that the last line is never cut off
  const [h, setH] = useState(360);
  useLayoutEffect(() => {
    if (ref.current) setH(ref.current.offsetHeight);
  }, [options.length, fixed === null, others > 0]);
  const saveText = () => {
    if (fixed === null) return;
    if (fixed === text) return onClose();
    let places = 0;
    const ok = run(() => {
      const r = ops.correctText(p, { doc, start, end: start + text.length, text: fixed, user: me.id, everywhere: everywhere && others > 0 });
      places = r.places;
      return r.change;
    }, t('undoCorrect'));
    if (!ok) return;
    if (places > 1) toast(t('correctedPlaces', { n: places }));
    onDone();
  };
  const top = Math.max(8, Math.min(y, window.innerHeight - h - 12));
  if (fixed !== null)
    return (
      <div className="popover code-pop fix-pop" ref={ref} style={{ left: Math.max(8, x - 300), top }} role="dialog" aria-label={t('correctText')} onKeyDown={(e) => (e.key === 'Escape' ? onClose() : e.key === 'Enter' && (e.metaKey || e.ctrlKey) && saveText())}>
        <textarea className="input" autoFocus rows={Math.min(10, Math.max(2, Math.ceil(text.length / 36)))} value={fixed} onChange={(e) => setFixed(e.target.value)} aria-label={t('correctText')} />
        {others > 0 && (
          <label className="check">
            <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
            {t('correctEverywhere', { n: others })}
          </label>
        )}
        <p className="muted small">{t('correctHint')}</p>
        <div className="fix-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={fixed === text} onClick={saveText}>
            {t('save')}
          </button>
        </div>
      </div>
    );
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
        <button type="button" className="icon-btn" title={t('correctText')} aria-label={t('correctText')} onClick={() => setFixed(text)}>
          <Pencil size={14} />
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

function Inspector({ atCodings, onCloseAt, onResize, users }: { atCodings: Coding[]; onCloseAt: () => void; onResize: (id: string) => void; users: Map<string, { name: string; kind: string }> }) {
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
          <CodingCard key={k.id} k={k} users={users} onResize={onResize} />
        ))}
      </aside>
    );
  }
  if (selCode) {
    const c = p.codes.find((x) => x.id === selCode);
    if (c) {
      const here = retrieve(p, c.id, { docs: [d.id], suggestions: true }, true, 0);
      const codeMemo = p.memos.find((m) => m.target.kind === 'code' && m.target.id === c.id);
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
            <Textarea key={c.id} value={c.description} placeholder={t('definitionHint')} onCommit={(v, key) => run(() => ops.updateCode(p, c.id, { description: v }), t('undoEditCode'), key)} />
          </label>
          <label className="field">
            <span>{t('memoOnCode')}</span>
            <Textarea
              key={c.id}
              value={codeMemo?.text ?? ''}
              placeholder={t('memoCodeHint')}
              onCommit={(v, key) => run(() => (v.trim() || codeMemo ? ops.writeMemo(p, { id: codeMemo?.id, target: { kind: 'code', id: c.id }, text: v, user: me.id }).change : null), t('undoMemo'), key)}
            />
          </label>
          <h4>{t('inThisDoc', { n: here.length })}</h4>
          <ul className="mini-list">
            {here.map((k) => (
              <li key={k.coding}>
                <button type="button" className="mini-quote" title={k.coders.join(', ')} onClick={() => openDoc(d.id, [k.start, k.end])}>
                  {k.status === 'suggested' && <Bot size={11} className="ai-ico" />}
                  {k.code !== c.id && <span className="tag">{p.codes.find((x) => x.id === k.code)?.name}</span>}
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
  const voices = speakers(p, d.id);
  const split = bySpeaker(p, d.id);
  const group = ops.groupDocuments(p).find((g) => g.doc.id === d.id);
  const memo = p.memos.find((m) => m.target.kind === 'document' && m.target.id === d.id);
  const used = new Map<string, number>();
  for (const [c, byDoc] of regions(p, { docs: [d.id] })) used.set(c, byDoc.get(d.id)?.length ?? 0);
  return (
    <aside className="inspector">
      <header className="insp-head">
        <h3>{t('aboutDoc')}</h3>
      </header>
      {(group || split) && (
        <div className="field">
          <span>{t('speakersTitle')}</span>
          <SpeakerCases doc={d.id} />
          {!!group?.free.length && (
            <button type="button" className="btn small" onClick={() => run(() => ops.casesForSpeakers(p, d.id, group.free), t('undoCase'))}>
              {t('caseForEachSpeaker', { n: group.free.length })}
            </button>
          )}
          {kase && <p className="notice">{t('groupWithCase', { name: kase.name })}</p>}
        </div>
      )}
      {(!(group || split) || kase) && <label className="field">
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
      </label>}
      {!(group || split) && voices.length > 1 && <p className="muted small">{t('speakersFound', { names: voices.map((x) => x.name).join(', ') })}</p>}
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
          key={d.id}
          value={memo?.text ?? ''}
          placeholder={t('memoHint')}
          onCommit={(v, key) => run(() => (v.trim() || memo ? ops.writeMemo(p, { id: memo?.id, target: { kind: 'document', id: d.id }, text: v, user: me.id }).change : null), t('undoMemo'), key)}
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

/** Whose words are whose: a case for each speaker of a document. */
export function SpeakerCases({ doc }: { doc: string }) {
  const { p, run } = useCtx();
  const by = speakerCases(p, doc);
  return (
    <ul className="speaker-list">
      {speakers(p, doc).map((s) => (
        <li key={s.name}>
          <span className="side-name" title={t('turns', { n: s.turns })}>
            {s.name}
          </span>
          <select
            className="select tiny"
            aria-label={`${s.name}: ${t('case')}`}
            value={by.get(s.name)?.id ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              run(() => ops.assignSpeaker(p, doc, s.name, v === '__new' ? { name: s.name } : v ? { id: v } : null), t('undoCase'));
            }}
          >
            <option value="">{t('noCase')}</option>
            {!p.cases.some((c) => c.name.toLowerCase() === s.name.toLowerCase()) && <option value="__new">{t('newCaseNamed', { name: s.name })}</option>}
            {p.cases.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </li>
      ))}
    </ul>
  );
}

function CodingCard({ k, users, onResize }: { k: Coding; users: Map<string, { name: string; kind: string }>; onResize: (id: string) => void }) {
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
      {bySpeaker(p, d.id) && <p className="muted small">{t('spokenBy', { name: casesIn(p, d.id, k.start, k.end).map((x) => x.name).join(', ') || speakersIn(p, d.id, k.start, k.end).join(', ') || '—' })}</p>}
      <p className="muted small">
        {k.status === 'suggested' ? (
          <>
            <Bot size={11} className="ai-ico" /> {t('suggestedBy', { name: u?.name ?? '?' })}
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
              onCommit={(v, key) => run(() => (v.trim() || memo ? ops.writeMemo(p, { id: memo?.id, target: { kind: 'coding', id: k.id }, text: v, user: me.id }).change : null), t('undoMemo'), key)}
            />
          </label>
          <div className="cc-actions">
            <button type="button" className="btn small ghost" onClick={() => onResize(k.id)}>
              <MoveHorizontal size={13} /> {t('changeLimits')}
            </button>
            <button type="button" className="btn small ghost danger-text" onClick={() => run(() => ops.removeCodings(p, [k.id]), t('undoUncode'))}>
              <Trash2 size={13} /> {t('removeCoding')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** A text area that saves while you type; a text typed in one go is one step for undo. */
export function Textarea({ value, onCommit, placeholder, rows = 3 }: { value: string; onCommit: (v: string, key: string) => void; placeholder?: string; rows?: number }) {
  const { s } = useCtx();
  const [v, setV] = useState(value);
  const focused = useRef(false);
  const el = useRef<HTMLTextAreaElement>(null);
  const key = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The latest of everything, for the timer and the end of the page
  const now = useRef({ v, value, onCommit });
  now.current = { ...now.current, value, onCommit };
  useEffect(() => {
    if (!focused.current) ((now.current.v = value), setV(value));
  }, [value]);
  const save = () => {
    clearTimeout(timer.current);
    const x = now.current;
    if (x.v !== x.value) {
      try {
        x.onCommit(x.v, key.current);
      } catch (e) {
        toast(errText(e), 'error');
      }
    }
    s.setTyping(false);
  };
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => {
    const f = () => saveNow.current();
    window.addEventListener('pagehide', f);
    return () => {
      window.removeEventListener('pagehide', f);
      f();
    };
  }, []);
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
      onFocus={() => {
        focused.current = true;
        key.current = `${Date.now()}.${Math.random()}`;
      }}
      onChange={(e) => {
        now.current.v = e.target.value;
        setV(e.target.value);
        s.setTyping(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => saveNow.current(), 700);
      }}
      onBlur={() => {
        focused.current = false;
        save();
      }}
    />
  );
}
