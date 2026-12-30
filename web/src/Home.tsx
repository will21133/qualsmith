// Start page: projects on this computer, new project, open a file, example project.
import { UpdateNote } from './UpdateNote.tsx';
import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, FileUp, MoreHorizontal, BookOpen, Languages, Plug, Bot } from 'lucide-react';
import { api, fileBase64, type ProjectInfo } from './api.ts';
import { t, errText, getLang, setLang, useLang, fmtDate } from './i18n.ts';
import { Confirm, Menu, Modal, toast } from './ui.tsx';
import { AIDialog, Logo } from './dialogs.tsx';
import { newId } from '../../core/model.ts';
import { setCurrentCoder } from './state.ts';
import exampleEn from './images/example-en.png';
import exampleZh from './images/example-zh.png';
import { DesktopLink, ONLINE } from './online.tsx';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  useLang();
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [dialog, setDialog] = useState<null | 'new' | 'ai' | { del: ProjectInfo } | { report: string[]; id: string } | { who: string }>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => api.list().then(setList, (e) => toast(errText(e), 'error'));
  useEffect(() => {
    void refresh();
  }, []);

  const importFile = async (f: File) => {
    try {
      const r = await api.importProject({ name: f.name, data: await fileBase64(f), coder: t('me') });
      if (r.report.length) setDialog({ report: r.report, id: r.id });
      else setDialog({ who: r.id });
    } catch (e) {
      toast(errText(e), 'error');
    }
  };


  return (
    <div
      className="home"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void importFile(f);
      }}
    >
      <header className="home-top">
        <Logo />
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="qualsmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => setDialog('ai')}>
          <Plug size={14} /> {t('connectAI')}
        </button>)}
        <button type="button" className="btn ghost" title={t('language')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          <Languages size={14} /> {getLang() === 'zh' ? 'English' : '中文'}
        </button>
      </header>
      <main className={`home-main${list?.length === 0 ? ' first' : ''}`}>
        <div className="home-intro">
          <h1>{t('homeTitle')}</h1>
          <p className="muted">{t('homeSub')}</p>
          <div className="home-actions">
            <button type="button" className="btn primary" onClick={() => setDialog('new')}>
              <Plus size={14} /> {t('newProject')}
            </button>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <FileUp size={14} /> {t('openProjectFile')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                api.example(getLang()).then(
                  (r) => onOpen(r.id),
                  (e) => toast(errText(e), 'error'),
                )
              }
            >
              <BookOpen size={14} /> {t('tryExample')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".qdpx,.qualsmith"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importFile(f);
              }}
            />
          </div>
          <p className="muted small">{t('openHint')}</p>
        </div>
        {list?.length === 0 ? (
          <figure className="home-example">
            <button type="button" onClick={() => void api.example(getLang()).then((r) => onOpen(r.id), (e) => toast(errText(e), 'error'))}>
              <img src={getLang() === 'zh' ? exampleZh : exampleEn} width={1185} height={840} alt="" />
              <span>{getLang() === 'zh' ? '示例：三份关于线上学习的访谈。点图片打开。' : 'Example: three interviews about online learning. Click to open it.'}</span>
            </button>
          </figure>
        ) : (
        <section className="home-list">
          <h2>{t('projects')}</h2>
          {list === null ? (
            <p className="muted">{t('loading')}</p>
          ) : (
            <ul className="project-cards">
              {list.map((p) => (
                <li key={p.id} className="project-card">
                  <button type="button" className="project-open" onClick={() => onOpen(p.id)}>
                    <span className="project-name">{p.name}</span>
                    <span className="project-meta">
                      {t('countDocs', { n: p.documents })} · {t('countCodes', { n: p.codes })} · {t('countCodings', { n: p.codings })}
                      {p.suggestions > 0 && <span className="badge ai">{t('countSuggestions', { n: p.suggestions })}</span>}
                    </span>
                    <span className="project-date">
                      {fmtDate(p.modified, true)}
                      {p.aiAccess && (
                        <span className="ai-on" title={t('aiAccessOn')}>
                          <Bot size={11} /> AI
                        </span>
                      )}
                    </span>
                  </button>
                  <Menu
                    align="right"
                    trigger={(open) => (
                      <button type="button" className="icon-btn" aria-label={t('more')} title={t('more')} onClick={open}>
                        <MoreHorizontal size={15} />
                      </button>
                    )}
                    items={[
                      { label: t('duplicate'), run: () => api.duplicate(p.id, getLang()).then(refresh, (e) => toast(errText(e), 'error')) },
                      { label: t('delete'), danger: true, run: () => setDialog({ del: p }) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          {!ONLINE && (<button type="button" className="link small data-folder" onClick={() => api.openDataFolder()}>
            <FolderOpen size={12} /> {t('openDataFolder')}
          </button>)}
        </section>
        )}
      </main>
      <footer className="update-foot">
        <UpdateNote app="Qualsmith" />
      </footer>
      {dialog === 'new' && <NewProjectDialog onClose={() => setDialog(null)} onCreated={onOpen} />}
      {dialog && typeof dialog === 'object' && 'who' in dialog && <WhoDialog id={dialog.who} onDone={() => onOpen(dialog.who)} />}
      {dialog === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && 'del' in dialog && (
        <Confirm
          title={t('deleteProjectQ', { name: dialog.del.name })}
          body={t('deleteProjectBody')}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => api.remove(dialog.del.id).then(refresh, (e) => toast(errText(e), 'error'))}
        />
      )}
      {dialog && typeof dialog === 'object' && 'report' in dialog && (
        <Modal
          title={t('importReport')}
          onClose={() => setDialog({ who: dialog.id })}
          footer={
            <button type="button" className="btn primary" onClick={() => setDialog({ who: dialog.id })}>
              {t('openProject')}
            </button>
          }
        >
          <p>{t('importReportIntro')}</p>
          <ul className="report-list">
            {dialog.report.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}

/** After opening someone's project: whose name do my codings get? */
function WhoDialog({ id, onDone }: { id: string; onDone: () => void }) {
  const [users, setUsers] = useState<{ id: string; name: string }[] | null>(null);
  const [rev, setRev] = useState(0);
  const [pick, setPick] = useState('');
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem('qualsmith.myName') ?? '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    api.get(id).then(
      (r) => {
        const humans = r.project.users.filter((u) => u.kind === 'human');
        // Only one coder without any codings: nothing to ask
        if (humans.length === 1 && !r.project.codings.some((k) => k.user === humans[0].id)) return onDone();
        setUsers(humans);
        setRev(r.rev);
        setPick(humans.find((u) => u.name.toLowerCase() === name.trim().toLowerCase())?.id ?? '');
      },
      (e) => (toast(errText(e), 'error'), onDone()),
    );
    // Once, when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const go = async () => {
    let uid = pick;
    if (!uid) {
      const n = name.trim() || t('me');
      const same = users!.find((u) => u.name.toLowerCase() === n.toLowerCase());
      uid = same?.id ?? newId();
      if (!same) {
        try {
          await api.change(id, { upsert: { users: [{ id: uid, name: n.slice(0, 80), kind: 'human' }] } }, rev);
        } catch (e) {
          toast(errText(e), 'error');
          return;
        }
      }
    }
    setCurrentCoder(id, uid);
    onDone();
  };
  if (!users) return null;
  return (
    <Modal
      title={t('whoCodes')}
      width={420}
      onClose={onDone}
      footer={
        <button type="button" className="btn primary" onClick={() => void go()}>
          {t('openProject')}
        </button>
      }
    >
      <p className="muted">{t('whoCodesBody')}</p>
      <select className="select" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t('whoCodes')}>
        <option value="">{t('iAmNew')}</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
      {!pick && <input className="input" style={{ marginTop: 8 }} autoFocus value={name} placeholder={t('yourName')} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void go()} />}
    </Modal>
  );
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [coder, setCoder] = useState(() => {
    try {
      return localStorage.getItem('qualsmith.myName') ?? '';
    } catch {
      return '';
    }
  });
  const create = () => {
    try {
      localStorage.setItem('qualsmith.myName', coder.trim());
    } catch {
      /* ignore */
    }
    api.create({ name: name.trim() || t('newProject'), coder: coder.trim() || t('me'), lang: getLang() }).then(
      (r) => onCreated(r.id),
      (e) => toast(errText(e), 'error'),
    );
  };
  return (
    <Modal
      title={t('newProject')}
      onClose={onClose}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" onClick={create}>
            {t('create')}
          </button>
        </>
      }
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <label className="field">
          <span>{t('projectName')}</span>
          <input className="input" autoFocus value={name} placeholder={t('projectNameHint')} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('yourName')}</span>
          <input className="input" value={coder} placeholder={t('me')} onChange={(e) => setCoder(e.target.value)} />
          <span className="muted small">{t('yourNameHint')}</span>
        </label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
