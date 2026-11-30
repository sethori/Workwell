import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { VaultService } from '@notes/vault';
import { createServer, findWorkspace } from '../src/index.js';

type Result = { isError?: boolean; content: { type: string; text: string }[] };

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await mkdtemp(join(tmpdir(), 'thoughtwell-mcp-'));
  const service = await VaultService.open(dir, { watch: false });
  const server = createServer(service);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(async () => {
    await client.close();
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
  const json = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await call(name, args);
    assert.ok(!r.isError, `${name} failed: ${r.content[0]?.text}`);
    return JSON.parse(r.content[0]!.text) as Record<string, any>;
  };
  return { dir, service, client, call, json };
}

test('lists the tools and the status_report prompt, with server instructions', async (t) => {
  const { client } = await setup(t);
  const names = (await client.listTools()).tools.map((x) => x.name).sort();
  assert.deepEqual(names, [
    'comment',
    'file_info',
    'get_org',
    'get_workflow',
    'list_files',
    'list_templates',
    'list_workflows',
    'read_document',
    'search',
    'start_workflow',
    'update_task',
    'update_workflow',
    'workspace_overview',
    'write_document',
  ]);
  assert.match(client.getInstructions() ?? '', /Nothing can be deleted/);
  assert.deepEqual((await client.listPrompts()).prompts.map((p) => p.name), ['status_report']);
});

test('an agent starts a workflow, works its tasks and writes a document', async (t) => {
  const { dir, call, json } = await setup(t);
  const overview = await json('workspace_overview');
  assert.equal(overview.templates[0].name, 'Procurement request');

  const missing = await call('start_workflow', { template: 'Procurement request', title: 'Laptops' });
  assert.ok(missing.isError && /Requester is required/.test(missing.content[0]!.text));
  const started = await json('start_workflow', { template: 'procurement request', title: 'Laptops', fields: { requester: 'Seth', item: '5 laptops' } });
  assert.equal(started.id, 'PR-0001');
  assert.ok(started.files.includes(`${started.folder}/Request form.md`));

  const w = await json('get_workflow', { workflow: 'PR-0001' });
  assert.equal(w.stage, 'Request');
  assert.equal(w.stages[0].tasks[0].id, 's1t1');

  let s = await json('update_task', { workflow: 'PR-0001', task_id: 's1t1', status: 'done' });
  s = await json('update_task', { workflow: 'PR-0001', task_id: 's1t2', status: 'done', note: 'Budget line 4410' });
  assert.equal(s.stage, 'Quotes');
  s = await json('update_task', { workflow: 'PR-0001', task_id: 's2t1', person: 'bob', group: 'purchasing' });
  assert.equal(s.open_tasks[0].assigned, 'bob · Purchasing');
  assert.match(await readFile(join(dir, started.folder, 'workflow.md'), 'utf8'), /Assigned “Get at least three quotes” to bob · Purchasing/);
  await json('comment', { workflow: 'PR-0001', text: 'Asked three vendors for quotes', agent: 'claude' });

  const file = await readFile(join(dir, started.folder, 'workflow.md'), 'utf8');
  assert.match(file, /by: test-agent/);
  assert.match(file, /by: claude/);
  assert.match(file, /Budget line 4410/);

  // A new document, then an update to it with its version.
  const path = `${started.folder}/Vendor summary.md`;
  await json('write_document', { path, content: '# Vendors\n' });
  const again = await call('write_document', { path, content: 'blind overwrite' });
  assert.ok(again.isError && /Read it first/.test(again.content[0]!.text));
  const doc = await json('read_document', { path });
  await json('write_document', { path, content: '# Vendors\n\nDell, Lenovo.\n', expected_version: doc.version });
  assert.match(await readFile(join(dir, path), 'utf8'), /Dell, Lenovo/);

  const list = await json('list_workflows', { assigned_to: 'bob' });
  assert.equal(list.length, 1);
  assert.equal((await json('search', { query: 'Lenovo' }))[0].path, path);
  assert.equal((await json('list_workflows', { status: 'done' })).length, 0);
});

test('agents cannot change templates, SOPs, the org chart or workflow.md, nor leave the workspace', async (t) => {
  const { dir, call, json } = await setup(t);
  const { folder } = await json('start_workflow', { template: 'Procurement request', title: 'Chairs', fields: { requester: 'A', item: 'chairs' } });
  for (const path of ['SOPs/Procurement.md', 'Org/Org chart.md', 'Templates/Procurement request/Request form.md', `${folder}/workflow.md`, 'Workflows/x.md', '../escape.md', `${folder}/.hidden.md`, 'AGENTS.md']) {
    const r = await call('write_document', { path, content: 'x' });
    assert.ok(r.isError, `wrote ${path}`);
  }
  const before = await readFile(join(dir, 'SOPs/Procurement.md'), 'utf8');
  assert.match(before, /# Procurement/);
  const outside = await call('read_document', { path: '../../etc/passwd' });
  assert.ok(outside.isError);
  assert.ok((await call('get_workflow', { workflow: 'PR-9999' })).isError);
});

test('the command-line server speaks MCP over stdio and finds the workspace from app settings', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'thoughtwell-mcp-cli-'));
  const settings = await mkdtemp(join(tmpdir(), 'thoughtwell-settings-'));
  t.after(() => Promise.all([rm(dir, { recursive: true, force: true }), rm(settings, { recursive: true, force: true })]).then(() => {}));
  await writeFile(join(settings, 'settings.json'), JSON.stringify({ workspacePath: dir }));
  assert.equal(findWorkspace([], settings), dir);
  assert.equal(findWorkspace(['--workspace', '/x'], settings), '/x');
  assert.equal(findWorkspace(['--vault', '/y'], settings), '/y');

  const here = dirname(fileURLToPath(import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(here, '../src/cli.ts'), '--workspace', dir],
    cwd: join(here, '..'),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  await client.connect(transport);
  t.after(() => client.close());
  const r = (await client.callTool({ name: 'workspace_overview', arguments: {} })) as Result;
  assert.equal(JSON.parse(r.content[0]!.text).root, dir);
});
