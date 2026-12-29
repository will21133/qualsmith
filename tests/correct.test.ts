import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChange, emptyProject, type Project } from '../core/model.ts';
import * as ops from '../core/ops.ts';
import { subtitleText } from '../app/subtitles.ts';
import { documentText } from '../app/importers.ts';

function setup(text: string, coded: string[]): Project {
  let p = emptyProject('T', 'Me');
  const run = (c: any) => (p = applyChange(p, c).project);
  run(ops.addDocument(p, 'a.txt', text).change);
  for (const q of coded) {
    const c = ops.addCode(p, { name: `c ${q}`, user: p.users[0].id });
    run(c.change);
    const i = p.documents[0].text.indexOf(q);
    run({ upsert: { codings: [{ id: `k${p.codings.length}`, doc: p.documents[0].id, start: i, end: i + q.length, code: c.code.id, user: p.users[0].id, created: new Date().toISOString(), status: 'confirmed', rationale: '' }] } });
  }
  return p;
}
const words = (p: Project) => p.codings.map((k) => p.documents[0].text.slice(k.start, k.end));
function fix(p: Project, old: string, next: string, everywhere = false) {
  const start = p.documents[0].text.indexOf(old);
  const r = ops.correctText(p, { doc: p.documents[0].id, start, end: start + old.length, text: next, user: p.users[0].id, everywhere });
  return { p: applyChange(p, r.change).project, inverse: applyChange(p, r.change).inverse, places: r.places };
}

test('codings stay on their words, before, over, inside and after a correction', () => {
  const p = setup('One teh cat sat. Two dogs ran awya quickly.', ['One', 'teh', 'cat sat', 'Two dogs', 'ran awya', 'quickly', 'One teh cat sat.']);
  const r = fix(p, 'One teh cat sat. Two dogs ran awya', 'One the black cat sat. Two dogs ran away').p;
  assert.equal(r.documents[0].text, 'One the black cat sat. Two dogs ran away quickly.');
  assert.deepEqual(words(r), ['One', 'the', 'cat sat', 'Two dogs', 'ran away', 'quickly', 'One the black cat sat.']);
  assert.equal(r.log.at(-1)!.action, 'correct text');
});
test('undo brings text and codings back', () => {
  const p = setup('One teh cat.', ['teh', 'cat']);
  const r = fix(p, 'teh', 'the');
  const back = applyChange(r.p, r.inverse).project;
  assert.equal(back.documents[0].text, p.documents[0].text);
  assert.deepEqual(words(back), ['teh', 'cat']);
});
test('everywhere corrects whole words only, and Chinese anywhere', () => {
  const p = setup('Ana met Anabel. Ana left. Then Ana slept.', ['left', 'slept']);
  const r = fix(p, 'Ana', 'Anna', true);
  assert.equal(r.p.documents[0].text, 'Anna met Anabel. Anna left. Then Anna slept.');
  assert.equal(r.places, 3);
  assert.deepEqual(words(r.p), ['left', 'slept']);
  const zh = setup('我在做作业，他也在做作业。', ['他也', '作业']);
  const z = fix(zh, '做作', '写作', true);
  assert.equal(z.p.documents[0].text, '我在写作业，他也在写作业。');
  assert.deepEqual(words(z.p), ['他也', '作业']);
});
test('coded words cannot be deleted by a correction, and the document cannot become empty', () => {
  const p = setup('One two three.', ['two']);
  assert.throws(() => fix(p, 'two ', ''), /coded "c two"/);
  assert.throws(() => fix(p, 'One two three.', ' '), /empty/);
  assert.deepEqual(words(fix(p, 'One ', '').p), ['two']);
});
test('random corrections: untouched coded words are always kept', () => {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
  for (let k = 0; k < 300; k++) {
    const l = Array.from({ length: 30 }, (_, i) => `w${i}`);
    const p = setup(l.join(' '), [`w${rnd(15)}`, `w${15 + rnd(15)}`]);
    const coded = new Set(words(p));
    const next = l.flatMap((w) => (coded.has(w) ? [w] : rnd(4) === 0 ? [] : rnd(4) === 0 ? [`${w}x`, 'new'] : [w]));
    const r = fix(p, l.join(' '), next.join(' '));
    assert.deepEqual(words(r.p), words(p));
    assert.equal(r.p.documents[0].text, next.join(' '));
  }
});
test('a corrected speaker label keeps its case', () => {
  const p0 = setup('Loe: Hello there.\n\nAna: Hi.\n\nLoe: Bye.\n\nAna: Bye.', []);
  const p = { ...p0, cases: [{ id: 'c1', name: 'Leo', docs: [], speakers: [{ doc: p0.documents[0].id, name: 'Loe' }], values: {} }] } as Project;
  assert.deepEqual(fix(p, 'Loe', 'Leo', true).p.cases[0].speakers.map((s) => s.name), ['Leo']);
});

test('Zoom and Teams subtitles become turns with times', () => {
  const zoom = 'WEBVTT\r\n\r\n1\r\n00:00:01.000 --> 00:00:03.000\r\nLeo Hart: So, tell me\r\n\r\n2\r\n00:00:03.000 --> 00:00:05.000\r\nLeo Hart: about your week.\r\n\r\n3\r\n00:01:05.500 --> 00:01:09.000\r\nAna: It was busy &amp; long.\r\n';
  assert.equal(subtitleText('z.vtt', zoom), '[00:00:01] Leo Hart: So, tell me about your week.\n\n[00:01:05] Ana: It was busy & long.');
  const teams = 'WEBVTT\n\nNOTE made by Teams\n\nab12-34/5-0\n00:00:01.000 --> 00:00:03.000\n<v Leo Hart>So, tell me</v>\n\nab12-34/6-0\n00:00:03.000 --> 00:00:05.000\n<v Ana Ruiz>Well: it was\nbusy.</v>\n';
  assert.equal(subtitleText('t.vtt', teams), '[00:00:01] Leo Hart: So, tell me\n\n[00:00:03] Ana Ruiz: Well: it was busy.');
});
test('SRT without speakers: paragraphs at pauses, Chinese without spaces, no numbers or tags', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\n<i>我觉得</i>\n\n2\n00:00:03,100 --> 00:00:05,000\n{\\an8}这很好。\n\n3\n00:00:09,000 --> 00:00:10,000\n2024\n';
  assert.equal(subtitleText('a.srt', srt), '[00:00:01] 我觉得这很好。\n\n[00:00:09] 2024');
});
test('scrolling captions are not doubled, but repeated answers stay', () => {
  const c = (i: number, a: string[]) => `00:00:0${i}.000 --> 00:00:0${i + 1}.000\n${a.join('\n')}\n`;
  const roll = ['WEBVTT\n', c(1, ['so today']), c(2, ['so today', 'we talk<00:00:02.500><c> about</c>']), c(3, ['we talk about', 'sleep and']), c(4, ['sleep and', 'work']), c(5, ['work', 'and rest'])].join('\n');
  assert.equal(subtitleText('y.vtt', roll), '[00:00:01] so today we talk about sleep and work and rest');
  assert.equal(subtitleText('n.vtt', ['WEBVTT\n', c(1, ['Yes.']), c(2, ['Yes.']), c(3, ['No.'])].join('\n')), '[00:00:01] Yes. Yes. No.');
});
test('subtitles import as documents, and their speakers are found', async () => {
  const cue = (i: number, s: string) => `${i}\n00:00:0${i},000 --> 00:00:0${i},900\n${s}\n`;
  const { text } = await documentText('talk.SRT', Buffer.from([cue(1, 'Leo: Hi.'), cue(2, 'Ana: Hi.'), cue(3, 'Leo: Bye.'), cue(4, 'The point is: rest.')].join('\n')));
  const { speakers } = await import('../core/speakers.ts');
  assert.deepEqual(speakers(setup(text, [])).map((s) => s.name).sort(), ['Ana', 'Leo']);
  assert.throws(() => subtitleText('e.srt', 'hello'), /no subtitles/);
});
