// The local HTTP service and the project store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { Store } from '../app/store.ts';
import { emptyProject, applyChange, changeSchema } from '../core/model.ts';
import * as ops from '../core/ops.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
let dir: string;
let base: string;
let server: import('node:http').Server;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'qualsmith-svc-'));
  process.env.QUALSMITH_EXPORT_DIR = join(dir, 'exports');
  const { makeServer } = await import('../app/server.ts');
  store = new Store(join(dir, 'data'));
  const probe = (await import('node:http')).createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  server = makeServer(store, port);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

test('store: changes apply to the latest version, ids are checked, damaged files are reported, backups kept', () => {
  const id = store.create(emptyProject('A', 'Ana'));
  const p = store.read(id);
  const d = ops.addDocument(p, 'P01.txt', 'Some text here.');
  store.change(id, d.change);
  const c = ops.addCode(store.read(id), { name: 'X', user: p.users[0].id });
  store.change(id, c.change);
  // Two writers that both started from the same version: neither change is lost
  const base0 = store.read(id);
  const ch1 = ops.codeSpan(base0, { doc: d.doc.id, start: 0, end: 4, code: c.code.id, user: p.users[0].id }).change;
  const ch2 = ops.writeMemo(base0, { target: { kind: 'project' }, text: 'memo', user: p.users[0].id }).change;
  store.change(id, ch1);
  store.change(id, ch2);
  const now = store.read(id);
  assert.equal(now.codings.length, 1);
  assert.equal(now.memos.length, 1);
  assert.throws(() => store.read('../etc/passwd'), /Invalid project id/);
  writeFileSync(join(store.root, 'broken.qualsmith'), '{not json');
  assert.throws(() => store.read('broken'), /damaged/);
  assert.ok(existsSync(join(store.root, '.backups', id)));
  store.remove(id);
  assert.equal(readdirSync(join(store.root, '.trash')).length, 1);
});

test('two processes writing at the same time do not lose changes', async () => {
  const id = store.create(emptyProject('Busy', 'Ana'));
  const p = store.read(id);
  const user = p.users[0].id;
  // Another process adds 20 memos while this one adds 20 more
  const script = `
    import { Store } from ${JSON.stringify(pathToFileURL(join(HERE, '../app/store.ts')).href)};
    import * as ops from ${JSON.stringify(pathToFileURL(join(HERE, '../core/ops.ts')).href)};
    const s = new Store(${JSON.stringify(store.root)});
    for (let i = 0; i < 20; i++) s.update(${JSON.stringify(id)}, (p) => ({ change: ops.writeMemo(p, { target: { kind: 'project' }, text: 'child ' + i, user: ${JSON.stringify(user)} }).change, result: null }));
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' });
  // Listen before the loop: the child may finish first
  const exited = new Promise((r) => child.on('exit', r));
  for (let i = 0; i < 20; i++) {
    store.update(id, (q) => ({ change: ops.writeMemo(q, { target: { kind: 'project' }, text: `parent ${i}`, user }).change, result: null }));
    await new Promise((r) => setTimeout(r, 5));
  }
  await exited;
  const s2 = new Store(store.root);
  assert.equal(s2.read(id).memos.length, 40);
});

test('HTTP: create, change, conflicting change, export, delete', async () => {
  let r = await json('POST', '/api/projects', { name: 'Study', coder: 'Ana' });
  const { id, rev } = await r.json();
  const p = store.read(id);
  const d = ops.addDocument(p, 'P01.txt', 'I liked the teacher.\nToo much homework.');
  r = await json('POST', `/api/projects/${id}/change`, { change: d.change, baseRev: rev });
  assert.equal(r.status, 200);
  const r1 = await r.json();
  assert.equal(r1.project, undefined);
  // A change touching only one collection (removal) is valid
  assert.ok(changeSchema.safeParse({ remove: { codings: ['x'] } }).success);
  const q = store.read(id);
  const c = ops.addCode(q, { name: 'Teacher', user: q.users[0].id });
  const q2 = applyChange(q, c.change).project;
  const k = ops.codeSpan(q2, { doc: d.doc.id, start: 0, end: 20, code: c.code.id, user: q.users[0].id });
  r = await json('POST', `/api/projects/${id}/change`, { change: c.change, baseRev: r1.rev });
  const r2 = await r.json();
  r = await json('POST', `/api/projects/${id}/change`, { change: k.change, baseRev: r2.rev });
  const r3 = await r.json();
  r = await json('POST', `/api/projects/${id}/change`, { change: { remove: { codings: [k.coding.id] } }, baseRev: r3.rev });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal(store.read(id).codings.length, 0);
  // Someone else changed the file: the answer includes the latest project
  store.change(id, ops.writeMemo(store.read(id), { target: { kind: 'project' }, text: 'from AI', user: q.users[0].id }).change);
  r = await json('POST', `/api/projects/${id}/change`, { change: { set: { name: 'Study 2' } }, baseRev: r3.rev });
  const r4 = await r.json();
  assert.equal(r4.project.name, 'Study 2');
  assert.equal(r4.project.memos.length, 1);
  // Invalid changes are refused
  r = await json('POST', `/api/projects/${id}/change`, { change: { upsert: { codes: [{ id: 'x' }] } } });
  assert.equal(r.status, 400);
  // Exports land in the export folder
  for (const kind of ['quotes-docx', 'codebook-xlsx', 'qdpx', 'analysis-xlsx', 'audit-csv']) {
    r = await json('POST', `/api/projects/${id}/export`, { kind, lang: 'en' });
    const saved = await r.json();
    assert.equal(r.status, 200, JSON.stringify(saved));
    assert.ok(existsSync(saved.path), kind);
  }
  r = await json('POST', `/api/projects/${id}/export`, { kind: 'nope' });
  assert.equal(r.status, 400);
  r = await json('DELETE', `/api/projects/${id}`, {});
  assert.equal(r.status, 200);
});

test('HTTP: example project, document extraction, attribute tables, .qdpx import', async () => {
  let r = await json('POST', '/api/projects-example', { lang: 'zh' });
  const { id } = await r.json();
  assert.equal(store.read(id).documents.length, 3);
  r = await json('POST', '/api/extract', { files: [{ name: 'a.txt', data: Buffer.from('Hello\r\nworld').toString('base64') }, { name: 'b.doc', data: 'AAAA' }] });
  const ex = await r.json();
  assert.equal(ex[0].text, 'Hello\r\nworld');
  assert.match(ex[1].error, /\.docx/);
  r = await json('POST', '/api/extract-table', { name: 'c.csv', data: Buffer.from('Case,Gender\nP1,F\n').toString('base64') });
  assert.deepEqual((await r.json()).rows, [
    ['Case', 'Gender'],
    ['P1', 'F'],
  ]);
  const qdpx = readFileSync(join(HERE, 'fixtures/refi/maxqda2020-sdg-efl.qdpx')).toString('base64');
  r = await json('POST', '/api/projects-import', { name: 'x.qdpx', data: qdpx });
  const imp = await r.json();
  assert.equal(r.status, 200);
  assert.equal(store.read(imp.id).codings.length, 751);
});

test('HTTP: requests from other sites and other hosts are refused; changes must be JSON', async () => {
  let r = await fetch(base + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  r = await json('POST', '/api/projects', {}, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const port = new URL(base).port;
  const res = await new Promise<number>((resolve) => {
    import('node:http').then(({ request }) => {
      const q = request({ host: '127.0.0.1', port, path: '/api/projects', headers: { Host: `evil.example:${port}` } }, (s) => resolve(s.statusCode ?? 0));
      q.end();
    });
  });
  assert.equal(res, 403);
});

test('every request in the interface that changes something sends a JSON body', () => {
  const src = readFileSync(join(HERE, '../web/src/api.ts'), 'utf8');
  for (const m of src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', [^)]*\)/g)) assert.match(m[0], /, [^,]+\)$|, \{[^}]*\}\)$/, m[0]);
  const noBody = [...src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)', `?[^,)]*`?\)/g)];
  assert.deepEqual(noBody.map((m) => m[0]), []);
});
