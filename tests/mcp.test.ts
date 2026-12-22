// End-to-end: an MCP client works on a project over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '../app/store.ts';
import { emptyProject, applyChange } from '../core/model.ts';
import * as ops from '../core/ops.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
let client: Client;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'qualsmith-mcp-'));
  store = new Store(join(dir, 'data'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'mcp', 'main.ts')],
      env: { ...process.env, QUALSMITH_DATA_DIR: join(dir, 'data'), QUALSMITH_EXPORT_DIR: join(dir, 'exports') } as Record<string, string>,
      stderr: 'pipe',
    }),
  );
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { isError: !!r.isError, data, text };
}

test('tools are listed with descriptions', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ['list_projects', 'create_project', 'project_overview', 'import_documents', 'list_documents', 'read_document', 'search_text', 'list_codes', 'create_codes', 'update_code', 'suggest_codings', 'list_suggestions', 'review_suggestions', 'get_coded_segments', 'code_frequencies', 'co_occurrence', 'coder_agreement', 'word_frequency', 'write_memo', 'list_memos', 'set_cases', 'export', 'ai_use_statement'])
    assert.ok(names.includes(n), n);
  for (const t of tools) assert.ok((t.description ?? '').length > 40, t.name);
});

test('a project without AI access cannot be read', async () => {
  let p = emptyProject('Private interviews', 'Ana');
  p = applyChange(p, ops.addDocument(p, 'P01.txt', 'Sensitive text.').change).project;
  store.create(p);
  const list = await call('list_projects', {});
  assert.equal(list.data.projects.find((x: any) => x.name === 'Private interviews').ai_access, false);
  const r = await call('read_document', { project: 'Private interviews', document: 'P01.txt' });
  assert.ok(r.isError);
  assert.match(r.text, /not allowed AI access/);
  assert.doesNotMatch(r.text, /Sensitive/);
});

test('an assistant sets up a project, suggests codings, and the researcher reviews them', async () => {
  const t1 = join(dir, 'P01 interview.txt');
  writeFileSync(t1, 'I: How did your teachers support you?\nP: My maths teacher stayed after class every week to help me.\nP: But the homework was too much, I was stressed all the time.');
  let r = await call('create_project', { name: 'Thesis', researcher_name: 'Ana' });
  assert.ok(!r.isError, r.text);
  r = await call('import_documents', { project: 'Thesis', paths: [t1, join(dir, 'missing.txt'), 'relative.txt'], texts: [{ name: 'P02', text: '我觉得老师很支持我们。\n但是作业太多了，压力很大。' }] });
  assert.ok(!r.isError, r.text);
  assert.deepEqual(r.data.results.map((x: any) => x.ok), [true, false, false, true]);
  assert.match(r.data.results[1].error, /not found/);
  assert.match(r.data.results[2].error, /absolute/);
  r = await call('read_document', { project: 'Thesis', document: 'P01 interview', show_codings: true });
  assert.equal(r.data.paragraphs.length, 3);
  assert.equal(r.data.paragraphs[1].n, 2);
  r = await call('create_codes', {
    project: 'Thesis',
    assistant_name: 'Claude',
    codes: [
      { name: 'Teacher support', definition: 'Help from teachers, inside or outside class.' },
      { name: 'Extra time', parent: 'Teacher support', definition: 'Teachers giving time beyond lessons.' },
      { name: 'Workload', definition: 'Amount of homework or study.' },
      { name: 'Workload' },
    ],
  });
  assert.deepEqual(r.data.map((x: any) => x.ok), [true, true, true, false]);
  r = await call('suggest_codings', {
    project: 'Thesis',
    assistant_name: 'Claude',
    suggestions: [
      { document: 'P01 interview.txt', quote: 'My maths teacher stayed after class every week to help me.', code: 'Teacher support › Extra time', rationale: 'Teacher gives time after class.' },
      { document: 'P01 interview.txt', quote: 'the homework was too much', code: 'Workload', rationale: 'Too much homework.' },
      { document: 'P02', quote: '作业太多了', code: 'Workload', rationale: 'Too much homework.' },
      { document: 'P02', quote: 'something not in the text', code: 'Workload', rationale: 'Made up.' },
      { document: 'P02', quote: '压力很大', code: 'Stress', rationale: 'Pressure.' },
    ],
  });
  assert.ok(!r.isError, r.text);
  assert.equal(r.data.added, 3);
  assert.match(r.data.results[3].error, /not found/);
  assert.match(r.data.results[4].error, /No code "Stress"/);
  // Not counted until reviewed
  r = await call('code_frequencies', { project: 'Thesis' });
  assert.equal(r.data.codes.find((c: any) => c.code === 'Workload').segments, 0);
  r = await call('list_suggestions', { project: 'Thesis' });
  assert.equal(r.data.length, 3);
  const ids = r.data.map((x: any) => x.id);
  // The researcher accepts two in the app; one is rejected through the assistant on their instruction
  const id = store.list().find((x) => x.name === 'Thesis')!.id;
  const p = store.read(id);
  const ana = p.users.find((u) => u.kind === 'human')!;
  store.change(id, ops.reviewSuggestions(p, ids.slice(0, 2), 'accept', ana, 'in Qualsmith'));
  r = await call('review_suggestions', { project: 'Thesis', ids: [ids[2]], decision: 'reject', researcher_instruction: 'Reject the P02 one, it is about stress not workload', assistant_name: 'Claude' });
  assert.equal(r.data.rejected, 1);
  r = await call('get_coded_segments', { project: 'Thesis', code: 'Teacher support' });
  assert.equal(r.data.total, 1);
  assert.equal(r.data.segments[0].paragraph, 2);
  assert.match(r.data.segments[0].text, /stayed after class/);
  r = await call('code_frequencies', { project: 'Thesis' });
  assert.equal(r.data.codes.find((c: any) => c.code === 'Teacher support').cases_with_subcodes, 1);
  // Memos, cases, search
  r = await call('set_cases', { project: 'Thesis', cases: [{ name: 'P01', documents: ['P01 interview.txt'], attributes: { Gender: 'Female', Age: 21 } }, { name: 'P02', documents: ['P02'], attributes: { Gender: 'Male' } }] });
  assert.ok(r.data.every((x: any) => x.ok), r.text);
  r = await call('code_frequencies', { project: 'Thesis', by_attribute: 'Gender' });
  assert.ok(r.data.by_attribute.groups.length === 2);
  r = await call('write_memo', { project: 'Thesis', about: 'code', target: 'Workload', text: 'Homework appears as a source of stress.', assistant_name: 'Claude' });
  assert.ok(!r.isError, r.text);
  r = await call('list_memos', { project: 'Thesis' });
  assert.match(r.data[0].author, /Claude \(AI\)/);
  r = await call('search_text', { project: 'Thesis', query: 'homework   was' });
  assert.equal(r.data.total, 1);
  // Exports and the AI statement
  r = await call('export', { project: 'Thesis', kind: 'quotes-docx' });
  assert.ok(existsSync(r.data.saved), r.text);
  r = await call('export', { project: 'Thesis', kind: 'qdpx' });
  assert.ok(r.data.saved.endsWith('.qdpx'));
  r = await call('ai_use_statement', { project: 'Thesis' });
  assert.match(r.text, /accepted 2 and rejected 1/);
  // Everything the assistant did is in the audit log
  const log = store.read(id).log.map((l) => l.action);
  for (const a of ['create', 'import', 'create-codes', 'suggest', 'accept-suggestions', 'reject-suggestions', 'cases', 'memo']) assert.ok(log.includes(a), a);
});

test('agreement between the researcher and the AI coder', async () => {
  const id = store.list().find((x) => x.name === 'Thesis')!.id;
  // The researcher codes P02 themself
  const p = store.read(id);
  const ana = p.users.find((u) => u.kind === 'human')!;
  const d = p.documents.find((x) => x.name === 'P02')!;
  const w = p.codes.find((c) => c.name === 'Workload')!;
  const s = d.text.indexOf('作业');
  store.change(id, ops.codeSpan(p, { doc: d.id, start: s, end: s + 5, code: w.id, user: ana.id }).change);
  const r = await call('coder_agreement', { project: 'Thesis', coder_a: 'Ana', coder_b: 'Claude' });
  assert.ok(!r.isError, r.text);
  assert.ok(r.data.per_code.length >= 1);
  assert.ok(typeof r.data.overall.percent_agreement === 'number');
  const bad = await call('coder_agreement', { project: 'Thesis', coder_a: 'Ana', coder_b: 'Nobody' });
  assert.match(bad.text, /No coder "Nobody"/);
});

test('mistakes give useful errors', async () => {
  let r = await call('read_document', { project: 'Nope', document: 'x' });
  assert.match(r.text, /No project "Nope"/);
  r = await call('read_document', { project: 'Thesis', document: 'P99' });
  assert.match(r.text, /No document "P99"/);
  r = await call('get_coded_segments', { project: 'Thesis', code: 'workloads' });
  assert.match(r.text, /Did you mean: Workload/);
  r = await call('export', { project: 'Thesis', kind: 'analysis-xlsx', coder_a: 'Ana' });
  assert.match(r.text, /both coder_a and coder_b/);
});

test('round 1 fixes: no silent merging, withdrawals are the assistant\'s, honest agreement, paragraphs in exports', async () => {
  let r = await call('create_project', { name: 'Round1', researcher_name: 'Lena' });
  r = await call('import_documents', { project: 'Round1', texts: [{ name: 'P01 Hana.docx', text: 'Interviewer: How is it?\nHana: My manager calls every Monday. It is the only time someone asks how I am.\nInterviewer: And home?\nHana: My desk is in the bedroom, so I never really leave work.' }] });
  await call('create_codes', { project: 'Round1', codes: [{ name: 'Support' }, { name: 'Boundaries' }] });
  r = await call('suggest_codings', { project: 'Round1', suggestions: [{ document: 'P01 Hana', quote: 'My manager calls every Monday.', code: 'Support', rationale: 'Regular check-in.' }] });
  const first = r.data.results[0];
  assert.equal(first.paragraph, 2);
  assert.equal(first.matched, 'My manager calls every Monday.');
  // An overlapping suggestion for the same code is refused, and the first one is unchanged
  r = await call('suggest_codings', { project: 'Round1', suggestions: [{ document: 'P01 Hana', quote: 'every Monday. It is the only time someone asks how I am.', code: 'Support', rationale: 'Overlapping test.' }, { document: 'P01 Hana', quote: 'Monday', code: 'Boundaries', rationale: 'Short.' }] });
  assert.equal(r.data.results[0].ok, false);
  assert.match(r.data.results[0].error, /overlaps your suggestion/);
  assert.ok(r.data.results[1].warnings[0].includes('Very short'));
  let list = await call('list_suggestions', { project: 'Round1' });
  assert.equal(list.data[0].quote, 'My manager calls every Monday.');
  assert.equal(list.data[0].n, 1);
  // Withdrawing your own needs no instruction and is not counted as the researcher's rejection
  r = await call('review_suggestions', { project: 'Round1', ids: [list.data[1].id], decision: 'withdraw' });
  assert.equal(r.data.withdrawn, 1);
  r = await call('review_suggestions', { project: 'Round1', ids: [list.data[0].id], decision: 'accept' });
  assert.ok(r.isError && /researcher_instruction/.test(r.text));
  r = await call('review_suggestions', { project: 'Round1', ids: [list.data[0].id], decision: 'accept', researcher_instruction: 'Accept the Monday one' });
  assert.equal(r.data.accepted, 1);
  r = await call('ai_use_statement', { project: 'Round1' });
  assert.match(r.text, /made 1 suggestions \(not counting 1 it withdrew itself\); the researcher accepted 1 and rejected 0/);
  assert.match(r.text, /1 of these decisions were relayed/);
  assert.match(r.text, /drafted 2 code/);
  r = await call('suggestion_history', { project: 'Round1' });
  assert.equal(r.data.accepted[0].accepted_by, 'Lena');
  assert.deepEqual(r.data.decisions.map((d: any) => d.decision), ['withdraw', 'accept']);
  // Agreement with a coder who has coded nothing says so
  r = await call('coder_agreement', { project: 'Round1', coder_a: 'Lena', coder_b: 'AI assistant' });
  assert.ok(r.data.warnings.some((w: string) => /Lena has no codings/.test(w)));
  // The Word export uses the same paragraph numbers as read_document
  r = await call('export', { project: 'Round1', kind: 'quotes-docx' });
  const { ZipReader } = await import('../app/zip.ts');
  const { readFileSync } = await import('node:fs');
  const xml = new ZipReader(readFileSync(r.data.saved)).text('word/document.xml')!;
  assert.match(xml, /P01 Hana\.docx, ¶2/);
  // Names: close matches are suggested
  r = await call('read_document', { project: 'Round1', document: 'Hana' });
  assert.match(r.text, /Did you mean: P01 Hana\.docx/);
  r = await call('read_document', { project: 'Round1', document: 'P01 Hana', from_paragraph: 50 });
  assert.match(r.text, /has 4 paragraphs/);
  r = await call('set_cases', { project: 'Round1', cases: [{ name: 'Hana', documents: ['P01 Hana'], attributes: { Gender: 'Female' } }] });
  r = await call('codes_by_case', { project: 'Round1' });
  assert.deepEqual(r.data, [{ case: 'Hana', codes: { Support: 1 } }]);
  r = await call('code_frequencies', { project: 'Round1', attributes: { Gender: 'Male' } });
  assert.equal(r.data.cases_total, 0);
});

test('focus group: speakers are listed, get their own cases, and own what they say', async () => {
  let r = await call('create_project', { name: 'Group', researcher_name: 'Lena' });
  const text = '[00:01] MOD: What changed?\n[00:05] Leo: Nobody told me why.\n[00:09] Mia: I like the app.\n[00:12] MOD: Why?\n[00:15] Leo: It is chaos.\n[00:20] Mia: I see three weeks ahead.';
  await call('import_documents', { project: 'Group', texts: [{ name: 'FG1', text }] });
  r = await call('list_documents', { project: 'Group' });
  assert.deepEqual(Object.keys(r.data[0].speakers).sort(), ['Leo', 'MOD', 'Mia']);
  // The whole document for one person: allowed, but not without a warning
  r = await call('set_cases', { project: 'Group', cases: [{ name: 'Leo', documents: ['FG1'] }] });
  assert.match(r.text, /Several people speak in FG1/);
  r = await call('set_cases', { project: 'Group', cases: [{ name: 'Leo', documents: [], speakers: [{ document: 'FG1', speaker: 'Leo' }] }, { name: 'Mia', speakers: [{ document: 'FG1', speaker: 'Mia' }] }, { name: 'X', speakers: [{ document: 'FG1', speaker: 'Xaver' }] }] });
  assert.deepEqual(r.data.map((x: any) => x.ok), [true, true, false]);
  assert.match(r.data[2].error, /No speaker “Xaver”.*Leo/);
  await call('suggest_codings', { project: 'Group', create_missing_codes: true, suggestions: [{ document: 'FG1', quote: 'I see three weeks ahead', code: 'Planning', rationale: 'Foresight.' }] });
  r = await call('get_coded_segments', { project: 'Group', code: 'Planning', include_suggestions: true });
  assert.equal(r.data.segments[0].case, 'Mia');
  r = await call('get_coded_segments', { project: 'Group', code: 'Planning', cases: ['Leo'], include_suggestions: true });
  assert.equal(r.data.total, 0);
  r = await call('search_text', { project: 'Group', query: 'chaos' });
  assert.deepEqual([r.data.results[0].case, r.data.results[0].speaker], ['Leo', 'Leo']);
  // A misspelt option is refused
  r = await call('code_frequencies', { project: 'Group', case: ['Leo'] });
  assert.ok(r.isError && /case/.test(r.text));
});
