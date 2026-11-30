import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseWorkflow } from '@notes/shared';
import { Vault, VaultError, Workspace } from '../src/index.js';

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'thoughtwell-ws-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ws = new Workspace(await Vault.open(dir));
  return { dir, ws };
}

const T = 'Templates/Procurement request';

test('the starter template and org chart load', async (t) => {
  const { ws } = await setup(t);
  const [item] = await ws.templates();
  assert.equal(item!.dir, T);
  assert.equal(item!.template.name, 'Procurement request');
  assert.deepEqual(item!.documents, ['Quote comparison.md', 'Request form.md']);
  assert.equal(item!.template.stages.length, 5);
  const org = await ws.org();
  assert.ok(org.groups.some((g) => g.id === 'finance'));
});

test('starting a workflow makes a folder with its documents filled in', async (t) => {
  const { dir, ws } = await setup(t);
  await assert.rejects(ws.start(T, { title: 'Laptops' }), (e: VaultError) => e.code === 'invalid' && /Requester is required/.test(e.message));
  const fields = { requester: 'Seth', item: '5 laptops', amount: '$6,000' };
  const wdir = await ws.start(T, { title: 'Laptops: new hires', fields }, { by: 'Seth' });
  assert.equal(wdir, 'Workflows/PR-0001 Laptops new hires');
  const form = await readFile(join(dir, wdir, 'Request form.md'), 'utf8');
  assert.match(form, /# Purchase request PR-0001/);
  assert.match(form, /\| \*\*Requester\*\* \| Seth \|/);
  assert.match(form, /5 laptops/);
  assert.ok(await ws.vault.exists(`${wdir}/Notes.md`));
  const { workflow } = await ws.workflow(wdir);
  assert.equal(workflow.id, 'PR-0001');
  assert.equal(workflow.owner.group, 'purchasing');
  assert.equal(workflow.activity[0]!.by, 'Seth');
  // The second one gets the next id.
  assert.equal(await ws.start(T, { title: 'Chairs', fields }), 'Workflows/PR-0002 Chairs');
  assert.deepEqual((await ws.workflows()).map((w) => w.workflow.id), ['PR-0001', 'PR-0002']);
  assert.equal(await ws.resolveWorkflow('pr-0002'), 'Workflows/PR-0002 Chairs');
  assert.deepEqual(await ws.filesOf(wdir), [`${wdir}/Notes.md`, `${wdir}/Quote comparison.md`, `${wdir}/Request form.md`]);
});

test('task updates are written to workflow.md, keeping edits made by others', async (t) => {
  const { dir, ws } = await setup(t);
  const wdir = await ws.start(T, { title: 'Desk', fields: { requester: 'A', item: 'desk' } });
  // Someone adds a note to the body and an unknown key by hand.
  const file = join(dir, wdir, 'workflow.md');
  const text = await readFile(file, 'utf8');
  await writeFile(file, text.replace('type: workflow\n', 'type: workflow\ncost_center: 42\n') + '\nHand-written note.\n');
  const w = await ws.updateTask(wdir, 's1t1', { status: 'done', person: 'jane' }, { by: 'Seth' });
  assert.equal(w.stages[0]!.tasks[0]!.status, 'done');
  const after = await readFile(file, 'utf8');
  assert.match(after, /Hand-written note\./);
  assert.match(after, /cost_center: 42/);
  assert.equal(parseWorkflow(after).workflow.stages[0]!.tasks[0]!.done_by, 'Seth');
  await assert.rejects(ws.updateTask(wdir, 'nope', { status: 'done' }), /No task nope/);
  const c = await ws.comment(wdir, 'Called the vendor', { by: 'Seth' });
  assert.equal(c.activity.at(-1)!.text, 'Called the vendor');
});

test('templates can be created and saved; paths are checked', async (t) => {
  const { ws } = await setup(t);
  const tdir = await ws.createTemplate('Employee onboarding');
  assert.equal(tdir, 'Templates/Employee onboarding');
  const { template } = await ws.template(tdir);
  assert.equal(template.prefix, 'EO');
  template.stages[0]!.tasks.push({ title: 'Order a laptop', group: 'purchasing' });
  await ws.saveTemplate(tdir, template);
  assert.equal((await ws.template(tdir)).template.stages[0]!.tasks[0]!.title, 'Order a laptop');
  await assert.rejects(ws.saveTemplate('Workflows/x', template), (e: VaultError) => e.code === 'invalid');
  await assert.rejects(ws.workflow('Workflows/../Templates'), (e: VaultError) => e.code === 'invalid');
  await assert.rejects(ws.saveTemplate(tdir, { ...template, name: ' ' }), /needs a name/);
});

test('template attachments are copied into new workflows', async (t) => {
  const { dir, ws } = await setup(t);
  await mkdir(join(dir, T, 'attachments'));
  await writeFile(join(dir, T, 'attachments', 'Vendor form.pdf'), 'pdf');
  const wdir = await ws.start(T, { title: 'Paper', fields: { requester: 'A', item: 'paper' } });
  assert.ok(await ws.vault.exists(`${wdir}/attachments/Vendor form.pdf`));
});

test('the org chart saves, refusing duplicate ids', async (t) => {
  const { ws } = await setup(t);
  const org = await ws.org();
  org.people.push({ id: 'jane', name: 'Jane Doe', groups: ['finance'] });
  await ws.saveOrg(org);
  assert.equal((await ws.org()).people[0]!.name, 'Jane Doe');
  org.people.push({ id: 'jane', name: 'Another Jane', groups: [] });
  await assert.rejects(ws.saveOrg(org), /same id/);
});
