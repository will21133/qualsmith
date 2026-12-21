// A draft statement of AI use for a methods section, from the project's audit trail (COREQ+LLM-style items).
import { APP_VERSION, type Project } from './model.ts';

type Lang = 'en' | 'zh';
const L = (lang: Lang, en: string, zh: string) => (lang === 'zh' ? zh : en);

/** A draft statement of AI use for a methods section, from the audit log (COREQ+LLM-style items). */
export function aiStatement(p: Project, lang: Lang): string {
  const ai = p.users.filter((u) => u.kind === 'ai');
  const accepted = p.codings.filter((k) => ai.some((u) => u.id === k.user) && k.status === 'confirmed').length;
  const open = p.codings.filter((k) => ai.some((u) => u.id === k.user) && k.status === 'suggested').length;
  const rejected = p.log.filter((l) => l.action === 'reject-suggestions').reduce((s, l) => s + (Number([...l.detail.matchAll(/: (\d+) — /g)].pop()?.[1]) || 0), 0);
  const total = accepted + open + rejected;
  const lines: string[] = [];
  if (!ai.length) return L(lang, 'No AI assistant was used in this project.', '本项目没有使用 AI 助手。');
  if (lang === 'zh') {
    lines.push(`本研究使用 Qualsmith ${APP_VERSION} 进行质性资料编码。研究者通过 MCP 接口让 AI 助手（${ai.map((u) => u.name).join('、')}）阅读访谈文本并提出编码建议。AI 只能提出建议；每条建议都附有原文引语和理由，由研究者逐条接受或拒绝，最终编码决定均由研究者作出。`);
    lines.push(`AI 共提出 ${total} 条编码建议，研究者接受 ${accepted} 条、拒绝 ${rejected} 条${open ? `，另有 ${open} 条未处理（未计入分析）` : ''}。所有建议、决定及时间记录在项目的审计日志中。`);
    lines.push('[请补充：所用模型及版本、提示方式、提供给 AI 的文本范围（全文 / 摘录 / 去标识化）、数据保护措施，以及 AI 在解释和主题形成中的作用（如有）。]');
  } else {
    lines.push(`Qualitative coding was done in Qualsmith ${APP_VERSION}. The researcher let an AI assistant (${ai.map((u) => u.name).join(', ')}) read the transcripts through Qualsmith's MCP interface and suggest codings. The assistant could only suggest: each suggestion quoted the passage and gave a reason, and the researcher accepted or rejected each one. All final coding decisions were made by the researcher.`);
    lines.push(`The assistant made ${total} suggestions; the researcher accepted ${accepted} and rejected ${rejected}${open ? `, and ${open} were left unreviewed and not used in the analysis` : ''}. All suggestions, decisions and their times are kept in the project's audit log.`);
    lines.push('[Add: the model and version, how it was prompted, which text it received (full transcripts, excerpts, de-identified), how the data were protected, and any role the AI had in interpretation or theme development.]');
  }
  return lines.join('\n\n');
}

