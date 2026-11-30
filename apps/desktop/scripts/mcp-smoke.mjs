// Checks the app's MCP mode end to end: starts `<command…> --mcp --ozone-platform=headless --workspace <temp>`
// (the command the app shows agents) with no display, connects as an MCP client over stdio, starts a
// workflow, completes a task, writes a document, and checks templates and SOPs are protected.
// Usage: node scripts/mcp-smoke.mjs <command> [args…]   (prints MCP SMOKE OK)
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error('usage: mcp-smoke.mjs <command> [args…]');
const workspace = mkdtempSync(join(tmpdir(), 'workwell-mcp-smoke-'));
// The server's own log (stderr), shown if anything goes wrong.
let log = '';
const fail = (msg) => {
  console.error(`MCP SMOKE FAILED: ${msg}`);
  if (log) console.error(`Server log:\n${log}`);
  process.exit(1);
};

const transport = new StdioClientTransport({ command, args: [...args, '--mcp', '--ozone-platform=headless', '--workspace', workspace], stderr: 'pipe' });
transport.stderr?.on('data', (d) => (log += d));
const client = new Client({ name: 'mcp-smoke', version: '1.0.0' });
const timer = setTimeout(() => fail('timed out'), 90_000);
try {
  await client.connect(transport);
  const call = async (name, a = {}) => {
    const r = await client.callTool({ name, arguments: a });
    return { error: r.isError, data: r.isError ? r.content[0].text : JSON.parse(r.content[0].text) };
  };
  const overview = await call('workspace_overview');
  if (overview.error || overview.data.root !== workspace) fail('workspace_overview: ' + JSON.stringify(overview.data));
  const started = await call('start_workflow', { template: 'Procurement request', title: 'Smoke', fields: { requester: 'Smoke', item: 'Paper' } });
  if (started.error) fail(started.data);
  const done = await call('update_task', { workflow: started.data.id, task_id: 's1t1', status: 'done' });
  if (done.error) fail(done.data);
  const doc = await call('write_document', { path: `${started.data.folder}/Agent notes.md`, content: '# Notes\n' });
  if (doc.error) fail(doc.data);
  if (!readFileSync(join(workspace, started.data.folder, 'workflow.md'), 'utf8').includes('by: mcp-smoke')) fail('no activity line');
  const denied = await call('write_document', { path: 'SOPs/Procurement.md', content: 'x' });
  if (!denied.error) fail('wrote into SOPs/');
  console.log('MCP SMOKE OK');
} catch (err) {
  fail(err.message);
} finally {
  clearTimeout(timer);
  await client.close().catch(() => {});
  rmSync(workspace, { recursive: true, force: true });
}
