// Files for the researcher: quotes by code and the codebook (Word, Excel), analysis tables (Excel),
// the whole project (REFI-QDA .qdpx) and the codebook alone (.qdc), and a statement of AI use.
import { codePath, codeTree, descendants, APP_VERSION, type Project } from '../core/model.ts';
import { bySpeaker, speakers } from '../core/speakers.ts';
import { retrieve, frequencies, cooccurrence, matrix, agreement, kappaWord, wordFrequency, type Filter } from '../core/analysis.ts';
import { exportProject, exportCodebook } from '../core/refi.ts';
import { aiStatement } from '../core/statement.ts';
import { escapeXml } from '../core/xml.ts';
import { paragraphs, paragraphAt } from '../core/paragraphs.ts';
import { zip } from './zip.ts';

type Lang = 'en' | 'zh';
const L = (lang: Lang, en: string, zh: string) => (lang === 'zh' ? zh : en);

// ---------- Excel ----------

export type CellValue = string | number | null;
export interface Sheet {
  name: string;
  rows: CellValue[][];
  /** Rows (0-based) to make bold, besides the first. */
  bold?: number[];
  widths?: number[];
}

function colName(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function writeXlsx(sheets: Sheet[]): Buffer {
  const used = new Set<string>();
  const names = sheets.map((s) => {
    let n = (s.name.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet').slice(0, 31);
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${n.slice(0, 27)} (${k})`;
    used.add(n.toLowerCase());
    return n;
  });
  const sheetXml = (s: Sheet) => {
    const bold = new Set([0, ...(s.bold ?? [])]);
    const rows = s.rows.map((r, ri) => {
      const cells = r
        .map((v, ci) => {
          if (v === null || v === '') return '';
          const ref = `${colName(ci)}${ri + 1}`;
          const st = bold.has(ri) ? ' s="1"' : ' s="2"';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${bold.has(ri) ? ' s="1"' : ''}><v>${v}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${escapeXml(String(v).slice(0, 32000))}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    });
    const ncol = Math.max(1, ...s.rows.map((r) => r.length));
    const widths = Array.from({ length: ncol }, (_, i) => {
      const w = s.widths?.[i] ?? Math.min(60, Math.max(8, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? '').length + 2)));
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    });
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.join('')}</cols><sheetData>${rows.join('')}</sheetData></worksheet>`;
  };
  const files: { name: string; data: string }[] = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files);
}

// ---------- Word ----------

export type Block =
  | { kind: 'title' | 'h1' | 'h2' | 'p' | 'note'; text: string }
  | { kind: 'quote'; text: string; source: string }
  | { kind: 'table'; rows: string[][]; widths?: number[] };

export function writeDocx(blocks: Block[], lang: Lang): Buffer {
  const run = (t: string, props = '') =>
    t
      .split('\n')
      .map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
      .join('');
  const para = (style: string, inner: string) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${inner}</w:p>`;
  const body = blocks
    .map((b) => {
      if (b.kind === 'title') return para('Title', run(b.text));
      if (b.kind === 'h1') return para('Heading1', run(b.text));
      if (b.kind === 'h2') return para('Heading2', run(b.text));
      if (b.kind === 'note') return para('Note', run(b.text));
      if (b.kind === 'p') return para('Normal', run(b.text));
      if (b.kind === 'quote') return para('Quote', run(b.text)) + para('Source', run(b.source));
      if (b.kind !== 'table') return '';
      // Three-line table; columns as wide as asked
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      const share = b.widths ?? Array.from({ length: cols }, () => 1);
      const all = share.reduce((x, y) => x + y, 0);
      const w = share.map((x) => Math.round((9070 * x) / all));
      const line = (side: string) => `<w:${side} w:val="single" w:sz="8" w:space="0" w:color="222222"/>`;
      const isNum = w.map((_, c) => c > 0 && b.rows.length > 1 && b.rows.slice(1).every((r) => /^\d*$/.test(r[c] ?? '')));
      return `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((x, y) => x + y, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${b.rows
        .map(
          (r, ri) =>
            `<w:tr><w:trPr><w:cantSplit/>${ri === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${w
              .map((x, ci) => `<w:tc><w:tcPr><w:tcW w:w="${x}" w:type="dxa"/><w:tcBorders>${ri === 0 ? line('top') + line('bottom') : ri === b.rows.length - 1 ? line('bottom') : ''}</w:tcBorders></w:tcPr><w:p><w:pPr><w:spacing w:before="30" w:after="30" w:line="240" w:lineRule="auto"/>${isNum[ci] ? '<w:jc w:val="right"/>' : ''}</w:pPr>${run(r[ci] ?? '', `${ri === 0 ? '<w:b/>' : ''}<w:sz w:val="18"/>`)}</w:p></w:tc>`)
              .join('')}</w:tr>`,
        )
        .join('')}</w:tbl>${para('Normal', '')}`;
    })
    .join('');
  const font = lang === 'zh' ? '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/>' : '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/>';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="22"/><w:lang w:val="${lang === 'zh' ? 'zh-CN' : 'en-GB'}" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="25"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:ind w:left="567"/><w:spacing w:after="40"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Source"><w:name w:val="Quote source"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/><w:spacing w:after="200"/></w:pPr><w:rPr><w:color w:val="666666"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Note"><w:name w:val="Note"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="555555"/><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/></w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
  return zip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    },
    {
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'word/styles.xml', data: styles },
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    },
  ]);
}

// ---------- Reports ----------

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' / ').trim();

function where(p: Project, seg: { docName: string; caseName: string | null; speakers: string[]; start: number }, doc: string): string {
  const d = p.documents.find((x) => x.id === doc)!;
  const para = paragraphAt(paragraphs(d.text, d), seg.start);
  // Someone in a group without a case, such as the moderator, is named by the label in the transcript
  const who = seg.caseName ?? (bySpeaker(p, doc) ? seg.speakers.join(', ') : '');
  return `${who ? who + ', ' : ''}${seg.docName}, ¶${para}`;
}

/** Quotes for each code (and its subcodes), as Word blocks or Excel rows. */
export function quotes(p: Project, codes: string[] | undefined, f: Filter, lang: Lang, fmt: 'docx' | 'xlsx', subcodes = true): Buffer {
  // Named codes come with their subcodes unless asked otherwise, in codebook order
  const want = codes?.length ? new Set(codes.flatMap((c) => (subcodes ? [...descendants(p, c)] : [c]))) : null;
  const list = codeTree(p).map((x) => x.code.id).filter((c) => !want || want.has(c));
  const vars = p.variables;
  const voices = p.documents.some((d) => speakers(p, d.id).length > 0);
  const several = new Set(p.codings.filter((k) => k.status === 'confirmed').map((k) => k.user)).size > 1;
  if (fmt === 'xlsx') {
    const rows: CellValue[][] = [[L(lang, 'Code', '码'), L(lang, 'Quote', '引文'), L(lang, 'Document', '文档'), L(lang, 'Case', '个案'), ...(voices ? [L(lang, 'Speaker', '发言人')] : []), ...vars.map((v) => v.name), L(lang, 'Paragraph', '段落'), L(lang, 'Coder', '编码者'), L(lang, 'Memo', '备忘'), L(lang, 'Start', '起始位置'), L(lang, 'End', '结束位置')]];
    for (const c of list)
      for (const s of retrieve(p, c, f, false)) {
        const cs = s.cases.map((c) => p.cases.find((x) => x.id === c)!);
        const d = p.documents.find((x) => x.id === s.doc)!;
        rows.push([s.codePath, s.text, s.docName, s.caseName ?? '', ...(voices ? [s.speakers.join(', ')] : []), ...vars.map((v) => [...new Set(cs.map((c) => c.values[v.id] ?? ''))].filter(Boolean).join(', ')), paragraphAt(paragraphs(d.text, d), s.start), s.coders.join(', '), s.memo, s.start, s.end]);
      }
    return writeXlsx([{ name: L(lang, 'Quotes', '引文'), rows, widths: [28, 80, 24, 14, ...(voices ? [14] : []), ...vars.map(() => 14), 10, 16, 30, 10, 10] }]);
  }
  const blocks: Block[] = [{ kind: 'title', text: `${p.name}: ${L(lang, 'quotes by code', '按码整理的引文')}` }];
  blocks.push({ kind: 'note', text: L(lang, `Exported from Qualsmith ${APP_VERSION} on ${new Date().toISOString().slice(0, 10)}.`, `由 Qualsmith ${APP_VERSION} 于 ${new Date().toISOString().slice(0, 10)} 导出。`) });
  if (several) blocks.push({ kind: 'note', text: L(lang, 'Overlapping passages of one code by several coders are shown once, with all of their text.', '几位编码者对同一个码的重叠段落只列一次，显示全部文字。') });
  for (const c of list) {
    const segs = retrieve(p, c, f, false);
    const code = p.codes.find((x) => x.id === c)!;
    const depth = codePath(p, c).split(' › ').length;
    // A theme without passages of its own is not empty
    const below = subcodes && !segs.length ? retrieve(p, c, f, true, 0).length : 0;
    blocks.push({ kind: depth > 1 ? 'h2' : 'h1', text: `${codePath(p, c)} (${below ? L(lang, `${below} in subcodes`, `子码中有 ${below}`) : segs.length})` });
    if (code.description) blocks.push({ kind: 'note', text: code.description });
    for (const s of segs) blocks.push({ kind: 'quote', text: `“${s.text.trim()}”`, source: `— ${where(p, s, s.doc)}${several ? ` · ${L(lang, 'coded by', '编码者：')}${lang === 'zh' ? '' : ' '}${s.coders.join(', ')}${s.differ ? L(lang, ' (different limits)', '（起止不同）') : ''}` : ''}${s.memo ? ` · ${L(lang, 'Memo', '备忘')}: ${oneLine(s.memo)}` : ''}` });
  }
  return writeDocx(blocks, lang);
}

/** The codebook: code, definition, counts. */
export function codebook(p: Project, lang: Lang, fmt: 'docx' | 'xlsx' | 'qdc'): Buffer {
  if (fmt === 'qdc') return Buffer.from(exportCodebook(p), 'utf8');
  const freq = new Map(frequencies(p).map((x) => [x.code, x]));
  const tree = codeTree(p);
  if (fmt === 'xlsx') {
    const rows: CellValue[][] = [[L(lang, 'Code', '码'), L(lang, 'Level', '层级'), L(lang, 'Parent', '上级码'), L(lang, 'Definition', '定义'), L(lang, 'Passages', '段落数'), L(lang, 'Documents', '文档数'), L(lang, 'Cases', '个案数'), L(lang, 'Passages incl. subcodes', '含子码段落数'), L(lang, 'Cases incl. subcodes', '含子码个案数'), L(lang, 'Colour', '颜色')]];
    for (const { code, depth } of tree) {
      const fq = freq.get(code.id)!;
      rows.push([code.name, depth + 1, code.parent ? codePath(p, code.parent) : '', code.description, fq.segments, fq.documents, fq.cases, fq.segmentsWithChildren, fq.casesWithChildren, code.color]);
    }
    return writeXlsx([{ name: L(lang, 'Codebook', '码本'), rows, widths: [30, 7, 30, 70, 10, 10, 10, 14, 14, 10] }]);
  }
  // Without cases the program counts documents, and says so
  const byCase = p.cases.length > 0;
  const rows = [[L(lang, 'Code', '码'), L(lang, 'Definition', '定义'), L(lang, 'Example', '例子'), L(lang, 'Passages', '段落数'), byCase ? L(lang, 'Cases', '个案数') : L(lang, 'Documents', '文档数')]];
  for (const { code, depth } of tree) {
    const fq = freq.get(code.id)!;
    // The shortest passage that still says something
    const ex = retrieve(p, code.id, {}, false, 0).filter((s) => s.text.length >= 25).sort((a, b) => a.text.length - b.text.length)[0];
    const quote = ex ? `“${oneLine(ex.text).slice(0, 220)}${ex.text.length > 220 ? '…' : ''}” (${where(p, ex, ex.doc)})` : '';
    rows.push([`${'    '.repeat(depth)}${code.name}`, code.description, quote, String(fq.segmentsWithChildren), String(byCase ? fq.casesWithChildren : fq.documentsWithChildren)]);
  }
  return writeDocx(
    [
      { kind: 'title', text: `${p.name}: ${L(lang, 'codebook', '码本')}` },
      { kind: 'note', text: L(lang, `${p.codes.length} ${p.codes.length === 1 ? 'code' : 'codes'}. Overlapping passages of one code count once.${p.codes.some((c) => c.parent) ? ' The numbers of a code include its subcodes.' : ''} Exported from Qualsmith ${APP_VERSION} on ${new Date().toISOString().slice(0, 10)}.`, `共 ${p.codes.length} 个码。同一个码的重叠段落只算一次。${p.codes.some((c) => c.parent) ? '上级码的数字包含子码。' : ''}由 Qualsmith ${APP_VERSION} 于 ${new Date().toISOString().slice(0, 10)} 导出。`) },
      { kind: 'table', rows, widths: [20, 34, 30, 9, 8] },
    ],
    lang,
  );
}

/** All memos to read: on the project, documents, codes, cases and passages. */
export function memosDocx(p: Project, lang: Lang): Buffer {
  const memos = p.memos.filter((m) => m.text.trim());
  const who = (id: string) => p.users.find((u) => u.id === id)?.name ?? '?';
  const blocks: Block[] = [
    { kind: 'title', text: `${p.name}: ${L(lang, 'memos', '备忘')}` },
    { kind: 'note', text: L(lang, `${memos.length} ${memos.length === 1 ? 'memo' : 'memos'}. Exported from Qualsmith ${APP_VERSION} on ${new Date().toISOString().slice(0, 10)}.`, `共 ${memos.length} 条备忘。由 Qualsmith ${APP_VERSION} 于 ${new Date().toISOString().slice(0, 10)} 导出。`) },
  ];
  const part = (title: string, l: typeof memos, head: (m: (typeof memos)[number]) => string, quote?: (m: (typeof memos)[number]) => Block | null) => {
    if (!l.length) return;
    blocks.push({ kind: 'h1', text: title });
    for (const m of l) {
      blocks.push({ kind: 'h2', text: [head(m), m.title].filter(Boolean).join(': ') || L(lang, 'Memo', '备忘') });
      const q = quote?.(m);
      if (q) blocks.push(q);
      blocks.push({ kind: 'p', text: m.text.trim() }, { kind: 'note', text: `${who(m.user)}, ${m.modified.slice(0, 10)}` });
    }
  };
  const on = (kind: string) => memos.filter((m) => m.target.kind === kind);
  const place = <T extends { id: string }>(l: T[], kind: string) => l.flatMap((x) => on(kind).filter((m) => m.target.id === x.id));
  part(L(lang, 'Project', '项目'), on('project'), () => '');
  part(L(lang, 'Documents', '文档'), place(p.documents, 'document'), (m) => p.documents.find((d) => d.id === m.target.id)!.name);
  part(L(lang, 'Codes', '码'), place(codeTree(p).map((x) => x.code), 'code'), (m) => codePath(p, m.target.id!));
  part(L(lang, 'Cases', '个案'), place(p.cases, 'case'), (m) => p.cases.find((c) => c.id === m.target.id)!.name);
  const coding = (m: (typeof memos)[number]) => p.codings.find((k) => k.id === m.target.id)!;
  part(
    L(lang, 'Passages', '段落'),
    place(p.codings, 'coding'),
    (m) => codePath(p, coding(m).code),
    (m) => {
      const s = retrieve(p, coding(m).code, { docs: [coding(m).doc], suggestions: true }, false, 0).find((x) => x.codings.includes(coding(m).id));
      return s ? { kind: 'quote', text: `“${s.text.trim()}”`, source: `— ${where(p, s, s.doc)}` } : null;
    },
  );
  return writeDocx(blocks, lang);
}

/** Analysis tables in one workbook: frequencies, co-occurrence, code × case, and (if there are two coders) agreement. */
export function analysisWorkbook(p: Project, lang: Lang, o: { coderA?: string; coderB?: string; docs?: string[]; attribute?: string } = {}): Buffer {
  const sheets: Sheet[] = [];
  const fr = frequencies(p);
  sheets.push({
    name: L(lang, 'Frequencies', '频次'),
    rows: [[L(lang, 'Code', '码'), L(lang, 'Passages', '段落数'), L(lang, 'Documents', '文档数'), L(lang, 'Cases', '个案数'), L(lang, 'Characters coded', '编码字数'), L(lang, 'Passages incl. subcodes', '含子码段落数'), L(lang, 'Cases incl. subcodes', '含子码个案数')], ...fr.map((x) => [x.path, x.segments, x.documents, x.cases, x.chars, x.segmentsWithChildren, x.casesWithChildren])],
    widths: [40, 10, 10, 10, 12, 14, 14],
  });
  const co = cooccurrence(p);
  sheets.push({ name: L(lang, 'Co-occurrence', '共现'), rows: [['', ...co.names], ...co.names.map((n, i) => [n, ...co.cells[i]])] });
  if (p.cases.length) {
    const m = matrix(p, undefined, 'case');
    sheets.push({ name: L(lang, 'Code x case', '码×个案'), rows: [[L(lang, 'Code', '码'), ...m.cols.map((c) => c.name)], ...m.rows.map((r, i) => [r.name, ...m.cells[i]])] });
  }
  if (o.attribute && p.variables.some((v) => v.id === o.attribute)) {
    const m = matrix(p, undefined, o.attribute);
    const v = p.variables.find((x) => x.id === o.attribute)!;
    sheets.push({
      name: `${L(lang, 'Code × ', '码 × ')}${v.name}`,
      rows: [[L(lang, `Code (cases with the code / cases)`, '码（有此码的个案数 / 个案数）'), ...m.cols.map((c, j) => `${c.name} (n = ${m.colSize[j]})`)], ...m.rows.map((r, i) => [r.name, ...m.casesWith[i]])],
    });
  }
  if (o.coderA && o.coderB) {
    const a = agreement(p, o.coderA, o.coderB, { docs: o.docs });
    const name = (u: string) => p.users.find((x) => x.id === u)?.name ?? '?';
    sheets.push({
      name: L(lang, 'Agreement', '一致性'),
      rows: [
        [L(lang, 'Code', '码'), 'kappa', L(lang, 'Interpretation', '解释'), L(lang, '% agreement', '一致百分比'), L(lang, `Both`, '两人都编'), `${L(lang, 'Only', '仅')} ${name(o.coderA)}`, `${L(lang, 'Only', '仅')} ${name(o.coderB)}`, L(lang, 'Neither', '两人都未编'), L(lang, 'Characters', '字符数')],
        ...a.perCode.map((c) => [c.path, c.pooled.kappa === null ? '' : Number(c.pooled.kappa.toFixed(4)), L(lang, kappaWord(c.pooled.kappa).en, kappaWord(c.pooled.kappa).zh), Number((c.pooled.agreement * 100).toFixed(2)), c.pooled.both, c.pooled.onlyA, c.pooled.onlyB, c.pooled.neither, c.pooled.units]),
        [L(lang, 'All codes (pooled kappa)', '所有码（合并 kappa）'), a.overall.kappa === null ? '' : Number(a.overall.kappa.toFixed(4)), L(lang, kappaWord(a.overall.kappa).en, kappaWord(a.overall.kappa).zh), Number((a.overall.agreement * 100).toFixed(2))],
      ],
      bold: [a.perCode.length + 1],
      widths: [36, 10, 16, 12, 12, 14, 14, 14, 12],
    });
  }
  return writeXlsx(sheets);
}

export function qdpx(p: Project): { data: Buffer; report: string[] } {
  const { files, report } = exportProject(p);
  return { data: zip(files.map((f) => ({ name: f.name, data: f.data }))), report };
}

export function auditCsv(p: Project): string {
  const name = (id: string) => p.users.find((u) => u.id === id)?.name ?? id;
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return '\uFEFF' + ['time,user,action,detail', ...p.log.map((l) => [l.at, q(name(l.user)), l.action, q(l.detail)].join(','))].join('\r\n') + '\r\n';
}

// ---------- One entry point for the interface and the MCP server ----------

export type ExportKind = 'words-xlsx' | 'memos-docx' | 'quotes-docx' | 'quotes-xlsx' | 'codebook-docx' | 'codebook-xlsx' | 'codebook-qdc' | 'analysis-xlsx' | 'qdpx' | 'ai-statement' | 'audit-csv' | 'project';
export const EXPORT_KINDS: ExportKind[] = ['words-xlsx', 'memos-docx', 'quotes-docx', 'quotes-xlsx', 'codebook-docx', 'codebook-xlsx', 'codebook-qdc', 'analysis-xlsx', 'qdpx', 'ai-statement', 'audit-csv', 'project'];

export function makeExport(
  p: Project,
  kind: ExportKind,
  o: { lang?: Lang; codes?: string[]; filter?: Filter; coderA?: string; coderB?: string; docs?: string[]; attribute?: string; subcodes?: boolean; withoutSpeaker?: string } = {},
): { fileName: string; data: Buffer | string; report?: string[] } {
  const lang = o.lang ?? 'en';
  const base = p.name;
  switch (kind) {
    case 'quotes-docx':
      return { fileName: `${base} ${L(lang, 'quotes', '引文')}.docx`, data: quotes(p, o.codes, o.filter ?? {}, lang, 'docx', o.subcodes !== false) };
    case 'quotes-xlsx':
      return { fileName: `${base} ${L(lang, 'quotes', '引文')}.xlsx`, data: quotes(p, o.codes, o.filter ?? {}, lang, 'xlsx', o.subcodes !== false) };
    case 'codebook-docx':
      return { fileName: `${base} ${L(lang, 'codebook', '码本')}.docx`, data: codebook(p, lang, 'docx') };
    case 'codebook-xlsx':
      return { fileName: `${base} ${L(lang, 'codebook', '码本')}.xlsx`, data: codebook(p, lang, 'xlsx') };
    case 'memos-docx':
      return { fileName: `${base} ${L(lang, 'memos', '备忘')}.docx`, data: memosDocx(p, lang) };
    case 'codebook-qdc':
      return { fileName: `${base} ${L(lang, 'codebook', '码本')}.qdc`, data: codebook(p, lang, 'qdc') };
    case 'analysis-xlsx':
      return { fileName: `${base} ${L(lang, 'analysis', '分析')}.xlsx`, data: analysisWorkbook(p, lang, o) };
    case 'words-xlsx': {
      const w = wordFrequency(p, { code: o.codes?.[0], withoutSpeaker: o.withoutSpeaker, top: 1000 });
      return { fileName: `${base} ${L(lang, 'word frequency', '词频')}.xlsx`, data: writeXlsx([{ name: L(lang, 'Words', '词频'), rows: [[L(lang, 'Word', '词'), L(lang, 'Count', '次数'), L(lang, 'Documents', '文档数')], ...w.map((x) => [x.word, x.count, x.docs])], widths: [28, 10, 12] }]) };
    }
    case 'qdpx': {
      const r = qdpx(p);
      return { fileName: `${base}.qdpx`, data: r.data, report: r.report };
    }
    case 'ai-statement':
      return { fileName: `${base} ${L(lang, 'AI use statement', 'AI 使用声明')}.txt`, data: aiStatement(p, lang) + '\n' };
    case 'audit-csv':
      return { fileName: `${base} ${L(lang, 'audit log', '审计日志')}.csv`, data: auditCsv(p) };
    case 'project':
      return { fileName: `${base}.qualsmith`, data: JSON.stringify(p, null, 1) };
  }
}
