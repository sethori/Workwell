import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, utimes, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SearchIndex, Vault, VaultError, VaultService } from '../src/index.js';

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'thoughtwell-test-'));
}

test('a new workspace gets the standard folders and starter files, and never gets them back once removed', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  await Vault.open(dir);
  const agents = await readFile(join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Never delete files/);
  const v = await Vault.open(dir);
  const paths = (await v.list()).map((e) => e.path);
  for (const p of ['Workflows', 'Templates', 'SOPs', 'Org', 'Org/Org chart.md', 'Templates/Procurement request/template.md', 'Templates/Procurement request/Request form.md', 'SOPs/Procurement.md', 'AGENTS.md']) {
    assert.ok(paths.includes(p), `missing ${p}`);
  }
  await writeFile(join(dir, 'AGENTS.md'), 'my own rules');
  await rm(join(dir, 'SOPs/Procurement.md'));
  await Vault.open(dir);
  assert.equal(await readFile(join(dir, 'AGENTS.md'), 'utf8'), 'my own rules');
  assert.ok(!(await v.exists('SOPs/Procurement.md')), 'a removed starter file stays removed');
  assert.deepEqual((await v.list('Org')).map((e) => e.path), ['Org/Org chart.md']);
});

test('paths cannot leave the workspace, including through symlinks', async (t) => {
  const dir = await tempDir();
  const outside = await tempDir();
  t.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(outside, { recursive: true, force: true })]));
  const v = await Vault.open(dir);
  for (const bad of ['../x.md', 'SOPs/../../x.md', '..', 'a\0b']) {
    assert.throws(() => v.resolve(bad), VaultError, bad);
  }
  // A leading slash means the workspace root, not the computer's.
  assert.equal(v.resolve('/SOPs/a.md'), join(dir, 'SOPs/a.md'));
  assert.equal(v.resolve('/etc/passwd'), join(dir, 'etc/passwd'));
  await symlink(outside, join(dir, 'SOPs', 'escape'));
  assert.throws(() => v.resolve('SOPs/escape/x.md'), /outside the workspace/);
  await assert.rejects(v.write('SOPs/escape/x.md', 'nope'), /outside the workspace/);
  assert.ok(!(await v.list()).some((e) => e.path.startsWith('SOPs/escape/')));
});

test('writes are atomic, and refuse to overwrite changes made by someone else', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const v = await Vault.open(dir);
  const path = await v.createNote('SOPs', 'Idea: one/two');
  assert.equal(path, 'SOPs/Idea one two.md');
  assert.equal(await v.createNote('SOPs', 'Idea: one/two'), 'SOPs/Idea one two 2.md');

  const { version } = await v.write(path, 'first');
  const r = await v.read(path);
  assert.equal(r.content, 'first');
  // An agent edits the file meanwhile.
  await writeFile(join(dir, path), 'agent edit');
  await utimes(join(dir, path), new Date(), new Date(Date.now() + 5000));
  await assert.rejects(v.write(path, 'mine', { expectedVersion: version }), (e: VaultError) => e.code === 'conflict');
  assert.equal((await v.read(path)).content, 'agent edit');
  const fresh = await v.read(path);
  const next = await v.write(path, 'mine', { expectedVersion: fresh.version });
  // Two writes in a row, faster than the filesystem clock ticks: the older version is still refused.
  await v.write(path, 'again', { expectedVersion: next.version });
  await assert.rejects(v.write(path, 'stale', { expectedVersion: next.version }), (e: VaultError) => e.code === 'conflict');
  assert.equal((await v.read(path)).content, 'again');
  assert.ok(!(await v.list()).some((e) => e.name.endsWith('.tmp')), 'no temporary files left behind');
});

test('moving: no overwrites, no moving the standard folders, no folder into itself', async (t) => {
  const dir = await tempDir();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const v = await Vault.open(dir);
  await v.createNote('SOPs', 'A');
  await v.createNote('SOPs', 'B');
  await assert.rejects(v.move('SOPs/A.md', 'SOPs/B.md'), (e: VaultError) => e.code === 'exists');
  await assert.rejects(v.move('SOPs', 'Other'), (e: VaultError) => e.code === 'protected');
  assert.throws(() => v.checkDeletable('Workflows'), (e: VaultError) => e.code === 'protected');
  const f = await v.createFolder('SOPs', 'Finance');
  await assert.rejects(v.move(f, `${f}/Sub`), (e: VaultError) => e.code === 'invalid');
  assert.equal(await v.move('SOPs/A.md', `${f}/A.md`), 'SOPs/Finance/A.md');
});

test('attachments go beside the document; imports never replace anything', async (t) => {
  const dir = await tempDir();
  const elsewhere = await tempDir();
  t.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(elsewhere, { recursive: true, force: true })]));
  const v = await Vault.open(dir);
  const a = await v.saveAttachment('SOPs/Finance/Plan.md', 'my pic.png', new Uint8Array([1, 2, 3]));
  assert.deepEqual(a, { path: 'SOPs/Finance/attachments/my pic.png', link: 'attachments/my%20pic.png' });

  await writeFile(join(elsewhere, 'quote.pdf'), 'pdf');
  await mkdir(join(elsewhere, 'clips'));
  await writeFile(join(elsewhere, 'clips', 'one.txt'), 'x');
  const first = await v.importPaths([join(elsewhere, 'quote.pdf'), join(elsewhere, 'clips'), join(elsewhere, 'missing')], 'SOPs');
  assert.deepEqual(first, ['SOPs/quote.pdf', 'SOPs/clips']);
  assert.deepEqual(await v.importPaths([join(elsewhere, 'quote.pdf')], 'SOPs'), ['SOPs/quote 2.pdf']);
  assert.ok(await v.exists('SOPs/clips/one.txt'));
});

function indexOf(notes: Record<string, string>): SearchIndex {
  const idx = new SearchIndex();
  for (const [path, md] of Object.entries(notes)) idx.setNote(path, md, 0);
  return idx;
}

test('search ranks titles and tags, filters by section, finds workflow fields, and gives snippets', () => {
  const idx = indexOf({
    'SOPs/Purchasing.md': '---\ntags: [finance]\nsummary: How we buy things.\n---\n# Purchasing\nGet three quotes before choosing a vendor.',
    'SOPs/Travel.md': '# Travel\nBook flights early. Quotes for hotels help.',
    'Workflows/PR-0001 Laptops/workflow.md': '---\ntype: workflow\nid: PR-0001\ntitle: Laptops for new hires\nfields:\n  vendor: Lenovo\n---\n',
    'Workflows/PR-0001 Laptops/Notes.md': 'Waiting on the quotes from Dell.',
  });
  idx.setFile('Workflows/PR-0001 Laptops/attachments/quotes.pdf', 'pdf', 0);
  assert.equal(idx.search('purchasing')[0]!.path, 'SOPs/Purchasing.md');
  assert.deepEqual(
    idx.search('quotes', { section: 'sops' }).map((h) => h.path).sort(),
    ['SOPs/Purchasing.md', 'SOPs/Travel.md'],
  );
  assert.equal(idx.search('lenovo')[0]!.path, 'Workflows/PR-0001 Laptops/workflow.md', 'workflow fields are searchable');
  assert.equal(idx.search('lenovo')[0]!.title, 'Laptops for new hires');
  assert.match(idx.search('flights')[0]!.snippet, /flights/);
  assert.equal(idx.search('purch')[0]!.path, 'SOPs/Purchasing.md', 'title prefix while typing');
  idx.removeUnder('Workflows/PR-0001 Laptops');
  assert.ok(!idx.search('quotes').some((h) => h.path.startsWith('Workflows/')));
});

test('wikilinks resolve to the nearest document, and backlinks are found', () => {
  const idx = indexOf({
    'Workflows/PR-0001 A/Request form.md': 'See [[Purchasing]].',
    'Workflows/PR-0002 B/Request form.md': 'Form B',
    'SOPs/Purchasing.md': '# Purchasing',
  });
  assert.equal(idx.resolveLink('Request form', 'Workflows/PR-0002 B/Notes.md'), 'Workflows/PR-0002 B/Request form.md');
  assert.equal(idx.resolveLink('purchasing'), 'SOPs/Purchasing.md');
  assert.equal(idx.resolveLink('Nope'), null);
  assert.deepEqual(idx.backlinks('SOPs/Purchasing.md').map((h) => h.path), ['Workflows/PR-0001 A/Request form.md']);
});

test('the service picks up files written by someone else', async (t) => {
  const dir = await tempDir();
  const svc = await VaultService.open(dir);
  t.after(async () => {
    await svc.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.ok(svc.index.get('SOPs/Procurement.md'), 'starter document indexed at open');
  const seen = new Promise<string[]>((resolve) => svc.onChange((e) => resolve(e.paths)));
  await writeFile(join(dir, 'SOPs/New.md'), '# New\nquantum gardening');
  const paths = await Promise.race([seen, new Promise<string[]>((_, rej) => setTimeout(() => rej(new Error('no change event')), 5000))]);
  assert.ok(paths.includes('SOPs/New.md'));
  assert.equal(svc.index.search('quantum')[0]?.path, 'SOPs/New.md');
});
