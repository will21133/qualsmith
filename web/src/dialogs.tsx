// Dialogs: connect an AI assistant (MCP), edit a code, merge codes, add a coder. Logo and saved-file toast.
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { codePath, codeTree, descendants, nextColor, PALETTE, newId, type Code } from '../../core/model.ts';
import * as ops from '../../core/ops.ts';
import { api, type Info, type Saved } from './api.ts';
import { t, errText } from './i18n.ts';
import { Modal, toast } from './ui.tsx';
import { amount, useCtx } from './Workspace.tsx';
import { retrieve } from '../../core/analysis.ts';
import { Textarea } from './DocView.tsx';

export function Logo({ small }: { small?: boolean }) {
  return (
    <span className={`logo${small ? ' small' : ''}`}>
      <svg width={small ? 18 : 22} height={small ? 18 : 22} viewBox="0 0 32 32" aria-hidden>
        <rect x="1" y="1" width="30" height="30" rx="7" fill="#2b5d4f" />
        <rect x="7" y="8" width="13" height="3" rx="1.5" fill="#f4efe3" />
        <rect x="7" y="14.5" width="18" height="3" rx="1.5" fill="#f2c14e" />
        <rect x="7" y="21" width="10" height="3" rx="1.5" fill="#f4efe3" />
        <rect x="24" y="7" width="2" height="18" rx="1" fill="#f2c14e" />
      </svg>
      {!small && <span className="logo-text">Qualsmith</span>}
    </span>
  );
}

export function savedToast(r: Saved) {
  toast(t('savedTo', { name: r.name }), 'info', { label: t('showInFolder'), run: () => void api.reveal(r.path) });
}

function CopyBlock({ text }: { text: string }) {
  const copy = () => {
    const done = () => toast(t('copied'));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => toast(t('copyFailed'), 'error'));
    else toast(t('copyFailed'), 'error');
  };
  return (
    <div className="code">
      <pre>{text}</pre>
      <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={copy}>
        <Copy size={13} />
      </button>
    </div>
  );
}

export function AIDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    api.info().then(setInfo, (e) => toast(errText(e), 'error'));
  }, []);
  const json = info ? JSON.stringify({ mcpServers: { qualsmith: { command: info.mcp.command, args: info.mcp.args, env: info.mcp.env } } }, null, 2) : '';
  const q = (s: string) => (/[\s"'\\]/.test(s) ? `"${s.replace(/(["\\])/g, '\\$1')}"` : s);
  const cli = info ? `claude mcp add qualsmith ${Object.entries(info.mcp.env).map(([k, v]) => `-e ${k}=${q(v)}`).join(' ')} -- ${[info.mcp.command, ...info.mcp.args].map(q).join(' ')}` : '';
  return (
    <Modal title={t('aiTitle')} onClose={onClose} width={660}>
      <p>{t('aiIntro')}</p>
      <p className="muted small">{t('aiPrivacy')}</p>
      {info && (
        <>
          <h3>{t('claudeDesktop')}</h3>
          <p className="muted small">{t('claudeDesktopHint')}</p>
          <CopyBlock text={json} />
          <h3>{t('claudeCode')}</h3>
          <CopyBlock text={cli} />
          <h3>{t('tryAsking')}</h3>
          <p className="quote">{t('aiExample1')}</p>
          <p className="quote">{t('aiExample2')}</p>
        </>
      )}
    </Modal>
  );
}

/** New code or edit a code: name, definition, colour, parent. */
export function CodeDialog({
  code,
  parent,
  onClose,
  onSave,
}: {
  code?: Code;
  parent?: string | null;
  onClose: () => void;
  onSave: (v: { name: string; description: string; color: string; parent: string | null }) => boolean;
}) {
  const { p } = useCtx();
  const [name, setName] = useState(code?.name ?? '');
  const [desc, setDesc] = useState(code?.description ?? '');
  const [color, setColor] = useState(code?.color ?? (parent ? (p.codes.find((c) => c.id === parent)?.color ?? PALETTE[0]) : nextColor(p)));
  const [par, setPar] = useState<string | null>(code ? code.parent : (parent ?? null));
  const blocked = code ? descendants(p, code.id) : new Set<string>();
  const twin = p.codes.find((c) => c.id !== code?.id && c.parent !== par && c.name.toLowerCase() === name.trim().toLowerCase());
  const save = () => {
    if (!name.trim()) return;
    if (onSave({ name: name.trim(), description: desc, color, parent: par })) onClose();
  };
  return (
    <Modal
      title={(code ? t('editCode') : t('newCode')).replace('…', '')}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!name.trim()} onClick={save}>
            {code ? t('save') : t('create')}
          </button>
        </>
      }
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field">
          <span>{t('codeName')}</span>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {twin && <p className="muted small">{t('sameNameElsewhere', { path: codePath(p, twin.id) })}</p>}
        <label className="field">
          <span>{t('definition')}</span>
          <textarea className="input textarea" rows={4} value={desc} placeholder={t('definitionHint')} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>{t('parentCode')}</span>
            <select className="select" value={par ?? ''} onChange={(e) => setPar(e.target.value || null)}>
              <option value="">{t('topLevel')}</option>
              {codeTree(p)
                .filter(({ code: c }) => !blocked.has(c.id))
                .map(({ code: c, depth }) => (
                  <option key={c.id} value={c.id}>
                    {'\u2003'.repeat(depth)}
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="field">
            <span>{t('color')}</span>
            <div className="swatches">
              {PALETTE.map((c) => (
                <button key={c} type="button" className={`swatch${color === c ? ' on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => setColor(c)} />
              ))}
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label={t('color')} />
            </div>
          </div>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Put a code (with its subcodes) under another one. */
export function MoveDialog({ code, onClose }: { code: Code; onClose: () => void }) {
  const { p, run } = useCtx();
  const blocked = descendants(p, code.id);
  const [to, setTo] = useState(code.parent ?? '');
  return (
    <Modal
      title={t('moveTitle', { name: code.name })}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" onClick={() => (run(() => ops.updateCode(p, code.id, { parent: to || null }), t('undoMoveCode')), onClose())}>
            {t('ok')}
          </button>
        </>
      }
    >
      <select className="select" autoFocus value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">{t('atTop')}</option>
        {codeTree(p)
          .filter(({ code: c }) => !blocked.has(c.id))
          .map(({ code: c, depth }) => (
            <option key={c.id} value={c.id}>
              {'\u2003'.repeat(depth)}
              {c.name}
            </option>
          ))}
      </select>
    </Modal>
  );
}

export function MergeDialog({ from, onClose }: { from: Code; onClose: () => void }) {
  const { p, run } = useCtx();
  const blocked = descendants(p, from.id);
  const options = codeTree(p).filter(({ code: c }) => !blocked.has(c.id));
  const [into, setInto] = useState('');
  const n = amount(retrieve(p, from.id, {}, false, 0).length, p.codings.filter((k) => k.code === from.id).length);
  return (
    <Modal
      title={t('mergeTitle', { name: from.name })}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!into} onClick={() => run(() => ops.mergeCodes(p, from.id, into), t('undoMerge')) && onClose()}>
            {t('merge')}
          </button>
        </>
      }
    >
      <p>{t('mergeBody', { n })}</p>
      <label className="field">
        <span>{t('mergeInto')}</span>
        <select className="select" value={into} onChange={(e) => setInto(e.target.value)}>
          <option value="">{t('chooseCode')}</option>
          {options.map(({ code: c, depth }) => (
            <option key={c.id} value={c.id}>
              {'\u2003'.repeat(depth)}
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {into && <p className="muted small">{codePath(p, from.id)} → {codePath(p, into)}</p>}
    </Modal>
  );
}

/** Thoughts about a code: why it exists, how it changed. Saved while typing. */
export function CodeMemoDialog({ code, onClose }: { code: Code; onClose: () => void }) {
  const { p, run, me } = useCtx();
  const memo = p.memos.find((m) => m.target.kind === 'code' && m.target.id === code.id);
  return (
    <Modal title={`${t('memoOnCode')}: ${codePath(p, code.id)}`} onClose={onClose} width={520} footer={<button type="button" className="btn primary" onClick={onClose}>{t('ok')}</button>}>
      <Textarea rows={8} value={memo?.text ?? ''} placeholder={t('memoCodeHint')} onCommit={(v, key) => run(() => (v.trim() || memo ? ops.writeMemo(p, { id: memo?.id, target: { kind: 'code', id: code.id }, text: v, user: me.id }).change : null), t('undoMemo'), key)} />
    </Modal>
  );
}

export function CoderDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { p, run } = useCtx();
  const [name, setName] = useState('');
  const save = () => {
    const n = name.trim();
    if (!n) return;
    if (p.users.some((u) => u.kind === 'human' && u.name.toLowerCase() === n.toLowerCase())) {
      toast(t('coderExists'), 'error');
      return;
    }
    const id = newId();
    if (run(() => ({ upsert: { users: [{ id, name: n.slice(0, 80), kind: 'human' }] } }), t('addCoder'))) {
      onDone(id);
      onClose();
    }
  };
  return (
    <Modal
      title={t('addCoder').replace('…', '')}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" onClick={save}>
            {t('add')}
          </button>
        </>
      }
    >
      <p className="muted">{t('addCoderBody')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input className="input" autoFocus value={name} placeholder={t('coderName')} onChange={(e) => setName(e.target.value)} />
      </form>
    </Modal>
  );
}
