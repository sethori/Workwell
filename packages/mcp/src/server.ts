/**
 * The Thoughtwell MCP server: lets AI agents work with the owner's workflows
 * through tools instead of raw file access. Agents can read everything, start
 * workflows, update tasks and write documents inside Workflows/. They can't
 * change templates, SOPs or the org chart, and nothing is ever deleted. These
 * are the workspace's AGENTS.md rules, enforced.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  AGENTS_FILE,
  assigneeLabel,
  currentStageName,
  DIRS,
  fileKind,
  isOverdue,
  openTasks,
  ORG_FILE,
  peopleIn,
  progress,
  SECTIONS,
  TASK_STATUSES,
  WORKFLOW_FILE,
  WORKFLOW_STATUSES,
  workflowDirOf,
  type Org,
  type WorkflowItem,
} from '@notes/shared';
import { VaultError, type VaultService } from '@notes/vault';

export const SERVER_NAME = 'thoughtwell';

const INSTRUCTIONS = `Thoughtwell holds the owner's workflows: processes such as procurement requests, each with stages, tasks, assignees, due dates and its own documents.
- ${DIRS.workflows}/<ID Title>/ is one workflow: ${WORKFLOW_FILE} (managed through the tools below) plus its documents.
- ${DIRS.templates}/ defines kinds of workflow; ${DIRS.sops}/ holds standard operating procedures; ${ORG_FILE} lists groups and people (tasks are assigned by their ids).
- Start with workspace_overview. Use get_workflow to see a workflow's tasks and documents, update_task to change a task (status, assignee, due date, note), comment to log what you did, and read_document / write_document for its documents.
- You may write only documents inside ${DIRS.workflows}/<workflow>/ (not ${WORKFLOW_FILE} directly). Templates, SOPs and the org chart are read-only for you. Nothing can be deleted.
The workspace's ${AGENTS_FILE} has the full conventions.`;

const MAX_READ = 512 * 1024;

function ok(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}

function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** Normalizes a workspace path from an agent: forward slashes, no leading or trailing slash. */
function clean(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** Agents may write only inside a workflow folder, never workflow.md itself, and never hidden files. */
export function assertWritable(path: string): void {
  const dir = workflowDirOf(path);
  if (!dir || path === dir) {
    throw new VaultError('protected', `Agents can only write documents inside a workflow folder (${DIRS.workflows}/<workflow>/). Templates, SOPs and the org chart are the owner's.`);
  }
  if (path === `${dir}/${WORKFLOW_FILE}`) throw new VaultError('protected', `Change ${WORKFLOW_FILE} with update_task, update_workflow and comment.`);
  if (path.split('/').some((p) => p.startsWith('.') || p === '..')) throw new VaultError('invalid', 'Hidden files and ".." are not allowed');
}

/** Runs a tool body, turning workspace errors into tool errors the agent can read. */
async function guard(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    const code = err instanceof VaultError ? `${err.code}: ` : '';
    return fail(code + (err as Error).message);
  }
}

export interface ServerOptions {
  /** The agent's name for the activity feed, when the client does not say. */
  agentName?: string;
  version?: string;
}

/** A workflow as agents see it in lists. */
function summary(item: WorkflowItem, org: Org) {
  const w = item.workflow;
  const p = progress(w);
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: w.id,
    folder: item.dir,
    title: w.title,
    template: w.template,
    status: w.status,
    stage: currentStageName(w),
    progress: `${p.done}/${p.total}`,
    owner: assigneeLabel(org, w.owner),
    due: w.due,
    open_tasks: openTasks(w).map((t) => ({ id: t.id, title: t.title, assigned: assigneeLabel(org, t), due: t.due, overdue: isOverdue(t.due, today) || undefined })),
  };
}

export function createServer(service: VaultService, opts: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: opts.version ?? '0.0.0' }, { instructions: INSTRUCTIONS });
  const { vault, index, workspace } = service;

  /** Who is acting: the client's name (claude-code, cursor…) unless the agent names itself. */
  const agent = (given?: string) => ({
    by: (given || opts.agentName || server.server.getClientVersion()?.name || 'agent').replace(/[^\w .@-]+/g, '').slice(0, 60) || 'agent',
  });

  const touched = async (dir: string) => service.touched(`${dir}/${WORKFLOW_FILE}`);

  // ---------------------------------------------------------------- overview and lists

  server.registerTool(
    'workspace_overview',
    {
      title: 'Workspace overview',
      description: 'Start here. The layout and rules, the templates you can start workflows from, active workflows with their open tasks, and the org chart groups.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      guard(async () => {
        const [org, templates, workflows] = await Promise.all([workspace.org(), workspace.templates(), workspace.workflows()]);
        const active = workflows.filter((w) => w.workflow.status === 'active' || w.workflow.status === 'on-hold');
        return ok({
          root: vault.root,
          rules: `Read anything. Write documents only inside ${DIRS.workflows}/<workflow>/; change workflows through update_task, update_workflow and comment. Nothing can be deleted. Full conventions: read_document("${AGENTS_FILE}").`,
          templates: templates.map((t) => ({ folder: t.dir, name: t.template.name, description: t.template.description, fields: t.template.fields })),
          workflows: { active: active.map((w) => summary(w, org)), done: workflows.filter((w) => w.workflow.status === 'done').length, cancelled: workflows.filter((w) => w.workflow.status === 'cancelled').length },
          groups: org.groups.map((g) => ({ id: g.id, name: g.name, parent: g.parent })),
          people: org.people.length,
        });
      }),
  );

  server.registerTool(
    'list_workflows',
    {
      title: 'List workflows',
      description: 'Workflows with their current stage, progress and open tasks. Filter by status, template name, or who the open tasks are assigned to.',
      inputSchema: {
        status: z.enum(WORKFLOW_STATUSES as [string, ...string[]]).optional(),
        template: z.string().optional().describe('Template name, for example "Procurement request"'),
        assigned_to: z.string().optional().describe('A person or group id from the org chart: only workflows with an open task for them'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status, template, assigned_to }) =>
      guard(async () => {
        const org = await workspace.org();
        const list = (await workspace.workflows()).filter(
          (w) =>
            (!status || w.workflow.status === status) &&
            (!template || w.workflow.template?.toLowerCase() === template.toLowerCase()) &&
            (!assigned_to || openTasks(w.workflow).some((t) => t.person === assigned_to || t.group === assigned_to)),
        );
        return ok(list.map((w) => summary(w, org)));
      }),
  );

  server.registerTool(
    'get_workflow',
    {
      title: 'Get a workflow',
      description: 'Everything about one workflow: fields, every stage and task (with ids for update_task), activity, and the documents in its folder.',
      inputSchema: { workflow: z.string().describe('Its id (PR-0001) or folder (Workflows/PR-0001 Laptops)') },
      annotations: { readOnlyHint: true },
    },
    ({ workflow }) =>
      guard(async () => {
        const dir = await workspace.resolveWorkflow(workflow);
        const [{ workflow: w }, files, org] = await Promise.all([workspace.workflow(dir), workspace.filesOf(dir), workspace.org()]);
        return ok({
          folder: dir,
          ...w,
          extra: undefined,
          stage: currentStageName(w),
          owner: { ...w.owner, label: assigneeLabel(org, w.owner) },
          stages: w.stages.map((s) => ({ ...s, tasks: s.tasks.map((t) => ({ ...t, assigned: assigneeLabel(org, t) })) })),
          files,
        });
      }),
  );

  server.registerTool(
    'list_templates',
    {
      title: 'List templates',
      description: 'The kinds of workflow that can be started, with their fields, stages, tasks and documents.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () => guard(async () => ok((await workspace.templates()).map((t) => ({ folder: t.dir, ...t.template, extra: undefined, documents: t.documents })))),
  );

  server.registerTool(
    'get_org',
    {
      title: 'Org chart',
      description: 'Groups (with parents) and people (with their groups). Use these ids to assign tasks.',
      inputSchema: { group: z.string().optional().describe('Only people in this group or the groups below it') },
      annotations: { readOnlyHint: true },
    },
    ({ group }) =>
      guard(async () => {
        const org = await workspace.org();
        return ok({ groups: org.groups, people: group ? peopleIn(org, group) : org.people });
      }),
  );

  // ---------------------------------------------------------------- changing workflows

  server.registerTool(
    'start_workflow',
    {
      title: 'Start a workflow',
      description: 'Starts a workflow from a template: makes its folder, fills in its documents from the fields, and starts the first stage. Returns the new folder.',
      inputSchema: {
        template: z.string().describe('Template name or folder'),
        title: z.string(),
        fields: z.record(z.string(), z.string()).optional().describe('Values for the template fields, by key'),
        owner_group: z.string().optional(),
        owner_person: z.string().optional(),
        due: z.string().optional().describe('YYYY-MM-DD'),
        agent: z.string().optional().describe('Your name for the activity feed'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (a) =>
      guard(async () => {
        const all = await workspace.templates();
        const t = all.find((x) => x.dir === clean(a.template) || x.template.name.toLowerCase() === a.template.trim().toLowerCase());
        if (!t) return fail(`No template ${a.template}. Templates: ${all.map((x) => x.template.name).join(', ')}`);
        const owner = a.owner_group || a.owner_person ? { group: a.owner_group, person: a.owner_person } : undefined;
        const dir = await workspace.start(t.dir, { title: a.title, fields: a.fields, owner, due: a.due }, agent(a.agent));
        await service.touched(dir);
        const { workflow } = await workspace.workflow(dir);
        return ok({ folder: dir, id: workflow.id, files: await workspace.filesOf(dir) });
      }),
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update a task',
      description:
        'Changes one task: status (done means approved for approval tasks), who it is assigned to (group and/or person ids; "" to clear), due date or a note. Finishing the last task in a stage starts the next stage; finishing all completes the workflow. Logged in the activity feed.',
      inputSchema: {
        workflow: z.string().describe('Id or folder'),
        task_id: z.string().describe('From get_workflow, for example s2t1'),
        status: z.enum(TASK_STATUSES as [string, ...string[]]).optional(),
        group: z.string().optional(),
        person: z.string().optional(),
        due: z.string().optional().describe('YYYY-MM-DD, or "" to clear'),
        note: z.string().optional(),
        agent: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (a) =>
      guard(async () => {
        const dir = await workspace.resolveWorkflow(a.workflow);
        const w = await workspace.updateTask(
          dir,
          a.task_id,
          { status: a.status as never, group: a.group, person: a.person, due: a.due === undefined ? undefined : a.due || null, note: a.note },
          agent(a.agent),
        );
        await touched(dir);
        const org = await workspace.org();
        return ok(summary({ dir, workflow: w }, org));
      }),
  );

  server.registerTool(
    'update_workflow',
    {
      title: 'Update a workflow',
      description: 'Changes a workflow as a whole: status (active, on-hold, done, cancelled), title, due date, owner, or field values.',
      inputSchema: {
        workflow: z.string(),
        status: z.enum(WORKFLOW_STATUSES as [string, ...string[]]).optional(),
        title: z.string().optional(),
        due: z.string().optional(),
        owner_group: z.string().optional(),
        owner_person: z.string().optional(),
        fields: z.record(z.string(), z.string()).optional(),
        agent: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (a) =>
      guard(async () => {
        const dir = await workspace.resolveWorkflow(a.workflow);
        const current = (await workspace.workflow(dir)).workflow;
        const owner = a.owner_group !== undefined || a.owner_person !== undefined ? { group: a.owner_group ?? current.owner.group, person: a.owner_person ?? current.owner.person } : undefined;
        const w = await workspace.updateWorkflow(dir, { status: a.status as never, title: a.title, due: a.due === undefined ? undefined : a.due || null, owner, fields: a.fields }, agent(a.agent));
        await touched(dir);
        return ok(summary({ dir, workflow: w }, await workspace.org()));
      }),
  );

  server.registerTool(
    'comment',
    {
      title: 'Comment on a workflow',
      description: "Adds a line to a workflow's activity feed: what you did or found, for the owner to see.",
      inputSchema: { workflow: z.string(), text: z.string(), agent: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (a) =>
      guard(async () => {
        const dir = await workspace.resolveWorkflow(a.workflow);
        await workspace.comment(dir, a.text, agent(a.agent));
        await touched(dir);
        return ok({ folder: dir });
      }),
  );

  // ---------------------------------------------------------------- documents

  server.registerTool(
    'search',
    {
      title: 'Search',
      description: 'Full-text search over workflows, their documents, templates, SOPs and the org chart.',
      inputSchema: { query: z.string(), section: z.enum(SECTIONS as [string, ...string[]]).optional(), limit: z.number().int().min(1).max(50).default(15) },
      annotations: { readOnlyHint: true },
    },
    ({ query, section, limit }) => guard(async () => ok(index.search(query, { section: section as never, limit }))),
  );

  server.registerTool(
    'list_files',
    {
      title: 'List files',
      description: 'Files and folders in a workspace folder.',
      inputSchema: {
        folder: z.string().default(DIRS.workflows).describe('For example "SOPs" or "Workflows/PR-0001 Laptops". Use "" for the root.'),
        recursive: z.boolean().default(false),
      },
      annotations: { readOnlyHint: true },
    },
    ({ folder, recursive }) =>
      guard(async () => {
        const dir = clean(folder);
        const prefix = dir ? dir + '/' : '';
        const entries = (await vault.list(dir)).filter((e) => recursive || !e.path.slice(prefix.length).includes('/'));
        return ok(entries.map((e) => ({ path: e.path, kind: e.kind, bytes: e.size, modified: new Date(e.mtime).toISOString() })));
      }),
  );

  server.registerTool(
    'read_document',
    {
      title: 'Read a document',
      description: 'Reads a Markdown document or other text file. Returns its text and `version` (pass it to write_document as expected_version to update it safely). For PDFs and other binary files use file_info.',
      inputSchema: { path: z.string() },
      annotations: { readOnlyHint: true },
    },
    ({ path }) =>
      guard(async () => {
        const p = clean(path);
        const kind = fileKind(p);
        if (kind !== 'note' && kind !== 'text' && kind !== 'sketch') return fail(`${p} is a ${kind} file, not text. Use file_info for its location on disk.`);
        const { content, version } = await vault.read(p);
        const truncated = content.length > MAX_READ;
        return ok({ path: p, version, truncated, content: truncated ? content.slice(0, MAX_READ) : content });
      }),
  );

  server.registerTool(
    'file_info',
    {
      title: 'File info',
      description: 'Where a file is on disk (to read a PDF or spreadsheet with your own tools), with its kind and size.',
      inputSchema: { path: z.string() },
      annotations: { readOnlyHint: true },
    },
    ({ path }) =>
      guard(async () => {
        const p = clean(path);
        const entry = (await vault.list(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')).find((e) => e.path === p);
        if (!entry) return fail(`${p} not found`);
        return ok({ path: p, absolute: vault.resolve(p), kind: entry.kind, bytes: entry.size, modified: new Date(entry.mtime).toISOString() });
      }),
  );

  server.registerTool(
    'write_document',
    {
      title: 'Write a document',
      description: `Creates or replaces a Markdown document inside a workflow folder (${DIRS.workflows}/<workflow>/…). To change an existing document, pass expected_version from read_document: the write is refused if the owner changed it since.`,
      inputSchema: {
        path: z.string().describe('For example "Workflows/PR-0001 Laptops/Vendor summary.md"'),
        content: z.string(),
        expected_version: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    ({ path, content, expected_version }) =>
      guard(async () => {
        const p = clean(path);
        assertWritable(p);
        if (!p.toLowerCase().endsWith('.md')) return fail('Documents must be .md files');
        const exists = await vault.exists(p);
        if (exists && !expected_version) return fail(`${p} exists. Read it first and pass its version as expected_version.`);
        const r = await vault.write(p, content, exists ? { expectedVersion: expected_version } : { create: true });
        await service.touched(p);
        return ok({ path: p, version: r.version });
      }),
  );

  // ---------------------------------------------------------------- prompts

  server.registerPrompt(
    'status_report',
    { title: 'Workflow status report', description: "What's active, what's overdue and what's waiting on whom." },
    async () => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: 'Using the thoughtwell tools (workspace_overview, then get_workflow where you need detail), write me a short status report: workflows by stage, overdue tasks with who they are assigned to, and anything blocked or on hold. Suggest next actions, but change nothing.',
          },
        },
      ],
    }),
  );

  return server;
}
