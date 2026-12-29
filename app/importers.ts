// Text from documents: .txt, .md, .docx, .odt, .rtf and .pdf (text layer). Also attribute tables (.csv, .xlsx).
import { subtitleText } from './subtitles.ts';
import { extname } from 'node:path';
import { UserError } from '../core/model.ts';
import { parseXml, kids, type XmlNode } from '../core/xml.ts';
import { ZipReader } from './zip.ts';

export const DOC_EXT = ['txt', 'md', 'docx', 'odt', 'rtf', 'pdf', 'vtt', 'srt'];

/**
 * Whether bytes that are no UTF-8 are Chinese (GB18030) rather than Western European (Windows-1252).
 * Chinese characters are pairs of high bytes, often several in a row; in European words a high byte mostly stands alone among ASCII letters.
 */
export function looksChinese(b: Uint8Array): boolean {
  const letter = (c: number | undefined) => c !== undefined && ((c >= 65 && c <= 90) || (c >= 97 && c <= 122));
  let chinese = 0;
  let western = 0;
  const n = Math.min(b.length, 200_000);
  for (let i = 0; i < n; i++) {
    if (b[i] < 0x80) continue;
    let j = i;
    while (j < b.length && b[j] >= 0x80) j++;
    const [x, y] = [b[i], b[i + 1]];
    const before = letter(b[i - 1]);
    const after = letter(b[j]);
    // Three and more in a row do not occur in European words
    if (j - i > 2) chinese += (j - i) >> 1;
    // One alone: é. Before a sign such as _ it may also be the first half of a rare Chinese character
    else if (j - i === 1) western += b[j] >= 0x40 && b[j] <= 0x7e && !after ? 0 : 1;
    // Two accented letters inside a word, a doubled one at its end, or "¡Él": HÄÄT, SÄÄ
    else if ((before && after) || ((before || after) && x === y) || (x === 0xa1 && after && [0xc1, 0xc9, 0xcd, 0xd3, 0xda].includes(y))) western++;
    // Punctuation, Greek and the 3755 common characters
    else if (y >= 0xa1 && ((x >= 0xa1 && x <= 0xa9) || (x >= 0xb0 && x <= 0xd7))) chinese++;
    // Rare characters next to a letter look like two accented letters: pää
    else if (before || after) western++;
    else chinese++;
    i = j;
  }
  return chinese > 0 && chinese >= western && !new TextDecoder('gb18030').decode(b.subarray(0, n)).slice(0, -2).includes('\ufffd');
}

/** Decode text bytes: UTF-8 (with or without BOM), UTF-16 with a BOM, else GB18030 or Windows-1252. */
export function decodeText(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder(looksChinese(buf) ? 'gb18030' : 'windows-1252').decode(buf);
  }
}

/** Paragraph text of a Word document (body, tables; footnotes left out). */
export function docxText(buf: Buffer): string {
  const z = new ZipReader(buf, 'Word document', 'Word 文档');
  const xml = z.text('word/document.xml');
  if (!xml) throw new UserError('This Word file has no document text.', '这个 Word 文件里没有正文。');
  const body = parseXml(xml);
  const out: string[] = [];
  const para = (p: XmlNode): string => {
    let s = '';
    const boxes: string[] = [];
    const walk = (n: XmlNode) => {
      for (const c of n.children) {
        if (c.local === 't') s += c.text;
        else if (c.local === 'tab') s += '\t';
        else if (c.local === 'br' || c.local === 'cr') s += '\n';
        else if (c.local === 'noBreakHyphen') s += '-';
        else if (c.local === 'sym') s += '';
        else if (c.local === 'delText' || c.local === 'instrText' || c.local === 'footnoteReference' || c.local === 'commentReference') continue;
        else if (c.local === 'del' || c.local === 'moveFrom') continue; // tracked deletions, and the old place of moved text
        else if (c.local === 'AlternateContent') {
          // The same thing twice, for new and for old versions of Word: one of them is enough
          const [before, n0] = [s, boxes.length];
          for (const v of [...kids(c, 'Choice'), ...kids(c, 'Fallback')]) {
            walk(v);
            if (s !== before || boxes.length > n0) break;
          }
        } else if (c.local === 'txbxContent') {
          // A text box: lines of their own after the paragraph it is attached to
          for (const q of c.children) if (q.local === 'p') boxes.push(para(q));
        }
        else walk(c);
      }
    };
    walk(p);
    return [s, ...boxes].filter((x, i) => (i === 0 ? x || !boxes.length : x)).join('\n');
  };
  const block = (n: XmlNode) => {
    for (const c of n.children) {
      if (c.local === 'p') {
        const text = para(c);
        // A paragraph that was deleted or moved away as a whole leaves no empty line
        const mark = kids(kids(c, 'pPr')[0], 'rPr')[0];
        if (text || !mark?.children.some((x) => x.local === 'del' || x.local === 'moveFrom')) out.push(text);
      }
      else if (c.local === 'tbl') {
        for (const tr of kids(c, 'tr')) {
          const cells = kids(tr, 'tc').map((tc) => kids(tc, 'p').map(para).join(' ').trim());
          out.push(cells.join('\t'));
        }
      } else if (c.local === 'sdt' || c.local === 'sdtContent' || c.local === 'body' || c.local === 'document' || c.local === 'customXml') block(c);
    }
  };
  block(body);
  return out.join('\n');
}

/** Paragraph text of an OpenDocument text file. */
export function odtText(buf: Buffer): string {
  const z = new ZipReader(buf, 'OpenDocument file', 'OpenDocument 文件');
  const xml = z.text('content.xml');
  if (!xml) throw new UserError('This file has no document text.', '这个文件里没有正文。');
  const out: string[] = [];
  const inline = (n: XmlNode): string => {
    let s = '';
    for (const c of n.children) {
      if (c.local === '#text') s += c.text;
      else if (c.local === 'tab') s += '\t';
      else if (c.local === 'line-break') s += '\n';
      else if (c.local === 's') s += ' '.repeat(Number(c.attrs['text:c'] ?? 1));
      else if (c.local === 'note') continue;
      else s += inline(c);
    }
    return s;
  };
  const walk = (n: XmlNode) => {
    for (const c of n.children) {
      if (c.local === 'p' || c.local === 'h') out.push(inline(c));
      else walk(c);
    }
  };
  walk(parseXml(xml));
  return out.join('\n');
}

const CODE_PAGES: Record<number, string> = { 932: 'shift_jis', 936: 'gb18030', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 10000: 'macintosh' };

/** Plain text of an RTF file (control words removed; \uN escapes and \'hh code page bytes decoded). */
export function rtfText(src: string): string {
  let out = '';
  let i = 0;
  const skipDest = /^(fonttbl|colortbl|stylesheet|info|pict|object|header|footer|headerl|headerr|footerl|footerr|footnote|themedata|colorschememapping|latentstyles|datastore|xmlnstbl|listtable|listoverridetable|rsidtbl|generator|\*)$/;
  const stack: { skip: boolean; uc: number }[] = [{ skip: false, uc: 1 }];
  let bytes: number[] = [];
  let codePage = 'windows-1252';
  const flush = () => {
    if (bytes.length) {
      out += new TextDecoder(codePage).decode(Uint8Array.from(bytes));
      bytes = [];
    }
  };
  let pendingSkip = 0;
  while (i < src.length) {
    const c = src[i];
    const top = stack[stack.length - 1];
    if (c === '{') {
      flush();
      stack.push({ ...top });
      i++;
    } else if (c === '}') {
      flush();
      if (stack.length > 1) stack.pop();
      i++;
    } else if (c === '\\') {
      const m = src.slice(i).match(/^\\([a-zA-Z]+)(-?\d+)? ?|^\\'([0-9a-fA-F]{2})|^\\(\r\n|[^])/);
      if (!m) {
        i++;
        continue;
      }
      i += m[0].length;
      if (m[3]) {
        if (pendingSkip > 0) pendingSkip--;
        else if (!top.skip) bytes.push(parseInt(m[3], 16));
        continue;
      }
      flush();
      if (m[4]) {
        if (m[4] === '*') top.skip = true;
        else if (!top.skip && '\\{}'.includes(m[4])) out += m[4];
        else if (!top.skip && m[4] === '~') out += '\u00A0';
        else if (!top.skip && m[4] === '_') out += '-';
        // A backslash at the end of a line is a paragraph: this is how TextEdit on the Mac writes them
        else if (!top.skip && /[\r\n]/.test(m[4])) out += '\n';
        continue;
      }
      const word = m[1];
      const arg = m[2] !== undefined ? Number(m[2]) : undefined;
      if (skipDest.test(word)) top.skip = true;
      else if (top.skip) continue;
      else if (word === 'par' || word === 'line' || word === 'row') out += '\n';
      else if (word === 'tab' || word === 'cell') out += '\t';
      else if (word === 'ansicpg') codePage = CODE_PAGES[arg ?? 0] ?? (arg && arg >= 1250 && arg <= 1258 ? `windows-${arg}` : codePage);
      else if (word === 'uc') top.uc = arg ?? 1;
      else if (word === 'u' && arg !== undefined) {
        out += String.fromCharCode(arg < 0 ? arg + 65536 : arg);
        pendingSkip = top.uc;
      } else if (word === 'emdash') out += '—';
      else if (word === 'endash') out += '–';
      else if (word === 'lquote') out += '‘';
      else if (word === 'rquote') out += '’';
      else if (word === 'ldblquote') out += '“';
      else if (word === 'rdblquote') out += '”';
      else if (word === 'bullet') out += '•';
    } else {
      if (c === '\r' || c === '\n') {
        i++;
        continue;
      }
      if (pendingSkip > 0) {
        pendingSkip--;
        i++;
        continue;
      }
      if (!top.skip) {
        flush();
        out += c;
      }
      i++;
    }
  }
  flush();
  return out;
}

let pdfjs: any = null;
async function loadPdf() {
  if (pdfjs) return pdfjs;
  // The worker runs in this process ("fake worker"): give pdf.js the module directly, so bundling works
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  (globalThis as any).pdfjsWorker = worker;
  pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

/** Text layer of a PDF, page by page; lines are rebuilt from text positions. */
export async function pdfText(buf: Buffer): Promise<{ text: string; pages: number; empty: boolean }> {
  const lib = await loadPdf();
  let doc;
  let task: any;
  try {
    task = lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
    doc = await task.promise;
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password/i.test(msg)) throw new UserError('This PDF is protected with a password. Remove the password and import it again.', '这个 PDF 有密码保护。请先去掉密码再导入。');
    throw new UserError('This PDF could not be read.', '无法读取这个 PDF。');
  }
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let s = '';
    let lastY: number | null = null;
    for (const it of content.items as any[]) {
      if (typeof it.str !== 'string') continue;
      const y = it.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2 && !s.endsWith('\n')) s += '\n';
      s += it.str;
      if (it.hasEOL) s += '\n';
      if (y !== undefined) lastY = y;
    }
    pages.push(s.trim());
    page.cleanup();
  }
  await task.destroy();
  // Join lines broken inside a paragraph: a line that does not end a sentence followed by one that starts lowercase
  const text = pages
    .join('\n\n')
    .replace(/([^\n.!?:;。！？：；”"])\n(?=[a-z(])/g, '$1 ')
    .replace(/-\n(?=[a-z])/g, '');
  return { text, pages: doc.numPages, empty: !text.replace(/\s/g, '') };
}

/** Text of a document file by extension. */
export async function documentText(name: string, buf: Buffer): Promise<{ text: string; note?: { en: string; zh: string } }> {
  const ext = extname(name).slice(1).toLowerCase();
  if (ext === 'txt' || ext === 'md' || ext === 'text') return { text: decodeText(buf) };
  if (ext === 'vtt' || ext === 'srt') return { text: subtitleText(name, decodeText(buf)), note: { en: 'Subtitles were joined into turns, each with the time it starts.', zh: '字幕已按说话人合并成段，段首是开始时间。' } };
  if (ext === 'docx') return { text: docxText(buf) };
  if (ext === 'odt') return { text: odtText(buf) };
  if (ext === 'rtf') return { text: rtfText(decodeText(buf)) };
  if (ext === 'pdf') {
    const r = await pdfText(buf);
    if (r.empty)
      throw new UserError(
        `"${name}" has no text layer (it is probably a scan). Run text recognition (OCR) on it first, for example in Preview, Adobe Acrobat or Word, then import it again.`,
        `“${name}”没有文字层（可能是扫描件）。请先用文字识别（OCR，例如“预览”、Adobe Acrobat 或 Word）处理后再导入。`,
      );
    return { text: r.text, note: { en: `PDF text was extracted from ${r.pages} page(s); check line breaks.`, zh: `已从 ${r.pages} 页 PDF 中提取文字，请检查换行。` } };
  }
  if (ext === 'doc') throw new UserError('Old Word files (.doc) cannot be read. Save it as .docx in Word and import that.', '无法读取旧版 Word 文件（.doc）。请在 Word 中另存为 .docx 后再导入。');
  throw new UserError(`Qualsmith imports ${DOC_EXT.map((e) => '.' + e).join(', ')} files.`, `Qualsmith 可以导入 ${DOC_EXT.map((e) => '.' + e).join('、')} 文件。`);
}

// ---------- Attribute tables ----------

/** Rows of a CSV/TSV text (quotes handled; delimiter guessed). */
export function parseDelimited(text: string): string[][] {
  const first = text.split('\n', 1)[0];
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else q = false;
      } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === delim) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) (row.push(cell), rows.push(row));
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

/** First sheet of an .xlsx as rows of text (shared and inline strings, numbers). */
export function xlsxRows(buf: Buffer): string[][] {
  const z = new ZipReader(buf, 'Excel file', 'Excel 文件');
  const shared = (() => {
    const x = z.text('xl/sharedStrings.xml');
    if (!x) return [];
    return kids(parseXml(x).children[0], 'si').map((si) => {
      let s = '';
      const walk = (n: XmlNode) => {
        for (const c of n.children) {
          if (c.local === 't') s += c.text;
          else if (c.local !== 'rPh') walk(c);
        }
      };
      walk(si);
      return s;
    });
  })();
  // First sheet in workbook order
  const wb = parseXml(z.text('xl/workbook.xml') ?? '');
  const rels = parseXml(z.text('xl/_rels/workbook.xml.rels') ?? '');
  const sheet = (() => {
    const find = (n: XmlNode, l: string): XmlNode | undefined => n.children.find((c) => c.local === l) ?? n.children.map((c) => find(c, l)).find(Boolean);
    const s = find(wb, 'sheet');
    const rid = s ? Object.entries(s.attrs).find(([k]) => k.endsWith(':id'))?.[1] : undefined;
    const relRoot = rels.children[0];
    const target = relRoot?.children.find((r) => r.attrs.Id === rid)?.attrs.Target;
    return target ? 'xl/' + target.replace(/^\/?xl\//, '').replace(/^\//, '') : 'xl/worksheets/sheet1.xml';
  })();
  const xml = z.text(sheet);
  if (!xml) throw new UserError('The Excel file has no sheet.', 'Excel 文件里没有工作表。');
  const rows: string[][] = [];
  const colIdx = (ref: string) => {
    const m = ref.match(/^[A-Z]+/);
    let n = 0;
    for (const ch of m ? m[0] : 'A') n = n * 26 + ch.charCodeAt(0) - 64;
    return n - 1;
  };
  const find = (n: XmlNode, l: string): XmlNode | undefined => n.children.find((c) => c.local === l) ?? n.children.map((c) => find(c, l)).find(Boolean);
  const data = find(parseXml(xml), 'sheetData');
  for (const r of kids(data, 'row')) {
    const row: string[] = [];
    for (const c of kids(r, 'c')) {
      const i = c.attrs.r ? colIdx(c.attrs.r) : row.length;
      const t = c.attrs.t;
      const v = c.children.find((x) => x.local === 'v')?.text ?? '';
      let val = v;
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = (() => {
        let s = '';
        const walk = (n: XmlNode) => n.children.forEach((x) => (x.local === 't' ? (s += x.text) : walk(x)));
        walk(c);
        return s;
      })();
      else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
      while (row.length < i) row.push('');
      row[i] = val;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

export function tableRows(name: string, buf: Buffer): string[][] {
  const ext = extname(name).slice(1).toLowerCase();
  if (ext === 'xlsx') return xlsxRows(buf);
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return parseDelimited(decodeText(buf));
  throw new UserError('Attribute tables can be .xlsx or .csv files.', '属性表可以是 .xlsx 或 .csv 文件。');
}
