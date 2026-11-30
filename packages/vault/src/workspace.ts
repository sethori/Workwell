import { readdir } from 'node:fs/promises';
import {
  addActivity,
  assigneeLabel,
  ATTACHMENTS_DIR,
  DIRS,
  fillPlaceholders,
  groupName,
  isNotePath,
  nextWorkflowId,
  noteName,
  ORG_FILE,
  orgToMarkdown,
  parseOrg,
  parseTemplate,
  parseWorkflow,
  personName,
  placeholderValues,
  safeFileName,
  startWorkflow,
  TEMPLATE_FILE,
  templateToMarkdown,
  updateTask,
  updateWorkflow,
  WORKFLOW_FILE,
  workflowToMarkdown,
  type Org,
  type StartWorkflowInput,
  type TaskPatch,
  type Template,
  type TemplateItem,
  type Workflow,
  type WorkflowItem,
  type WorkflowPatch,
} from '@workwell/shared';
import { Vault, VaultError } from './vault.js';

/** Who made a change, for the activity feed. */
export interface Actor {
  by?: string;
}

/**
 * Workflows, templates and the org chart, on top of a Vault. Every change is
 * read, applied and written back with the version just read, so an edit made
 * at the same moment by someone else (an agent, a sync tool) is never lost:
 * the write is retried on the new content instead.
 */
export class Workspace {
  constructor(readonly vault: Vault) {}

  private async subdirs(dir: string): Promise<string[]> {
    const items = await readdir(this.vault.resolve(dir), { withFileTypes: true }).catch(() => []);
    return items
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => `${dir}/${d.name}`)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  // ---------------------------------------------------------------- org chart

  async org(): Promise<Org> {
    if (!(await this.vault.exists(ORG_FILE))) return { groups: [], people: [], extra: {} };
    return parseOrg((await this.vault.read(ORG_FILE)).content).org;
  }

  async saveOrg(org: Org): Promise<void> {
    const ids = new Set(org.groups.map((g) => g.id));
    if (ids.size !== org.groups.length) throw new VaultError('invalid', 'Two groups have the same id');
    if (new Set(org.people.map((p) => p.id)).size !== org.people.length) throw new VaultError('invalid', 'Two people have the same id');
    await this.change(ORG_FILE, (content) => {
      const { body } = content === null ? { body: '# Org chart\n' } : parseOrg(content);
      return orgToMarkdown(org, body);
    });
  }

  // ---------------------------------------------------------------- templates

  async templates(): Promise<TemplateItem[]> {
    const out: TemplateItem[] = [];
    for (const dir of await this.subdirs(DIRS.templates)) {
      const file = `${dir}/${TEMPLATE_FILE}`;
      if (!(await this.vault.exists(file))) continue;
      const { template } = parseTemplate((await this.vault.read(file)).content, dir.split('/').pop());
      out.push({ dir, template, documents: await this.documentsIn(dir, TEMPLATE_FILE) });
    }
    return out;
  }

  async template(dir: string): Promise<TemplateItem> {
    const clean = this.inside(dir, DIRS.templates);
    const { template } = parseTemplate((await this.vault.read(`${clean}/${TEMPLATE_FILE}`)).content, clean.split('/').pop());
    return { dir: clean, template, documents: await this.documentsIn(clean, TEMPLATE_FILE) };
  }

  /** Markdown documents directly in a folder, other than its own definition file. */
  private async documentsIn(dir: string, skip: string): Promise<string[]> {
    const items = await readdir(this.vault.resolve(dir), { withFileTypes: true }).catch(() => []);
    return items
      .filter((d) => d.isFile() && isNotePath(d.name) && d.name !== skip && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  async createTemplate(name: string): Promise<string> {
    const dir = await this.vault.uniquePath(DIRS.templates, safeFileName(name));
    const template: Template = {
      name: name.trim() || 'New workflow',
      prefix: '',
      fields: [],
      stages: [{ name: 'Start', tasks: [] }],
      owner: {},
      extra: {},
    };
    template.prefix = parseTemplate(templateToMarkdown(template, '')).template.prefix;
    await this.vault.write(`${dir}/${TEMPLATE_FILE}`, templateToMarkdown(template, ''), { create: true });
    return dir;
  }

  async saveTemplate(dir: string, template: Template): Promise<void> {
    const clean = this.inside(dir, DIRS.templates);
    if (!template.name.trim()) throw new VaultError('invalid', 'A template needs a name');
    await this.change(`${clean}/${TEMPLATE_FILE}`, (content) => templateToMarkdown(template, content === null ? '' : parseTemplate(content).body));
  }

  // ---------------------------------------------------------------- workflows

  async workflows(): Promise<WorkflowItem[]> {
    const out: WorkflowItem[] = [];
    for (const dir of await this.subdirs(DIRS.workflows)) {
      const file = `${dir}/${WORKFLOW_FILE}`;
      const content = await this.vault
        .read(file)
        .then((r) => r.content)
        .catch(() => null);
      if (content !== null) out.push({ dir, workflow: parseWorkflow(content, dir.split('/').pop()).workflow });
    }
    return out;
  }

  async workflow(dir: string): Promise<WorkflowItem> {
    const clean = this.inside(dir, DIRS.workflows);
    const { content } = await this.vault.read(`${clean}/${WORKFLOW_FILE}`);
    return { dir: clean, workflow: parseWorkflow(content, clean.split('/').pop()).workflow };
  }

  /**
   * Starts a workflow from a template: a new folder named "<ID> <Title>" with
   * workflow.md, the template's documents (placeholders filled in) and a copy
   * of its attachments. Returns the folder.
   */
  async start(templateDir: string, input: StartWorkflowInput, actor: Actor = {}): Promise<string> {
    const { template, documents, dir: tdir } = await this.template(templateDir);
    const title = input.title.trim();
    if (!title) throw new VaultError('invalid', 'A workflow needs a title');
    for (const f of template.fields) {
      if (f.required && !input.fields?.[f.key]?.trim()) throw new VaultError('invalid', `${f.label} is required`);
    }
    const ids = (await this.workflows()).map((w) => w.workflow.id);
    const id = nextWorkflowId(template.prefix, ids);
    const dir = await this.vault.uniquePath(DIRS.workflows, safeFileName(`${id} ${title}`));
    const workflow = startWorkflow(template, { id, title, fields: input.fields, owner: input.owner, due: input.due, by: actor.by });
    const org = await this.org();
    const values = placeholderValues(workflow, { person: personName(org, workflow.owner.person), group: groupName(org, workflow.owner.group) });
    for (const doc of documents) {
      const { content } = await this.vault.read(`${tdir}/${doc}`);
      await this.vault.write(`${dir}/${doc}`, fillPlaceholders(content, values), { create: true });
    }
    if (await this.vault.exists(`${tdir}/${ATTACHMENTS_DIR}`)) {
      await this.vault.importPaths([this.vault.resolve(`${tdir}/${ATTACHMENTS_DIR}`)], dir);
    }
    if (!documents.includes('Notes.md')) await this.vault.write(`${dir}/Notes.md`, `# Notes on ${id}\n\n`, { create: true });
    const intro = template.description ? `${template.description}\n` : '';
    await this.vault.write(`${dir}/${WORKFLOW_FILE}`, workflowToMarkdown(workflow, intro), { create: true });
    return dir;
  }

  async updateTask(dir: string, taskId: string, patch: TaskPatch, actor: Actor = {}): Promise<Workflow> {
    const org = await this.org();
    const label = (a: { group?: string; person?: string }) => (a.person || a.group ? assigneeLabel(org, a) : 'nobody');
    return this.changeWorkflow(dir, (w) => updateTask(w, taskId, patch, { by: actor.by, label }));
  }

  async updateWorkflow(dir: string, patch: WorkflowPatch, actor: Actor = {}): Promise<Workflow> {
    return this.changeWorkflow(dir, (w) => updateWorkflow(w, patch, { by: actor.by }));
  }

  async comment(dir: string, text: string, actor: Actor = {}): Promise<Workflow> {
    if (!text.trim()) throw new VaultError('invalid', 'Write something first');
    return this.changeWorkflow(dir, (w) => addActivity(w, text, { by: actor.by }));
  }

  /** Documents and other files in a workflow folder (workspace paths), not counting workflow.md. */
  async filesOf(dir: string): Promise<string[]> {
    const clean = this.inside(dir, DIRS.workflows);
    const entries = await this.vault.list(clean);
    return entries.filter((e) => e.kind !== 'dir' && e.path !== `${clean}/${WORKFLOW_FILE}`).map((e) => e.path);
  }

  /** Finds a workflow by its id (PR-0001) or folder. */
  async resolveWorkflow(ref: string): Promise<string> {
    const clean = ref.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(new RegExp(`/${WORKFLOW_FILE}$`), '');
    if (clean.startsWith(`${DIRS.workflows}/`) && (await this.vault.exists(`${clean}/${WORKFLOW_FILE}`))) return clean;
    const all = await this.workflows();
    const hit = all.find((w) => w.workflow.id.toLowerCase() === clean.toLowerCase()) ?? all.find((w) => noteName(w.dir).toLowerCase() === clean.toLowerCase());
    if (!hit) throw new VaultError('not_found', `No workflow ${ref}`);
    return hit.dir;
  }

  // ---------------------------------------------------------------- helpers

  private async changeWorkflow(dir: string, fn: (w: Workflow) => Workflow): Promise<Workflow> {
    const clean = this.inside(dir, DIRS.workflows);
    let result: Workflow | null = null;
    await this.change(`${clean}/${WORKFLOW_FILE}`, (content) => {
      if (content === null) throw new VaultError('not_found', `${clean} has no ${WORKFLOW_FILE}`);
      const { workflow, body } = parseWorkflow(content, clean.split('/').pop());
      result = fn(workflow);
      return workflowToMarkdown(result, body);
    });
    return result!;
  }

  /** Read, change, write with the version read. If someone else wrote in between, try again on their version. */
  private async change(path: string, fn: (content: string | null) => string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const current = (await this.vault.exists(path)) ? await this.vault.read(path) : null;
      const next = fn(current?.content ?? null);
      try {
        await this.vault.write(path, next, current ? { expectedVersion: current.version } : { create: true });
        return;
      } catch (err) {
        if (attempt < 3 && err instanceof VaultError && (err.code === 'conflict' || err.code === 'exists')) continue;
        throw err;
      }
    }
  }

  /** A folder directly inside `top` (Workflows/X, Templates/Y), checked. */
  private inside(dir: string, top: string): string {
    const clean = dir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const parts = clean.split('/');
    if (parts.length !== 2 || parts[0] !== top || !parts[1] || parts[1].startsWith('.') || parts[1] === '..') {
      throw new VaultError('invalid', `${dir} is not a folder in ${top}/`);
    }
    this.vault.resolve(clean);
    return clean;
  }
}
