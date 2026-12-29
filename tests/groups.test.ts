// Focus groups: who speaks, whose passage it is, one counting rule, and what depends on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyChange, emptyProject, parseProject, type Change, type Project } from '../core/model.ts';
import * as ops from '../core/ops.ts';
import * as A from '../core/analysis.ts';
import { casesIn, speakers, speakersIn, turnsOf } from '../core/speakers.ts';
import { exportProject, importProject } from '../core/refi.ts';
import { codebook, quotes } from '../app/exporters.ts';
import { ZipReader } from '../app/zip.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const GROUP = `Focus group 1 – Night shift
Date: 14 October. Moderator: MOD.

[00:00:12] MOD: Thanks for staying. What changed?
[00:00:31] Leo: The first month was chaos. Nobody could tell me why.
[00:00:58] Farida: For me it was good. My rule is: ask early.
[laughter]
[00:01:22] Gus: Four times "declined by system". Who is the system?
[00:01:45] Wen: A person has to explain.
[00:02:10] MOD: Anything else?
[00:02:18] Leo: I take a screenshot.
[00:02:40] Farida: Everybody takes screenshots.
[00:03:00] Gus: He shrugs.`;
const ap = (p: Project, c: Change) => applyChange(p, c).project;
function setup() {
  let p = emptyProject('Shifts', 'Mara');
  p = ap(p, ops.addDocument(p, 'I1 Ines.txt', 'Interviewer: How is it?\nInes: I lead the team. Nobody explains it to me.\nInterviewer: Why?\nInes: No idea.').change);
  p = ap(p, ops.addDocument(p, 'FG1.txt', GROUP).change);
  const r = ops.casesFromTable(p, ['Name', 'Role'], [['Ines', 'Lead'], ['Leo', 'Packer'], ['Farida', 'Packer'], ['Gus', 'Driver'], ['Wen', 'Packer']]);
  assert.deepEqual(r.withoutDocument, []);
  p = ap(p, r.change);
  const c = ops.addCode(p, { name: 'Explanation', user: p.users[0].id });
  p = ap(p, c.change);
  const code = (q: Project, doc: number, s: string, id = c.code.id, user = q.users[0].id) => {
    const d = q.documents[doc];
    const i = d.text.indexOf(s);
    assert.ok(i >= 0, s);
    return ap(q, ops.codeSpan(q, { doc: d.id, start: i, end: i + s.length, code: id, user }).change);
  };
  return { p, code, c: c.code };
}

test('speaker labels: time stamps, own lines, single turns; headers and sentences are not speakers', () => {
  const { p } = setup();
  assert.deepEqual(speakers(p, p.documents[1].id).map((x) => x.name).sort(), ['Farida', 'Gus', 'Leo', 'MOD', 'Wen']);
  const t = turnsOf(p, p.documents[1].id);
  assert.equal(GROUP.slice(t[1].text, t[1].end).trim(), 'The first month was chaos. Nobody could tell me why.');
  assert.match(GROUP.slice(t[2].text, t[2].end), /\[laughter\]/);
  const names = (text: string) => { let q = emptyProject('x'); q = ap(q, ops.addDocument(q, 'a', text).change); return speakers(q).map((x) => x.name).sort(); };
  // Markdown bold, as many transcription services write it
  assert.deepEqual(names('**Mia:** hello\n**I:** hi\n**Mia:** ok\n**I:** good'), ['I', 'Mia']);
  assert.deepEqual(names('**小林**：你好\n**[00:03] 主持人:** 好\n**小林**：嗯\n**[00:09] 主持人:** 好'), ['主持人', '小林']);
  assert.deepEqual(names('Anna Berg   0:12\nHello there.\nTom   0:20\nHi.\nAnna Berg   0:31\nWell.'), ['Anna Berg', 'Tom']);
  assert.deepEqual(names('主持人：大家好。\n小林：我先说。\n主持人：请。\n老周（00:12）：我也说。'), ['主持人', '小林', '老周']);
  assert.deepEqual(names('Leo (00:12): Yes.\nMia (00:15): No.\nLeo (00:20): Why?'), ['Leo', 'Mia']);
  assert.deepEqual(names('I made a list: eggs.\nThen I left. She said: no.'), []);
});

test('in a focus group a passage belongs to the person who speaks', () => {
  let { p, code, c } = setup();
  p = code(p, 0, 'Nobody explains it to me');
  p = code(p, 1, 'A person has to explain');
  p = code(p, 1, 'Who is the system?');
  p = code(p, 1, 'Anything else?');
  const fg = p.documents[1].id;
  const segs = A.retrieve(p, c.id);
  assert.deepEqual(segs.map((s) => s.caseName), ['Ines', 'Gus', 'Wen', null]);
  const f = A.frequencies(p)[0];
  assert.deepEqual([f.segments, f.cases, f.documents], [4, 3, 2], 'the moderator is not a case');
  const role = p.variables[0].id;
  const m = A.matrix(p, undefined, role);
  assert.deepEqual(Object.fromEntries(m.cols.map((x, j) => [x.name, m.casesWith[0][j]])), { Driver: 1, Lead: 1, Packer: 1 });
  assert.equal(A.retrieve(p, c.id, { attributes: { [role]: ['Driver'] } }).length, 1);
  assert.equal(A.retrieve(p, c.id, { cases: [p.cases.find((x) => x.name === 'Wen')!.id] })[0].text, 'A person has to explain');
  // A passage across two turns counts for both
  p = code(p, 1, 'Who is the system?\n[00:01:45] Wen: A person has to explain');
  assert.equal(A.frequencies(p)[0].cases, 3);
  assert.equal(A.retrieve(p, c.id)[1].caseName, 'Gus, Wen');
  assert.deepEqual(speakersIn(p, fg, 0, 20), []);
  const word = new ZipReader(quotes(p, undefined, {}, 'en', 'docx'), 'x').text('word/document.xml')!;
  assert.match(word, /— Gus, Wen, FG1\.txt, ¶/);
  assert.match(word, /— MOD, FG1\.txt, ¶/);
  assert.match(new ZipReader(codebook(p, 'en', 'docx'), 'x').text('word/document.xml')!, /“[^<]+” \([^<]+, ¶\d+\)/);
  // Words: labels with time stamps are not words, and one speaker can be left out
  assert.ok(!A.wordFrequency(p).some((w) => ['leo', 'farida', 'gus', 'wen'].includes(w.word)));
  assert.ok(!A.wordFrequency(p, { withoutSpeaker: 'Wen' }).some((w) => w.word === 'explain'));
  // Taking a speaker away, giving it to another case, deleting the document
  const wen = p.cases.find((x) => x.name === 'Wen')!;
  let q = ap(p, ops.assignSpeaker(p, fg, 'Wen', null));
  assert.equal(q.cases.find((x) => x.id === wen.id)!.speakers.length, 0);
  q = ap(p, ops.assignSpeaker(p, fg, 'Wen', { name: 'leo' }));
  assert.equal(q.cases.find((x) => x.name === 'Leo')!.speakers.length, 2);
  assert.equal(q.cases.find((x) => x.id === wen.id)!.speakers.length, 0);
  assert.throws(() => ops.assignSpeaker(p, fg, 'Nobody', { name: 'x' }), /No speaker/);
  const gone = applyChange(p, ops.removeDocuments(p, [p.documents[0].id]));
  const back = applyChange(gone.project, gone.inverse).project;
  assert.deepEqual(back.documents.map((d) => d.name), p.documents.map((d) => d.name), 'undo puts a document back in its place');
  assert.deepEqual(back.cases, p.cases);
  assert.ok(ap(p, ops.removeDocuments(p, [fg])).cases.every((x) => !x.speakers.length));
});

test('one counting rule: lists, tables and exports give the same number with two coders', () => {
  let { p, code, c } = setup();
  const u = ops.ensureUser(p, 'Jonas', 'human');
  p = ap(p, u.change);
  const sub = ops.addCode(p, { name: 'Sub', parent: c.id, user: p.users[0].id });
  p = ap(p, sub.change);
  p = code(p, 1, 'A person has to explain');
  p = code(p, 1, 'has to explain', c.id, u.user.id);
  p = code(p, 1, 'A person has', sub.code.id);
  p = code(p, 0, 'No idea', c.id, u.user.id);
  const f = A.frequencies(p).find((x) => x.code === c.id)!;
  assert.equal(f.segments, 2);
  assert.equal(f.segmentsWithChildren, 3);
  assert.equal(A.retrieve(p, c.id, {}, false).length, f.segments);
  assert.equal(A.retrieve(p, c.id, {}, true).length, f.segmentsWithChildren);
  const s = A.retrieve(p, c.id, {}, false)[1];
  assert.deepEqual([s.text, s.coders, s.differ, s.codings.length], ['A person has to explain', ['Mara', 'Jonas'], true, 2]);
  assert.match(new ZipReader(quotes(p, undefined, {}, 'en', 'docx'), 'x').text('word/document.xml')!, /coded by Mara, Jonas/);
  assert.equal(A.frequencies(p, { users: [u.user.id] }).find((x) => x.code === c.id)!.segments, 2);
});

test('REFI-QDA carries the speakers of a group as selections of their cases', (t) => {
  let { p, code } = setup();
  p = code(p, 1, 'A person has to explain');
  const { files } = exportProject(p);
  const src = new Map(files.slice(1).map((f) => [f.name.replace(/^sources\//, ''), f.data]));
  const { project: q, report } = importProject(files[0].data, (n) => src.get(n));
  parseProject(q);
  assert.deepEqual(report, []);
  assert.deepEqual(q.cases.map((c) => [c.name, c.docs.length, c.speakers.map((s) => s.name)]), p.cases.map((c) => [c.name, c.docs.length, c.speakers.map((s) => s.name)]));
  assert.equal(casesIn(q, q.codings[0].doc, q.codings[0].start, q.codings[0].end)[0].name, 'Wen');
  const dir = mkdtempSync(join(tmpdir(), 'qs-group-'));
  try {
    writeFileSync(join(dir, 'p.qde'), files[0].data);
    execFileSync('xmllint', ['--noout', '--schema', join(HERE, 'fixtures/refi/Project.xsd'), join(dir, 'p.qde')], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e: any) {
    if (e.code === 'ENOENT') return t.skip('xmllint is not installed');
    assert.fail(String(e.stderr || e.message));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('text search with context, and changing the limits of a passage', () => {
  let { p, code, c } = setup();
  p = code(p, 1, 'A person has to explain');
  const s = A.searchText(p, 'screenshot');
  assert.deepEqual([s.total, s.docs, s.hits[0].caseName], [2, 1, 'Leo']);
  assert.equal(A.searchText(p, 'screenshot', { wholeWords: true }).total, 1);
  assert.deepEqual(A.searchText(p, 'person  HAS').hits[0].codes, [c.id]);
  assert.equal(A.searchText(p, 'a.b(').total, 0);
  const k = p.codings[0];
  const i = GROUP.indexOf('has to explain');
  let q = ap(p, ops.resizeCoding(p, k.id, i, i + 14));
  assert.deepEqual([q.codings[0].id, q.codings[0].start, q.codings[0].end], [k.id, i, i + 14]);
  assert.throws(() => ops.resizeCoding(p, k.id, 0, 5), /does not touch/);
});

test('sharing a group out among its speakers takes the document from the one case that had it', () => {
  let p = emptyProject('x', 'M');
  p = ap(p, ops.addDocument(p, 'FG1.txt', GROUP).change);
  const d = p.documents[0].id;
  p = ap(p, ops.upsertCase(p, { name: 'Leo', docs: [d] }).change);
  assert.deepEqual(ops.groupDocuments(p)[0].people, ['Leo', 'Farida', 'Gus', 'Wen']);
  const r = applyChange(p, ops.casesForSpeakers(p, d, ops.groupDocuments(p)[0].free));
  assert.deepEqual(r.project.cases.map((c) => [c.name, c.docs.length, c.speakers.length]), [['Leo', 0, 1], ['Farida', 0, 1], ['Gus', 0, 1], ['Wen', 0, 1]]);
  assert.deepEqual(applyChange(r.project, r.inverse).project.cases, p.cases);
});
