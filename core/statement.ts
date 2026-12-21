// A draft statement of AI use for a methods section, from the project's audit trail (COREQ+LLM-style items).
import { APP_VERSION, type Project } from './model.ts';

type Lang = 'en' | 'zh';

/** Number of passages in a review log entry ("via …: 3 — …"). */
const countOf = (detail: string) => Number([...detail.matchAll(/: (\d+) — /g)].pop()?.[1]) || 0;

export interface AIUse {
  assistants: string[];
  suggested: number;
  accepted: number;
  rejected: number;
  open: number;
  withdrawn: number;
  /** Decisions the researcher made in Qualsmith versus relayed through an assistant. */
  decidedInApp: number;
  decidedThroughAssistant: number;
  codesByAI: number;
  memosByAI: number;
}

export function aiUse(p: Project): AIUse {
  const ai = new Set(p.users.filter((u) => u.kind === 'ai').map((u) => u.id));
  const accepted = p.codings.filter((k) => ai.has(k.user) && k.status === 'confirmed').length;
  const open = p.codings.filter((k) => ai.has(k.user) && k.status === 'suggested').length;
  let rejected = 0;
  let withdrawn = 0;
  let inApp = 0;
  let relayed = 0;
  for (const l of p.log) {
    const n = countOf(l.detail);
    if (l.action === 'reject-suggestions') rejected += n;
    if (l.action === 'withdraw-suggestions') withdrawn += n;
    if (l.action === 'reject-suggestions' || l.action === 'accept-suggestions') {
      if (l.detail.startsWith('in Qualsmith')) inApp += n;
      else relayed += n;
    }
  }
  return {
    assistants: p.users.filter((u) => ai.has(u.id)).map((u) => u.name),
    suggested: accepted + open + rejected,
    accepted,
    rejected,
    open,
    withdrawn,
    decidedInApp: inApp,
    decidedThroughAssistant: relayed,
    codesByAI: p.codes.filter((c) => ai.has(c.createdBy)).length,
    memosByAI: p.memos.filter((m) => ai.has(m.user)).length,
  };
}

export function aiStatement(p: Project, lang: Lang): string {
  const u = aiUse(p);
  if (!u.assistants.length) return lang === 'zh' ? '本项目没有使用 AI 助手。' : 'No AI assistant was used in this project.';
  const lines: string[] = [];
  if (lang === 'zh') {
    lines.push(`本研究使用 Qualsmith ${APP_VERSION} 进行质性资料编码。研究者通过 MCP 接口让 AI 助手（${u.assistants.join('、')}）阅读访谈文本并提出编码建议。AI 只能提出建议；每条建议都附有原文引语和理由，由研究者逐条接受或拒绝，最终编码决定均由研究者作出。`);
    const parts = [`AI 共提出 ${u.suggested} 条编码建议（不含 AI 自行撤回的 ${u.withdrawn} 条）`, `研究者接受 ${u.accepted} 条、拒绝 ${u.rejected} 条`];
    if (u.open) parts.push(`另有 ${u.open} 条未处理（未计入分析）`);
    lines.push(parts.join('；') + '。' + (u.decidedThroughAssistant ? `其中 ${u.decidedThroughAssistant} 条的决定是研究者通过 AI 助手转达的，其余在 Qualsmith 中逐条作出。` : '这些决定都是研究者在 Qualsmith 中逐条作出的。'));
    if (u.codesByAI || u.memosByAI) lines.push(`此外，AI 起草了 ${u.codesByAI} 个码（含定义）${u.memosByAI ? `和 ${u.memosByAI} 条备忘` : ''}，研究者对其进行了审阅。`);
    lines.push('所有建议、决定及时间记录在项目的审计日志中。');
    lines.push('[请补充：所用模型及版本、提示方式、提供给 AI 的文本范围（全文 / 摘录 / 去标识化）、数据保护措施，以及 AI 在解释和主题形成中的作用（如有）。]');
  } else {
    lines.push(`Qualitative coding was done in Qualsmith ${APP_VERSION}. The researcher let an AI assistant (${u.assistants.join(', ')}) read the transcripts through Qualsmith's MCP interface and suggest codings. The assistant could only suggest: each suggestion quoted the passage and gave a reason, and the researcher accepted or rejected each one. All final coding decisions were made by the researcher.`);
    lines.push(
      `The assistant made ${u.suggested} suggestions (not counting ${u.withdrawn} it withdrew itself); the researcher accepted ${u.accepted} and rejected ${u.rejected}${u.open ? `, and ${u.open} were left unreviewed and not used in the analysis` : ''}. ` +
        (u.decidedThroughAssistant ? `${u.decidedThroughAssistant} of these decisions were relayed by the researcher through the assistant; the others were made one by one in Qualsmith.` : 'All decisions were made one by one in Qualsmith.'),
    );
    if (u.codesByAI || u.memosByAI) lines.push(`The assistant also drafted ${u.codesByAI} code(s) with definitions${u.memosByAI ? ` and ${u.memosByAI} memo(s)` : ''}, which the researcher reviewed.`);
    lines.push("All suggestions, decisions and their times are kept in the project's audit log.");
    lines.push('[Add: the model and version, how it was prompted, which text it received (full transcripts, excerpts, de-identified), how the data were protected, and any role the AI had in interpretation or theme development.]');
  }
  return lines.join('\n\n');
}
