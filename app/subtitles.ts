// Subtitle files (.vtt, .srt) as written by Zoom, Teams, YouTube, Whisper and others, turned into a transcript:
// one paragraph per turn, with the time it starts, as "[00:01:05] Leo: …".
import { UserError } from '../core/model.ts';

interface Cue {
  start: number;
  end: number;
  who: string;
  lines: string[];
}

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;
const seconds = (s: string) => s.replace(',', '.').split(':').reduce((a, v) => a * 60 + Number(v), 0);
const clock = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60].map((v) => String(v).padStart(2, '0')).join(':');
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", lrm: '', rlm: '' };
const plain = (s: string) =>
  s
    .replace(/<\/?[a-z][^>]*>|<(?:\d+:)?\d{1,2}:\d{2}\.\d{3}>|\{\\[^}]*\}/gi, '')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => {
      const code = d ? Number(d) : h ? parseInt(h, 16) : 0;
      return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : m) : (ENTITIES[String(n).toLowerCase()] ?? m);
    })
    .replace(/\s+/g, ' ')
    .trim();

const PREFIX = /^(?:[-–—]\s*|>>\s*)?([\p{L}\p{N}][^:：?!;,"“”。，？！；、[\]]{0,39}?)\s*[:：](?!\d\d)\s*/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。？！、；：”」』）]/u;
const glue = (a: string, b: string) => (!a || !b ? a + b : CJK.test(a.at(-1)!) && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}「『（“]/u.test(b[0]) ? a + b : `${a} ${b}`);

function cues(text: string): Cue[] {
  const rows = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const out: Cue[] = [];
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i].match(TIMING);
    if (!m) continue;
    const c: Cue = { start: seconds(m[1]), end: seconds(m[2]), who: '', lines: [] };
    // A cue ends at an empty line. Some files leave that line out, so the next timing ends it too.
    for (i++; i < rows.length && rows[i].trim(); i++) {
      if (TIMING.test(rows[i])) break;
      if (/^\s*\d+\s*$/.test(rows[i]) && TIMING.test(rows[i + 1] ?? '')) break;
      const v = rows[i].match(/<v(?:\.[^\s>]*)?\s+([^>]+)>/i);
      const s = plain(rows[i]);
      if (!s) continue;
      if (v) {
        const who = plain(v[1]);
        // Two voices in one cue
        if (c.lines.length && who !== c.who) out.push({ ...c, lines: c.lines.splice(0) });
        c.who = who;
      }
      c.lines.push(s);
    }
    if (rows[i] !== undefined && rows[i].trim()) i--;
    if (c.lines.length) out.push(c);
  }
  return out;
}

export function subtitleText(name: string, text: string): string {
  let l = cues(text);
  if (!l.length) throw new UserError(`"${name}" has no subtitles in it.`, `“${name}”里没有字幕内容。`);

  // Live captions scroll: each cue repeats the last line of the one before
  const multi = l.filter((c, i) => i && c.lines.length > 1);
  const repeats = l.filter((c, i) => i && c.lines.length > 1 && c.lines[0] === l[i - 1].lines.at(-1)).length;
  if (repeats > 2 && repeats > multi.length / 2) {
    let last = '';
    l = l.flatMap((c) => {
      const lines = c.lines[0] === last ? c.lines.slice(1) : c.lines;
      last = c.lines.at(-1)!;
      return lines.length ? [{ ...c, lines }] : [];
    });
  }

  // "Leo: …" in the text is a speaker when it comes back, or stands among speakers that do
  if (!l.some((c) => c.who)) {
    const n = new Map<string, number>();
    const names = l.flatMap((c) => c.lines.flatMap((s) => s.match(PREFIX)?.[1] ?? [])).filter((w) => /\p{L}/u.test(w) && w.split(/\s+/).length <= 5);
    for (const w of names) n.set(w, (n.get(w) ?? 0) + 1);
    const known = [...n.values()].some((v) => v > 1);
    const sentence = /^(the|this|that|these|those|there|here|it|its|my|our|your|his|her|their|we|you|they|he|she|so|and|but|or|if|when|what|why|how|because|for|a|an|one|first|second|also|yes|no)\b/i;
    const isName = (w: string) => (n.get(w) ?? 0) > 1 || (known && n.has(w) && !sentence.test(w) && /^[\p{Lu}\p{Lo}]/u.test(w) && w.split(/\s+/).length <= 3);
    l = l.flatMap((c) => {
      const parts: Cue[] = [];
      for (const s of c.lines) {
        const m = s.match(PREFIX);
        if (m && isName(m[1])) parts.push({ ...c, who: m[1], lines: [s.slice(m[0].length)].filter(Boolean) });
        else if (parts.length) parts.at(-1)!.lines.push(s);
        else parts.push({ ...c, lines: [s] });
      }
      return parts;
    });
  }

  const voices = l.some((c) => c.who);
  const out: { start: number; end: number; who: string; label: boolean; text: string }[] = [];
  let who = '';
  for (const c of l) {
    const said = c.lines.reduce(glue, '');
    const turn = !!c.who && c.who !== who;
    if (c.who) who = c.who;
    const p = out.at(-1);
    const ended = p && /[.!?。！？…]["”’」』)]*$/.test(p.text);
    // Without speakers a pause starts a new paragraph; long stretches are broken after a sentence
    const pause = p && !voices && c.start - p.end >= 2;
    if (!p || turn || pause || (ended && p.text.length > 500)) out.push({ start: c.start, end: c.end, who, label: turn, text: said });
    else Object.assign(p, { text: glue(p.text, said), end: c.end });
  }
  const body = out.filter((p) => p.text);
  if (!body.length) throw new UserError(`"${name}" has no subtitles in it.`, `“${name}”里没有字幕内容。`);
  // Every paragraph names its speaker, so that a passage found later still says who spoke
  return body.map((p) => `[${clock(p.start)}] ${p.who ? `${p.who}: ` : ''}${p.text}`).join('\n\n');
}
