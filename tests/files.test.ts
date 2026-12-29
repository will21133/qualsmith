// File formats: document import (txt in several encodings, docx, odt, rtf, pdf), attribute tables,
// Word and Excel exports, REFI-QDA projects from other software.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { documentText, decodeText, docxText, rtfText, xlsxRows, parseDelimited, tableRows } from '../app/importers.ts';
import { writeDocx, writeXlsx, makeExport } from '../app/exporters.ts';
import { zip, ZipReader } from '../app/zip.ts';
import { importFile } from '../app/server.ts';
import { aboutFile, codePath, applyChange, emptyProject } from '../core/model.ts';
import { exportProject } from '../core/refi.ts';
import * as ops from '../core/ops.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

test('text files: UTF-8 with and without BOM, UTF-16, GB18030, Windows-1252', () => {
  assert.equal(decodeText(Buffer.from('\uFEFFhello 你好', 'utf8')), 'hello 你好');
  assert.equal(decodeText(Buffer.from([0xff, 0xfe, ...Buffer.from('héllo', 'utf16le')])), 'héllo');
  // "你好，老师" in GB18030 (GBK)
  assert.equal(decodeText(Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xc0, 0xcf, 0xca, 0xa6])), '你好，老师');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café');
});

test('Word: paragraphs, tabs, line breaks, tables; tracked deletions left out', async () => {
  const doc = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>Interviewer:</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve">How was it?</w:t></w:r></w:p>
<w:p><w:r><w:t>It was </w:t></w:r><w:del><w:r><w:delText>bad</w:delText></w:r></w:del><w:r><w:t>fine,</w:t><w:br/><w:t>mostly.</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Age</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>34</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>老师 &amp; 学生</w:t></w:r></w:p></w:body></w:document>`;
  const buf = zip([{ name: 'word/document.xml', data: doc }, { name: '[Content_Types].xml', data: '<Types/>' }]);
  assert.equal(docxText(buf), 'Interviewer:\tHow was it?\nIt was fine,\nmostly.\nAge\t34\n老师 & 学生');
  // A file we wrote ourselves reads back
  const ours = writeDocx([{ kind: 'title', text: 'T' }, { kind: 'quote', text: '“Quote”', source: '— P01' }, { kind: 'table', rows: [['a', 'b']] }], 'en');
  assert.equal((await documentText('x.docx', ours)).text, 'T\n“Quote”\n— P01\na\tb\n');
});

test('OpenDocument text keeps mixed text in order', async () => {
  const content = `<?xml version="1.0"?><office:document-content xmlns:office="o" xmlns:text="t"><office:body><office:text>
<text:h>Title</text:h><text:p>Hello <text:span>big</text:span> world<text:tab/>end<text:s text:c="2"/>.</text:p></office:text></office:body></office:document-content>`;
  const buf = zip([{ name: 'content.xml', data: content }]);
  assert.equal((await documentText('a.odt', buf)).text, 'Title\nHello big world\tend  .');
});

test('RTF: control words removed, unicode and code page characters decoded', () => {
  const B = '\\';
  const U = (n: number) => `${B}u${n}?`;
  const rtf = `{${B}rtf1${B}ansi${B}deff0{${B}fonttbl{${B}f0 Times;}}{${B}colortbl;${B}red0${B}green0${B}blue0;}${B}f0 Caf${B}'e9 ${B}b bold${B}b0${B}par Second line ${U(8220)}quoted${U(8221)}${B}par{${B}*${B}generator X;}${U(20320)}${U(22909)}}`;
  assert.equal(rtfText(rtf), 'Café bold\nSecond line “quoted”\n你好');
});

test('RTF as TextEdit on the Mac writes it: a backslash at the end of a line is a paragraph', () => {
  assert.equal(rtfText('{\\rtf1\\ansi\\ansicpg1252\\cocoartf2822\n{\\fonttbl\\f0\\fswiss Helvetica;}\n\\f0\\fs24 I: How was it?\\\nMia: Fine.\\\n\\\nI: \\uc0\\u20320 \\u22909 }'), 'I: How was it?\nMia: Fine.\n\nI: 你好');
  assert.equal(rtfText('{\\rtf1 a\\\r\nb\\\rc}'), 'a\nb\nc');
  // Bytes in the code page the file names
  assert.equal(rtfText("{\\rtf1\\ansi\\ansicpg936 \\'c4\\'e3\\'ba\\'c3}"), '你好');
});

test('European files are not taken for Chinese, however short', () => {
  for (const s of ['Müller: schön', 'Zoë', 'pää', 'Tämä on hyvää', 'Größe für Übergänge', 'señor, ¿qué?', 'François: déjà vu', 'smörgåsbord på ön']) assert.equal(decodeText(Buffer.from(s, 'latin1')), s);
  assert.equal(decodeText(Buffer.from([0x49, 0x92, 0x6d, 0x20, 0x93, 0x6f, 0x6b, 0x94])), 'I’m “ok”');
  // 访谈者：你好 / Mia：好的 / 怡
  assert.equal(decodeText(Buffer.from('b7c3ccb8d5dfa3bac4e3bac3', 'hex')), '访谈者：你好');
  assert.equal(decodeText(Buffer.from('4d6961a3babac3b5c4', 'hex')), 'Mia：好的');
  assert.equal(decodeText(Buffer.from('e2f9', 'hex')), '怡');
});

test('Word: text boxes once, moved text only at its new place', () => {
  const r = (t: string) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const p = (x: string) => `<w:p>${x}</w:p>`;
  const box = (x: string) => `<w:txbxContent>${x}</w:txbxContent>`;
  const read = (body: string) => docxText(zip([{ name: 'word/document.xml', data: `<?xml version="1.0"?><w:document xmlns:w="w" xmlns:mc="mc" xmlns:v="v"><w:body>${body}</w:body></w:document>` }]));
  const both = (a: string, b: string) => `<w:r><mc:AlternateContent><mc:Choice>${a}</mc:Choice><mc:Fallback><w:pict>${b}</w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
  assert.equal(read(p(r('Before') + both(box(p(r('Box')) + p(r('second line'))), box(p(r('Box'))))) + p(r('After'))), 'Before\nBox\nsecond line\nAfter');
  assert.equal(read(p(both('<w:drawing/>', box(p(r('Old only')))))), 'Old only');
  assert.equal(read(p(both(box(p(r('Alone'))), ''))), 'Alone');
  assert.equal(read(p(`<w:moveFrom>${r('moved')}</w:moveFrom>${r('stays')}`) + p(`<w:moveTo>${r('moved')}</w:moveTo>`)), 'stays\nmoved');
  assert.equal(read(p(r('a')) + p(`<w:pPr><w:rPr><w:moveFrom/></w:rPr></w:pPr><w:moveFrom>${r('gone')}</w:moveFrom>`) + p('') + p(r('b'))), 'a\n\nb');
});

test('messages about damaged files name the file and are in one language', async () => {
  assert.equal(aboutFile('a.docx', 'It is damaged.'), 'a.docx: It is damaged.');
  assert.equal(aboutFile('a.pdf', '“a.pdf”没有文字层。'), '“a.pdf”没有文字层。');
  await assert.rejects(() => documentText('a.docx', Buffer.from('PKnonsense')), (e: any) => /Word document/.test(e.message) && /Word 文档/.test(e.zh) && !/document/.test(e.zh));
});

/** A small valid PDF with one line of text per page. */
function makePdf(lines: string[]): Buffer {
  const objs: string[] = [];
  const pages = lines.map((_, i) => 4 + i * 2);
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${pages.map((p) => `${p} 0 R`).join(' ')}] /Count ${lines.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  lines.forEach((line, i) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${line}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('PDF: text layer extracted page by page; a scan without text gives clear advice', async () => {
  const r = await documentText('interview.pdf', makePdf(['First page text', 'Second page text']));
  assert.equal(r.text, 'First page text\n\nSecond page text');
  assert.ok(r.note);
  await assert.rejects(() => documentText('scan.pdf', makePdf([''])), /no text layer.*OCR/);
  await assert.rejects(() => documentText('old.doc', Buffer.from('x')), /\.docx/);
});

test('attribute tables: CSV with quotes, Excel', () => {
  assert.deepEqual(parseDelimited('Case;Gender;Note\nP01;F;"a; b"\nP02;M;"say ""hi"""\n'), [
    ['Case', 'Gender', 'Note'],
    ['P01', 'F', 'a; b'],
    ['P02', 'M', 'say "hi"'],
  ]);
  const x = writeXlsx([{ name: 'Cases', rows: [['Case', 'Age'], ['P01', 34], ['P02', '老师']] }]);
  assert.deepEqual(xlsxRows(x), [
    ['Case', 'Age'],
    ['P01', '34'],
    ['P02', '老师'],
  ]);
  assert.deepEqual(tableRows('a.csv', Buffer.from('a,b\n1,2')), [
    ['a', 'b'],
    ['1', '2'],
  ]);
});

test('a real MAXQDA 2020 project imports with its code tree and coded passages', () => {
  const f = join(HERE, 'fixtures/refi/maxqda2020-sdg-efl.qdpx');
  const { project: p, report } = importFile(f, readFileSync(f), 'Me');
  assert.equal(p.documents.length, 10);
  assert.equal(p.codes.length, 91);
  assert.equal(p.codings.length, 751);
  assert.deepEqual(report, []);
  // Every coded passage is inside its document and starts and ends on text
  for (const k of p.codings) {
    const t = p.documents.find((d) => d.id === k.doc)!.text;
    assert.ok(k.end <= t.length && t.slice(k.start, k.end).trim().length > 0);
  }
  const k = p.codings.find((x) => p.documents.find((d) => d.id === x.doc)!.text.slice(x.start, x.end).startsWith('I think we have been using some of the SDGs'));
  assert.ok(k, 'known quote');
  assert.match(codePath(p, k!.code), /^3B\. what have you read\/heard of about any of the SDG/);
  // And it exports again
  const { files } = exportProject(p);
  assert.equal(files.length, 11);
});

test('qdpx: our own export opens again with the same coded text', () => {
  let p = emptyProject('Round trip', 'Ana');
  const d = ops.addDocument(p, 'P01.txt', 'Emoji 😀 first.\r\nSecond line with 老师.');
  p = applyChange(p, d.change).project;
  const c = ops.addCode(p, { name: 'Teacher', user: p.users[0].id });
  p = applyChange(p, c.change).project;
  const t = p.documents[0].text;
  p = applyChange(p, ops.codeSpan(p, { doc: d.doc.id, start: t.indexOf('老师'), end: t.indexOf('老师') + 2, code: c.code.id, user: p.users[0].id }).change).project;
  const r = makeExport(p, 'qdpx');
  const z = new ZipReader(r.data as Buffer);
  assert.ok(z.find('project.qde'));
  assert.ok([...z.entries.keys()].some((k) => k.startsWith('sources/') && k.endsWith('.txt')));
  const back = importFile('x.qdpx', r.data as Buffer, 'Me').project;
  const k = back.codings[0];
  assert.equal(back.documents[0].text.slice(k.start, k.end), '老师');
});

test('exports: Word and Excel files are valid zips with the expected parts', () => {
  let p = emptyProject('Exports', 'Ana');
  const d = ops.addDocument(p, 'P01.txt', 'She helped me a lot.\nToo much homework.');
  p = applyChange(p, d.change).project;
  const c = ops.addCode(p, { name: 'Support', description: 'Help from others', user: p.users[0].id });
  p = applyChange(p, c.change).project;
  p = applyChange(p, ops.codeSpan(p, { doc: d.doc.id, start: 0, end: 20, code: c.code.id, user: p.users[0].id }).change).project;
  for (const kind of ['quotes-docx', 'codebook-docx'] as const) {
    const r = makeExport(p, kind, { lang: 'zh' });
    const z = new ZipReader(r.data as Buffer);
    assert.match(z.text('word/document.xml')!, /She helped me a lot/.source === '' ? /x/ : kind === 'quotes-docx' ? /She helped me a lot/ : /Help from others/);
  }
  for (const kind of ['quotes-xlsx', 'codebook-xlsx', 'analysis-xlsx'] as const) {
    const r = makeExport(p, kind);
    const rows = xlsxRows(r.data as Buffer);
    assert.ok(rows.length >= 2, kind);
  }
  assert.match(String(makeExport(p, 'ai-statement').data), /No AI assistant/);
});
