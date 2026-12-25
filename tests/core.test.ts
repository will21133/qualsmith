import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyProject, applyChange, mergeChanges, parseProject, codePath, type Project, type Change } from '../core/model.ts';
import * as ops from '../core/ops.ts';
import * as A from '../core/analysis.ts';
import { exportProject, importProject, positionMap, exportCodebook } from '../core/refi.ts';
import { paragraphs, paragraphAt } from '../core/paragraphs.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Apply a change and return the new project. */
const ap = (p: Project, ch: Change) => applyChange(p, ch).project;

function sample() {
  let p = emptyProject('Study', 'Ana');
  const ana = p.users[0];
  const d1 = ops.addDocument(p, 'P01.txt', 'I: How did your teachers help?\n\nP: My teacher stayed after class every week. She really cared about us.\r\nP: The workload was too much 😩 sometimes.');
  p = ap(p, d1.change);
  const d2 = ops.addDocument(p, 'P02.txt', '我觉得老师很支持我们。\n但是作业太多了，压力很大。');
  p = ap(p, d2.change);
  const support = ops.addCode(p, { name: 'Teacher support', description: 'Help from teachers.', user: ana.id });
  p = ap(p, support.change);
  const emo = ops.addCode(p, { name: 'Emotional', parent: support.code.id, user: ana.id });
  p = ap(p, emo.change);
  const load = ops.addCode(p, { name: 'Workload', user: ana.id });
  p = ap(p, load.change);
  return { p, ana, d1: d1.doc, d2: d2.doc, support: support.code, emo: emo.code, load: load.code };
}

test('documents are normalised: LF line endings, no trailing spaces', () => {
  const { p, d1 } = sample();
  const d = p.documents.find((x) => x.id === d1.id)!;
  assert.ok(!d.text.includes('\r'));
  assert.equal(paragraphs(d.text).length, 3);
  assert.equal(paragraphAt(paragraphs(d.text), d.text.indexOf('workload')), 3);
});

test('changes undo exactly, and merged changes equal applying both', () => {
  const { p, d1, support } = sample();
  const text = p.documents.find((x) => x.id === d1.id)!.text;
  const s = text.indexOf('My teacher');
  const r = ops.codeSpan(p, { doc: d1.id, start: s, end: s + 40, code: support.id, user: p.users[0].id });
  const { project: p2, inverse } = applyChange(p, r.change);
  assert.equal(p2.codings.length, 1);
  const back = ap(p2, inverse);
  assert.deepEqual(back.codings, p.codings);
  // delete a code with subcodes and codings, then undo
  const del = ops.deleteCode(p2, support.id);
  const { project: p3, inverse: inv3 } = applyChange(p2, del);
  assert.equal(p3.codes.find((c) => c.name === 'Emotional')!.parent, null);
  assert.equal(p3.codings.length, 0);
  const p4 = ap(p3, inv3);
  assert.deepEqual(new Set(p4.codes.map((c) => JSON.stringify(c))), new Set(p2.codes.map((c) => JSON.stringify(c))));
  assert.equal(p4.codings.length, 1);
  const m = mergeChanges(r.change, del);
  assert.deepEqual(ap(p, m).codes.map((c) => c.id).sort(), p3.codes.map((c) => c.id).sort());
});

test('coding the same code twice by one coder extends the coding; uncoding cuts it', () => {
  const { p, d1, support, ana } = sample();
  const text = p.documents.find((x) => x.id === d1.id)!.text;
  const s = text.indexOf('My teacher');
  let q = ap(p, ops.codeSpan(p, { doc: d1.id, start: s, end: s + 20, code: support.id, user: ana.id }).change);
  q = ap(q, ops.codeSpan(q, { doc: d1.id, start: s + 10, end: s + 45, code: support.id, user: ana.id }).change);
  assert.equal(q.codings.length, 1);
  assert.deepEqual([q.codings[0].start, q.codings[0].end], [s, s + 45]);
  // White space at the edges is trimmed
  const r = ops.codeSpan(q, { doc: d1.id, start: s - 1, end: s + 2, code: ana.id === '' ? '' : q.codes[2].id, user: ana.id });
  assert.equal(r.coding.start, s);
  q = ap(q, ops.uncodeSpan(q, { doc: d1.id, start: s + 15, end: s + 25, code: support.id }));
  assert.deepEqual(
    q.codings.filter((k) => k.code === support.id).map((k) => [k.start, k.end]).sort((a, b) => a[0] - b[0]),
    [
      [s, s + 15],
      [s + 25, s + 45],
    ],
  );
});

test('codes: no cycles, no duplicate siblings, merge keeps codings and descriptions', () => {
  const { p, support, emo, load, d1, ana } = sample();
  assert.throws(() => ops.updateCode(p, support.id, { parent: emo.id }), /under itself/);
  assert.throws(() => ops.addCode(p, { name: 'teacher SUPPORT', user: ana.id }), /already a code/);
  const t = p.documents.find((x) => x.id === d1.id)!.text;
  let q = ap(p, ops.codeSpan(p, { doc: d1.id, start: t.indexOf('workload'), end: t.indexOf('workload') + 8, code: load.id, user: ana.id }).change);
  q = ap(q, ops.mergeCodes(q, load.id, support.id));
  assert.ok(!q.codes.some((c) => c.id === load.id));
  assert.equal(q.codings[0].code, support.id);
  assert.equal(codePath(q, emo.id), 'Teacher support › Emotional');
});

test('quotes are found despite different white space, quotation marks and line breaks', () => {
  const text = 'She said “it’s fine”\nbut   it was not.\nIt’s fine.';
  assert.deepEqual(ops.findQuote(text, `"it's fine" but it was not`).length, 1);
  assert.equal(ops.findQuote(text, "it's fine").length, 2);
  assert.equal(ops.findQuote(text, 'nothing like this').length, 0);
  const [s, e] = ops.findQuote(text, 'but it was not.')[0];
  assert.equal(text.slice(s, e), 'but   it was not.');
});

test('AI suggestions: quotes must match, ambiguity is reported, review confirms', () => {
  const { p, ana } = sample();
  const ai = ops.ensureUser(p, 'Claude', 'ai');
  let q = ap(p, ai.change);
  const r = ops.suggestCodings(
    q,
    [
      { document: 'P01', quote: 'My teacher stayed after class every week.', code: 'Teacher support', rationale: 'Extra time from a teacher.' },
      { document: 'P01.txt', quote: 'not in the text', code: 'Workload', rationale: 'x' },
      { document: 'P01.txt', quote: 'P:', code: 'Workload', rationale: 'x' },
      { document: 'P02.txt', quote: '作业太多了', code: 'Workload', rationale: 'Too much homework.' },
      { document: 'P02.txt', quote: '压力很大', code: 'Stress › Academic', rationale: 'Pressure.' },
    ],
    ai.user,
    false,
  );
  assert.deepEqual(
    r.results.map((x) => x.ok),
    [true, false, false, true, false],
  );
  assert.match(r.results[1].error!, /not found/);
  assert.match(r.results[2].error!, /occurs 2 times/);
  assert.match(r.results[4].error!, /No code/);
  q = ap(q, r.change);
  assert.equal(q.codings.filter((k) => k.status === 'suggested').length, 2);
  // Suggestions are not counted until accepted
  assert.equal(A.frequencies(q).find((f) => f.path === 'Workload')!.segments, 0);
  q = ap(q, ops.reviewSuggestions(q, [r.results[3].id!], 'accept', ana, 'in Qualsmith'));
  assert.equal(A.frequencies(q).find((f) => f.path === 'Workload')!.segments, 1);
  assert.ok(q.log.some((l) => l.action === 'accept-suggestions'));
  // Creating codes on the fly when asked
  const r2 = ops.suggestCodings(q, [{ document: 'P02.txt', quote: '压力很大', code: 'Stress › Academic', rationale: 'Pressure.' }], ai.user, true);
  q = ap(q, r2.change);
  assert.equal(codePath(q, q.codings.find((k) => k.id === r2.results[0].id)!.code), 'Stress › Academic');
});

test("Cohen's kappa on characters matches NVivo's worked example", () => {
  // 1000 characters; both coded 50, only A 100, only B 150, neither 700 → 75 % agreement, K = 40/290 ≈ 0.138
  const c = A.kappaCell(1000, [[0, 150]], [[100, 300]]);
  assert.equal(c.both, 50);
  assert.equal(c.onlyA, 100);
  assert.equal(c.onlyB, 150);
  assert.equal(c.neither, 700);
  assert.equal(c.agreement, 0.75);
  assert.ok(Math.abs(c.kappa! - 40 / 290) < 1e-12);
  // Overlapping codings of one coder count once
  assert.equal(A.kappaCell(100, [[0, 10], [5, 20]], [[0, 20]]).kappa, 1);
  // Nobody coded anything: undefined
  assert.equal(A.kappaCell(100, [], []).kappa, null);
});

test('agreement per code equals kappa computed character by character', () => {
  const { p, d1, d2, support, load } = sample();
  const b = ops.ensureUser(p, 'Ben', 'human');
  let q = ap(p, b.change);
  const ana = q.users[0].id;
  const rnd = (() => {
    let s = 7;
    return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  })();
  for (const d of [d1, d2])
    for (const u of [ana, b.user.id])
      for (const c of [support.id, load.id])
        for (let k = 0; k < 3; k++) {
          const len = q.documents.find((x) => x.id === d.id)!.text.length;
          const s = Math.floor(rnd() * (len - 5));
          const e = Math.min(len, s + 2 + Math.floor(rnd() * 30));
          try {
            q = ap(q, ops.codeSpan(q, { doc: d.id, start: s, end: e, code: c, user: u }).change);
          } catch {
            /* white space only */
          }
        }
  const r = A.agreement(q, ana, b.user.id);
  for (const pc of r.perCode) {
    let n11 = 0;
    let n10 = 0;
    let n01 = 0;
    let n00 = 0;
    for (const d of q.documents) {
      const has = (u: string, i: number) => q.codings.some((k) => k.doc === d.id && k.user === u && k.code === pc.code && k.start <= i && i < k.end);
      for (let i = 0; i < d.text.length; i++) {
        const x = has(ana, i);
        const y = has(b.user.id, i);
        if (x && y) n11++;
        else if (x) n10++;
        else if (y) n01++;
        else n00++;
      }
    }
    const n = n11 + n10 + n01 + n00;
    const po = (n11 + n00) / n;
    const pe = ((n11 + n10) / n) * ((n11 + n01) / n) + ((n00 + n01) / n) * ((n00 + n10) / n);
    assert.ok(Math.abs(pc.pooled.kappa! - (po - pe) / (1 - pe)) < 1e-12, pc.path);
  }
});

test('frequencies count cases, and the matrix splits by attribute', () => {
  const { p, d1, d2, support, ana } = sample();
  let q = p;
  for (const d of [d1, d2]) {
    const t = q.documents.find((x) => x.id === d.id)!.text;
    q = ap(q, ops.codeSpan(q, { doc: d.id, start: 0, end: Math.min(10, t.length), code: support.id, user: ana.id }).change);
  }
  q = ap(q, ops.casesFromTable(q, ['Participant', 'Gender', 'Age'], [['P01', 'Female', '21'], ['P02', 'Male', '23']]).change);
  assert.equal(q.cases.length, 2);
  assert.equal(q.variables.find((v) => v.name === 'Age')!.type, 'number');
  const f = A.frequencies(q).find((x) => x.code === support.id)!;
  assert.equal(f.cases, 2);
  const g = q.variables.find((v) => v.name === 'Gender')!;
  const m = A.matrix(q, [support.id], g.id);
  assert.deepEqual(m.cols.map((c) => c.name), ['Female', 'Male']);
  assert.deepEqual(m.casesWith[0], [1, 1]);
  const only = A.frequencies(q, { attributes: { [g.id]: ['Female'] } }).find((x) => x.code === support.id)!;
  assert.equal(only.cases, 1);
});

test('word frequency splits Chinese into words and leaves out common words', () => {
  const { p } = sample();
  const w = A.wordFrequency(p, { top: 50 });
  const words = w.map((x) => x.word);
  assert.ok(words.includes('teacher'));
  assert.ok(!words.includes('the'));
  assert.ok(words.some((x) => x === '老师' || x === '作业'), words.join(' '));
  assert.ok(!words.includes('我们'));
});

test('code points: positions convert around emoji', () => {
  const t = 'a😩b😩c';
  const m = positionMap(t);
  assert.equal(m.length, 5);
  assert.equal(m.toCp(t.indexOf('b')), 2);
  assert.equal(m.toCp(t.indexOf('c')), 4);
  assert.equal(m.toUnits(4), t.indexOf('c'));
  assert.equal(m.toUnits(2), t.indexOf('b'));
});

function codedSample() {
  const s = sample();
  let p = s.p;
  const d1t = p.documents.find((x) => x.id === s.d1.id)!.text;
  const at = (doc: string, txt: string) => {
    const t = p.documents.find((x) => x.id === doc)!.text;
    const i = t.indexOf(txt);
    return [i, i + txt.length] as const;
  };
  const [a, b] = at(s.d1.id, 'sometimes.');
  p = ap(p, ops.codeSpan(p, { doc: s.d1.id, start: a, end: b, code: s.load.id, user: s.ana.id }).change);
  const [c, d] = at(s.d1.id, 'She really cared about us.');
  p = ap(p, ops.codeSpan(p, { doc: s.d1.id, start: c, end: d, code: s.emo.id, user: s.ana.id }).change);
  p = ap(p, ops.codeSpan(p, { doc: s.d1.id, start: c, end: d, code: s.support.id, user: s.ana.id }).change);
  const [e, f] = at(s.d2.id, '作业太多了');
  p = ap(p, ops.codeSpan(p, { doc: s.d2.id, start: e, end: f, code: s.load.id, user: s.ana.id }).change);
  const coding = p.codings[0];
  p = ap(p, ops.writeMemo(p, { target: { kind: 'coding', id: coding.id }, text: 'Emoji marks frustration.', user: s.ana.id }).change);
  p = ap(p, ops.writeMemo(p, { target: { kind: 'code', id: s.support.id }, text: 'Central theme.', title: 'Support', user: s.ana.id }).change);
  p = ap(p, ops.writeMemo(p, { target: { kind: 'project' }, text: 'Started coding.', user: s.ana.id }).change);
  p = ap(p, ops.casesFromTable(p, ['Case', 'Gender'], [['P01', 'Female'], ['P02', 'Male']]).change);
  void d1t;
  return { ...s, p };
}

test('REFI-QDA export is valid against the official schema', (t) => {
  const { p } = codedSample();
  const { files } = exportProject(p);
  const dir = mkdtempSync(join(tmpdir(), 'qs-refi-'));
  try {
    writeFileSync(join(dir, 'project.qde'), files[0].data);
    writeFileSync(join(dir, 'codebook.qdc'), exportCodebook(p));
    let out: string;
    try {
      out = execFileSync('xmllint', ['--noout', '--schema', join(HERE, 'fixtures/refi/Project.xsd'), join(dir, 'project.qde')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e: any) {
      if (e.code === 'ENOENT') return t.skip('xmllint is not installed');
      assert.fail(String(e.stderr || e.message));
    }
    void out;
    execFileSync('xmllint', ['--noout', '--schema', join(HERE, 'fixtures/refi/Codebook.xsd'), join(dir, 'codebook.qdc')], { stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('REFI-QDA round trip keeps text, codes, codings (by quote), cases and memos', () => {
  const { p } = codedSample();
  const { files } = exportProject(p);
  const src = new Map(files.slice(1).map((f) => [f.name.replace(/^sources\//, ''), f.data]));
  // Code points in the file: the selection after the emoji must start at the right character
  const qde = files[0].data;
  assert.match(qde, /origin="Qualsmith/);
  const { project: q, report } = importProject(qde, (n) => src.get(n));
  parseProject(q);
  assert.deepEqual(report, []);
  assert.equal(q.documents.length, 2);
  assert.deepEqual(q.codes.map((c) => codePath(q, c.id)).sort(), p.codes.map((c) => codePath(p, c.id)).sort());
  const quotes = (x: Project) => x.codings.map((k) => `${codePath(x, k.code)}|${x.documents.find((d) => d.id === k.doc)!.text.slice(k.start, k.end)}`).sort();
  assert.deepEqual(quotes(q), quotes(p));
  assert.ok(quotes(q).some((s) => s.endsWith('sometimes.')));
  assert.equal(q.cases.length, 2);
  assert.equal(q.cases.find((c) => c.name === 'P01')!.values[q.variables[0].id], 'Female');
  assert.equal(q.memos.length, 3);
  assert.ok(q.memos.some((m) => m.target.kind === 'coding'));
  assert.ok(q.memos.some((m) => m.target.kind === 'code' && m.title === 'Support'));
});

test('REFI-QDA import: CRLF text, positions in code points, ATLAS.ti counting, unknown elements reported', () => {
  const text = 'Line one 😀\r\nLine two is here.\r\nThird.';
  // "two" in code points of the CRLF text: count characters before it
  const cpBefore = (s: string, sub: string) => [...s.slice(0, s.indexOf(sub))].length;
  const s0 = cpBefore(text, 'two');
  const xml = (origin: string, start: number) => `<?xml version="1.0" encoding="utf-8"?>
<Project xmlns="urn:QDA-XML:project:1.0" name="T" origin="${origin}">
<Users><User guid="11111111-1111-4111-8111-111111111111" name="X"/></Users>
<CodeBook><Codes><Code guid="22222222-2222-4222-8222-222222222222" name="C" isCodable="true" color="#F00"/></Codes></CodeBook>
<Sources><TextSource guid="33333333-3333-4333-8333-333333333333" name="Doc" plainTextPath="internal://a.txt">
<PlainTextSelection guid="44444444-4444-4444-8444-444444444444" startPosition="${start}" endPosition="${start + 3}">
<Coding guid="55555555-5555-4555-8555-555555555555" creatingUser="11111111-1111-4111-8111-111111111111"><CodeRef targetGUID="22222222-2222-4222-8222-222222222222"/></Coding>
</PlainTextSelection></TextSource>
<AudioSource guid="66666666-6666-4666-8666-666666666666" name="rec.m4a" path="internal://b.m4a"/></Sources>
<Sets><Set guid="77777777-7777-4777-8777-777777777777" name="S"/></Sets>
</Project>`;
  const read = (n: string) => (n === 'a.txt' ? '\uFEFF' + text : undefined);
  const r = importProject(xml('MAXQDA 2022', s0), read);
  const k = r.project.codings[0];
  const d = r.project.documents[0];
  assert.equal(d.text.slice(k.start, k.end), 'two');
  assert.ok(!d.text.includes('\r'));
  assert.equal(r.project.codes[0].color, '#ff0000');
  assert.ok(r.report.some((x) => /audio/.test(x)));
  assert.ok(r.report.some((x) => /Sets/.test(x)));
  // ATLAS.ti counts CR LF as one character
  const s1 = cpBefore(text.replace(/\r\n/g, '\n'), 'two');
  const r2 = importProject(xml('ATLAS.ti 26', s1), read);
  const k2 = r2.project.codings[0];
  assert.equal(r2.project.documents[0].text.slice(k2.start, k2.end), 'two');
});

test('round 2 (interface test): attributes join existing cases, exports include subcodes and right paragraphs, agreement uses shared documents', async () => {
  let p = emptyProject('R2', 'Ana');
  const ana = p.users[0].id;
  for (const [n, x] of [['P01 Hana.docx', 'Interviewer: Hello\nHana: I work at home. I feel watched all day.\n\nInterviewer: Why?\nHana: Chat never stops.'], ['P02 Tomas.txt', 'Interviewer: Hello\nTomas: I like it.'], ['P03 小林访谈.txt', '采访者：你好\n小林：我喜欢。']] as const) p = ap(p, ops.addDocument(p, n, x).change);
  p = ap(p, ops.casesForDocuments(p, p.documents.map((d) => d.id)));
  const r = ops.casesFromTable(p, ['Name', 'Gender'], [['Hana', 'F'], ['Tomas', 'M'], ['小林', 'F'], ['Tom', 'M']]);
  const q = ap(p, r.change);
  assert.equal(q.cases.length, 4);
  assert.deepEqual(r.matched, [['Hana', 'P01 Hana'], ['Tomas', 'P02 Tomas'], ['小林', 'P03 小林访谈']]);
  assert.deepEqual(r.created, ['Tom']);
  assert.deepEqual(r.withoutDocument, ['Tom']);
  assert.ok(q.cases.slice(0, 3).every((c) => c.docs.length === 1 && Object.keys(c.values).length === 1));

  // Parent theme with passages only in its subcode
  const a = ops.addCode(p, { name: 'Theme', user: ana });
  p = ap(p, a.change);
  const b = ops.addCode(p, { name: 'Sub', parent: a.code.id, user: ana });
  p = ap(p, b.change);
  const d = p.documents[0];
  const at = d.text.indexOf('I feel watched');
  p = ap(p, ops.codeSpan(p, { doc: d.id, start: at, end: at + 14, code: b.code.id, user: ana }).change);
  const { quotes } = await import('../app/exporters.ts');
  const { ZipReader } = await import('../app/zip.ts');
  const text = (sub: boolean) => new ZipReader(quotes(p, [a.code.id], {}, 'en', 'docx', sub), 'x').text('word/document.xml')!;
  assert.match(text(true), /I feel watched/);
  assert.match(text(true), /P01 Hana\.docx, ¶2</, 'a passage in the middle of paragraph 2 is cited as ¶2');
  assert.doesNotMatch(text(false), /I feel watched/);

  // Only documents both coders coded are compared by default
  const u = ops.ensureUser(p, 'Ben', 'human');
  p = ap(p, u.change);
  p = ap(p, ops.codeSpan(p, { doc: d.id, start: at, end: at + 14, code: b.code.id, user: u.user.id }).change);
  p = ap(p, ops.codeSpan(p, { doc: p.documents[1].id, start: 0, end: 12, code: b.code.id, user: ana }).change);
  const g = A.agreement(p, ana, u.user.id);
  assert.deepEqual(g.docs, [d.id]);
  assert.deepEqual(g.leftOut, [p.documents[1].id]);
  assert.equal(g.overall.kappa, 1);
  assert.equal(A.agreement(p, ana, u.user.id, { docs: p.documents.map((x) => x.id) }).docs.length, 3);

  assert.deepEqual(ops.wholeWords('never watching.', 7, 12), [6, 14]);
  assert.deepEqual(ops.wholeWords('我喜欢在家工作', 1, 3), [1, 3]);
  const w = A.wordFrequency(p, { withoutSpeaker: 'Interviewer' }).map((x) => x.word);
  assert.ok(!w.includes('hello') && w.includes('watched'));
});

test('round 3 (interface test): together means the same coder, long names are refused, themes and memos in exports', async () => {
  const { makeExport } = await import('../app/exporters.ts');
  const { ZipReader } = await import('../app/zip.ts');
  const s = sample();
  let { p } = s;
  const ben = ops.ensureUser(p, 'Ben', 'human');
  p = ap(p, ben.change);
  const text = p.documents[0].text;
  const at = text.indexOf('My teacher');
  const code = (c: string, u: string, a: number, b: number) => (p = ap(p, ops.codeSpan(p, { doc: s.d1.id, start: a, end: b, code: c, user: u }).change));
  // The coders disagree about the same words
  code(s.emo.id, s.ana.id, at, at + 20);
  code(s.load.id, ben.user.id, at, at + 20);
  const pair = (q: Project) => A.cooccurrence(q, [s.emo.id, s.load.id]);
  assert.deepEqual(pair(p).cells, [[1, 0], [0, 1]]);
  assert.deepEqual(pair(p).docs, [[1, 0], [0, 1]]);
  // Once one of them uses both codes, they occur together, and count once
  code(s.load.id, s.ana.id, at, at + 10);
  assert.deepEqual(pair(p).cells, [[1, 1], [1, 1]]);
  code(s.emo.id, ben.user.id, at, at + 20);
  assert.deepEqual(pair(p).cells, [[1, 1], [1, 1]]);

  assert.throws(() => ops.addCode(p, { name: 'x'.repeat(201), user: s.ana.id }), /201 characters/);
  assert.throws(() => ops.updateCode(p, s.emo.id, { name: 'x'.repeat(260) }), /at most 200/);

  p = ap(p, ops.writeMemo(p, { target: { kind: 'project' }, title: 'Plan', text: 'Start with the first interview.', user: s.ana.id }).change);
  p = ap(p, ops.writeMemo(p, { target: { kind: 'code', id: s.emo.id }, text: 'Split later?', user: s.ana.id }).change);
  p = ap(p, ops.writeMemo(p, { target: { kind: 'coding', id: p.codings[0].id }, text: 'Strong example.', user: ben.user.id }).change);
  const doc = (kind: any) => new ZipReader(makeExport(p, kind, { lang: 'en' }).data as Buffer).text('word/document.xml')!.replace(/<[^>]+>/g, '|');
  const memos = doc('memos-docx');
  for (const x of ['Start with the first interview.', 'Split later?', 'Strong example.', 'My teacher stayed', 'Ben, 20']) assert.ok(memos.includes(x), x);
  assert.match(doc('quotes-docx'), /Teacher support \(1 in subcodes\)/);
  assert.match(doc('codebook-docx'), /include its subcodes/);
  const words = A.wordFrequency({ ...p, documents: [{ ...p.documents[0], text: 'I don’t know. I don\'t think it\'s teacher\'s work, teachers can\'t.' }] }).map((w) => w.word);
  assert.ok(!words.some((w) => /^(don't|it's|can't)$/.test(w)), words.join());
  assert.ok(words.includes("teacher's"));
});
