// Self-test of an installed app (CI): create the example project, run queries, export files, report.
import { api } from './api.ts';
import { getLang } from './i18n.ts';

export async function runSelftest() {
  const out: Record<string, unknown> = {};
  try {
    const { id } = await api.example(getLang() === 'zh' ? 'zh' : 'en');
    const { project } = await api.get(id);
    out.documents = project.documents.length;
    out.codes = project.codes.length;
    out.codings = project.codings.length;
    const words = await api.extract([{ name: 'note.txt', data: btoa('Self-test text with teachers and homework.') }]);
    out.extract = words[0]?.text?.includes('teachers') ?? false;
    out.quotes = (await api.export(id, { kind: 'quotes-docx', lang: 'en' })).name;
    out.qdpx = (await api.export(id, { kind: 'qdpx', lang: 'en' })).name;
    out.ok = out.documents === 3 && out.codings === 8 && out.extract === true;
    out.step = 'done';
  } catch (e) {
    out.ok = false;
    out.step = 'error';
    out.error = String((e as Error)?.message ?? e);
  }
  await api.selftest(out).catch(() => {});
}
