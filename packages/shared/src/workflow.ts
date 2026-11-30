/**
 * Workflows and templates. A template says how a kind of work goes (a
 * procurement request: its stages, the tasks in each, who does them, which
 * documents and SOPs they use). Starting one makes a workflow: its own copy of
 * the stages and tasks, with status, assignees and due dates.
 *
 * Both are Markdown files whose YAML frontmatter holds the structure and whose
 * body is a free description. Keys are snake_case so they read well when edited
 * by hand. Keys the app doesn't know are kept and written back.
 */
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import { joinFrontmatter, splitFrontmatter } from './frontmatter.js';

export type FieldType = 'text' | 'longtext' | 'number' | 'money' | 'date';
export const FIELD_TYPES: FieldType[] = ['text', 'longtext', 'number', 'money', 'date'];

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
}

/** Who is responsible: a group from the org chart, a person, or both (ids from Org chart.md). */
export interface Assignee {
  group?: string;
  person?: string;
}

export interface TaskDef extends Assignee {
  title: string;
  description?: string;
  /** A document in the template folder (file name), copied into each workflow. */
  document?: string;
  /** A workspace path to the SOP that explains this task. */
  sop?: string;
  /** Days after the stage starts that this task is due. */
  due_in?: number;
  /** The task is a sign-off: done means approved. */
  approval?: boolean;
}

export interface StageDef {
  name: string;
  tasks: TaskDef[];
}

export interface Template {
  name: string;
  description?: string;
  /** Workflow ids start with this, for example PR → PR-0001. */
  prefix: string;
  fields: FieldDef[];
  stages: StageDef[];
  /** Who owns new workflows of this kind, unless changed when starting one. */
  owner: Assignee;
  /** Frontmatter keys the app doesn't use, kept as they were. */
  extra: Record<string, unknown>;
}

export type TaskStatus = 'todo' | 'doing' | 'done' | 'skipped';
export const TASK_STATUSES: TaskStatus[] = ['todo', 'doing', 'done', 'skipped'];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', doing: 'In progress', done: 'Done', skipped: 'Skipped' };

export type WorkflowStatus = 'active' | 'on-hold' | 'done' | 'cancelled';
export const WORKFLOW_STATUSES: WorkflowStatus[] = ['active', 'on-hold', 'done', 'cancelled'];
export const WORKFLOW_STATUS_LABEL: Record<WorkflowStatus, string> = { active: 'Active', 'on-hold': 'On hold', done: 'Done', cancelled: 'Cancelled' };

export interface Task extends TaskDef {
  id: string;
  status: TaskStatus;
  /** YYYY-MM-DD. */
  due?: string;
  done_at?: string;
  done_by?: string;
  /** A short note, such as why it was skipped or what was approved. */
  note?: string;
}

export interface Stage {
  name: string;
  started?: string;
  tasks: Task[];
}

export interface Activity {
  /** YYYY-MM-DD HH:MM, local time. */
  at: string;
  by?: string;
  text: string;
}

export interface Workflow {
  id: string;
  title: string;
  /** The template's name it was started from. */
  template?: string;
  status: WorkflowStatus;
  created: string;
  due?: string;
  closed?: string;
  owner: Assignee;
  fields: Record<string, string>;
  stages: Stage[];
  activity: Activity[];
  extra: Record<string, unknown>;
}

// ---------------------------------------------------------------- reading

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  return undefined;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function readYaml(frontmatter: string | null): Obj {
  if (!frontmatter) return {};
  try {
    const d = parseYaml(frontmatter);
    return isObj(d) ? d : {};
  } catch {
    return {};
  }
}

/** The same object without keys whose value is undefined, so parsed and built objects compare equal. */
function defined<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

function rest(d: Obj, known: string[]): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(d)) if (!known.includes(k)) out[k] = v;
  return out;
}

function readAssignee(d: Obj): Assignee {
  const a: Assignee = {};
  const g = str(d.group);
  const p = str(d.person);
  if (g) a.group = g;
  if (p) a.person = p;
  return a;
}

function readTaskDef(v: unknown): TaskDef | null {
  if (typeof v === 'string') return v.trim() ? { title: v.trim() } : null;
  if (!isObj(v)) return null;
  const title = str(v.title) ?? str(v.name);
  if (!title) return null;
  const t: TaskDef = { title, ...readAssignee(v) };
  const description = str(v.description);
  const document = str(v.document);
  const sop = str(v.sop);
  const dueIn = num(v.due_in);
  if (description) t.description = description;
  if (document) t.document = document;
  if (sop) t.sop = sop;
  if (dueIn !== undefined) t.due_in = Math.max(0, Math.round(dueIn));
  if (v.approval === true) t.approval = true;
  return t;
}

function readFields(v: unknown): FieldDef[] {
  const out: FieldDef[] = [];
  for (const f of list(v)) {
    if (typeof f === 'string' && f.trim()) out.push({ key: fieldKey(f), label: f.trim(), type: 'text' });
    else if (isObj(f)) {
      const label = str(f.label) ?? str(f.key);
      if (!label) continue;
      const type = FIELD_TYPES.includes(f.type as FieldType) ? (f.type as FieldType) : 'text';
      const def: FieldDef = { key: str(f.key) ?? fieldKey(label), label, type };
      if (f.required === true) def.required = true;
      out.push(def);
    }
  }
  return out;
}

/** "Vendor name" → "vendor_name": the key used in {{placeholders}} and workflow fields. */
export function fieldKey(label: string): string {
  return label.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'field';
}

export function parseTemplate(markdown: string, fallbackName = 'Untitled'): { template: Template; body: string } {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const d = readYaml(frontmatter);
  const stages: StageDef[] = list(d.stages)
    .filter(isObj)
    .map((s, i) => ({ name: str(s.name) ?? `Stage ${i + 1}`, tasks: list(s.tasks).map(readTaskDef).filter((t): t is TaskDef => Boolean(t)) }));
  const name = str(d.name) ?? str(d.title) ?? fallbackName;
  return {
    template: defined({
      name,
      description: str(d.description),
      prefix: (str(d.prefix) ?? initialsOf(name)).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'WF',
      fields: readFields(d.fields),
      stages,
      owner: isObj(d.owner) ? readAssignee(d.owner) : {},
      extra: rest(d, ['type', 'name', 'title', 'description', 'prefix', 'fields', 'stages', 'owner']),
    }),
    body,
  };
}

function readTask(v: unknown, fallbackId: string): Task | null {
  const def = readTaskDef(v);
  if (!def) return null;
  const d = isObj(v) ? v : {};
  const status = (TASK_STATUSES as unknown[]).includes(d.status) ? (d.status as TaskStatus) : 'todo';
  const t: Task = { ...def, id: str(d.id) ?? fallbackId, status };
  const due = str(d.due);
  const doneAt = str(d.done_at);
  const doneBy = str(d.done_by);
  const note = str(d.note);
  if (due) t.due = due;
  if (doneAt) t.done_at = doneAt;
  if (doneBy) t.done_by = doneBy;
  if (note) t.note = note;
  return t;
}

export function parseWorkflow(markdown: string, fallbackTitle = 'Untitled'): { workflow: Workflow; body: string } {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const d = readYaml(frontmatter);
  const seen = new Set<string>();
  const stages: Stage[] = list(d.stages)
    .filter(isObj)
    .map((s, si) => {
      const stage: Stage = {
        name: str(s.name) ?? `Stage ${si + 1}`,
        tasks: list(s.tasks)
          .map((t, ti) => readTask(t, `s${si + 1}t${ti + 1}`))
          .filter((t): t is Task => Boolean(t))
          .map((t) => {
            // Ids must be unique for updates to find the right task.
            let id = t.id;
            for (let n = 2; seen.has(id); n++) id = `${t.id}-${n}`;
            seen.add(id);
            return { ...t, id };
          }),
      };
      const started = str(s.started);
      if (started) stage.started = started;
      return stage;
    });
  const fields: Record<string, string> = {};
  if (isObj(d.fields)) for (const [k, v] of Object.entries(d.fields)) fields[k] = str(v) ?? '';
  const activity: Activity[] = list(d.activity)
    .map((a): Activity | null => {
      if (typeof a === 'string') return { at: '', text: a };
      if (!isObj(a) || !str(a.text)) return null;
      const by = str(a.by);
      return { at: str(a.at) ?? '', ...(by ? { by } : {}), text: str(a.text)! };
    })
    .filter((a): a is Activity => Boolean(a));
  const status = (WORKFLOW_STATUSES as unknown[]).includes(d.status) ? (d.status as WorkflowStatus) : 'active';
  return {
    workflow: defined({
      id: str(d.id) ?? '',
      title: str(d.title) ?? fallbackTitle,
      template: str(d.template),
      status,
      created: str(d.created) ?? '',
      due: str(d.due),
      closed: str(d.closed),
      owner: isObj(d.owner) ? readAssignee(d.owner) : {},
      fields,
      stages,
      activity,
      extra: rest(d, ['type', 'id', 'title', 'template', 'status', 'created', 'due', 'closed', 'owner', 'fields', 'stages', 'activity']),
    }),
    body,
  };
}

// ---------------------------------------------------------------- writing

/** Drops undefined and empty values so the YAML stays short. */
function compact<T extends object>(o: T): Partial<T> {
  const out: Obj = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (Array.isArray(v) && !v.length && k !== 'tasks') continue;
    if (isObj(v) && !Object.keys(v).length) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

const yaml = (data: Obj) => toYaml(data, { lineWidth: 0 }).trimEnd();

export function templateToMarkdown(t: Template, body: string): string {
  const data = compact({
    type: 'template',
    name: t.name,
    description: t.description,
    prefix: t.prefix,
    owner: compact(t.owner),
    fields: t.fields.map((f) => compact({ key: f.key, label: f.label, type: f.type === 'text' ? undefined : f.type, required: f.required })),
    stages: t.stages.map((s) => ({ name: s.name, tasks: s.tasks.map((task) => compact({ ...task })) })),
    ...t.extra,
  });
  return joinFrontmatter(yaml(data), body);
}

export function workflowToMarkdown(w: Workflow, body: string): string {
  const data = compact({
    type: 'workflow',
    id: w.id,
    title: w.title,
    template: w.template,
    status: w.status,
    created: w.created,
    due: w.due,
    closed: w.closed,
    owner: compact(w.owner),
    fields: w.fields,
    stages: w.stages.map((s) => compact({ name: s.name, started: s.started, tasks: s.tasks.map(({ id, title, status, ...rest }) => compact({ id, title, status, ...rest })) })),
    activity: w.activity.map((a) => compact({ at: a.at, by: a.by, text: a.text })),
    ...w.extra,
  });
  return joinFrontmatter(yaml(data), body);
}

// ---------------------------------------------------------------- dates

/** YYYY-MM-DD in local time. */
export function isoDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** YYYY-MM-DD HH:MM in local time. */
export function isoMinute(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${isoDate(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return isoDate(new Date(y!, m! - 1, d! + days));
}

// ---------------------------------------------------------------- what is going on

export const isFinished = (t: Task) => t.status === 'done' || t.status === 'skipped';

/** The stage being worked on: the first with an unfinished task. Equals stages.length when all are finished. */
export function currentStageIndex(w: Workflow): number {
  const i = w.stages.findIndex((s) => s.tasks.some((t) => !isFinished(t)));
  return i < 0 ? w.stages.length : i;
}

export function currentStageName(w: Workflow): string {
  if (w.status === 'done') return 'Complete';
  if (w.status === 'cancelled') return 'Cancelled';
  const i = currentStageIndex(w);
  return w.stages[i]?.name ?? 'Complete';
}

export function progress(w: Workflow): { done: number; total: number } {
  const tasks = w.stages.flatMap((s) => s.tasks);
  return { done: tasks.filter(isFinished).length, total: tasks.length };
}

/** Tasks that can be worked on now: unfinished ones in the current stage. */
export function openTasks(w: Workflow): Task[] {
  if (w.status !== 'active') return [];
  return w.stages[currentStageIndex(w)]?.tasks.filter((t) => !isFinished(t)) ?? [];
}

export function isOverdue(due: string | undefined, today = isoDate()): boolean {
  return Boolean(due && due < today);
}

export function findTask(w: Workflow, taskId: string): { stage: number; task: Task } | null {
  for (let s = 0; s < w.stages.length; s++) {
    const task = w.stages[s]!.tasks.find((t) => t.id === taskId);
    if (task) return { stage: s, task };
  }
  return null;
}

// ---------------------------------------------------------------- changes (each returns a new workflow)

const clone = (w: Workflow): Workflow => JSON.parse(JSON.stringify(w)) as Workflow;

function log(w: Workflow, text: string, by: string | undefined, now: Date): void {
  w.activity.push({ at: isoMinute(now), ...(by ? { by } : {}), text });
}

/** Starts a stage: notes the day and sets its tasks' due dates from due_in. */
function startStage(w: Workflow, index: number, today: string): void {
  const stage = w.stages[index];
  if (!stage || stage.started) return;
  stage.started = today;
  for (const t of stage.tasks) if (!t.due && t.due_in !== undefined) t.due = addDays(today, t.due_in);
}

/** After any change to tasks: start the stage that is now current, and close or reopen the workflow. */
function settle(w: Workflow, by: string | undefined, now: Date): void {
  const today = isoDate(now);
  const i = currentStageIndex(w);
  if (i < w.stages.length) {
    if (!w.stages[i]!.started) {
      startStage(w, i, today);
      if (i > 0) log(w, `Moved to stage “${w.stages[i]!.name}”`, by, now);
    }
    if (w.status === 'done') {
      w.status = 'active';
      delete w.closed;
      log(w, 'Reopened', by, now);
    }
  } else if (w.status === 'active' && w.stages.length) {
    w.status = 'done';
    w.closed = today;
    log(w, 'Completed', by, now);
  }
}

export interface StartInput {
  id: string;
  title: string;
  fields?: Record<string, string>;
  owner?: Assignee;
  due?: string;
  by?: string;
  now?: Date;
}

/** A new workflow from a template. Task documents are renamed by the caller if needed. */
export function startWorkflow(template: Template, input: StartInput): Workflow {
  const now = input.now ?? new Date();
  const fields: Record<string, string> = {};
  for (const f of template.fields) fields[f.key] = input.fields?.[f.key] ?? '';
  for (const [k, v] of Object.entries(input.fields ?? {})) if (!(k in fields)) fields[k] = v;
  const w: Workflow = {
    id: input.id,
    title: input.title,
    template: template.name,
    status: 'active',
    created: isoDate(now),
    owner: compact({ ...template.owner, ...input.owner }) as Assignee,
    fields,
    stages: template.stages.map((s, si) => ({
      name: s.name,
      tasks: s.tasks.map((t, ti) => ({ ...t, id: `s${si + 1}t${ti + 1}`, status: 'todo' as const })),
    })),
    activity: [],
    extra: {},
  };
  if (input.due) w.due = input.due;
  log(w, `Started from template “${template.name}”`, input.by, now);
  settle(w, input.by, now);
  return w;
}

export interface TaskPatch extends Partial<Assignee> {
  status?: TaskStatus;
  due?: string | null;
  note?: string | null;
  title?: string;
}

export function updateTask(w0: Workflow, taskId: string, patch: TaskPatch, opts: { by?: string; now?: Date; label?: (a: Assignee) => string } = {}): Workflow {
  const w = clone(w0);
  const now = opts.now ?? new Date();
  const found = findTask(w, taskId);
  if (!found) throw new Error(`No task ${taskId} in ${w.id || w.title}`);
  const t = found.task;
  const name = (a: Assignee) => (opts.label ? opts.label(a) : (a.person ?? a.group ?? 'nobody'));
  if (patch.title !== undefined && patch.title.trim() && patch.title.trim() !== t.title) {
    log(w, `Renamed task “${t.title}” to “${patch.title.trim()}”`, opts.by, now);
    t.title = patch.title.trim();
  }
  if (patch.group !== undefined || patch.person !== undefined) {
    const before = name({ group: t.group, person: t.person });
    if (patch.group !== undefined) {
      if (patch.group) t.group = patch.group;
      else delete t.group;
    }
    if (patch.person !== undefined) {
      if (patch.person) t.person = patch.person;
      else delete t.person;
    }
    const after = name({ group: t.group, person: t.person });
    if (before !== after) log(w, `Assigned “${t.title}” to ${after}`, opts.by, now);
  }
  if (patch.due !== undefined) {
    if (patch.due) t.due = patch.due;
    else delete t.due;
  }
  if (patch.note !== undefined) {
    if (patch.note) t.note = patch.note;
    else delete t.note;
  }
  if (patch.status && patch.status !== t.status) {
    const was = t.status;
    t.status = patch.status;
    if (isFinished(t)) {
      t.done_at = isoDate(now);
      if (opts.by) t.done_by = opts.by;
      else delete t.done_by;
    } else {
      delete t.done_at;
      delete t.done_by;
    }
    const verb =
      patch.status === 'done' ? (t.approval ? 'Approved' : 'Completed') : patch.status === 'skipped' ? 'Skipped' : patch.status === 'doing' ? 'Started' : isFinished({ ...t, status: was }) ? 'Reopened' : 'Reset';
    log(w, `${verb} “${t.title}”${patch.note ? `: ${patch.note}` : ''}`, opts.by, now);
  }
  settle(w, opts.by, now);
  return w;
}

export interface WorkflowPatch {
  title?: string;
  status?: WorkflowStatus;
  due?: string | null;
  owner?: Assignee;
  fields?: Record<string, string>;
}

export function updateWorkflow(w0: Workflow, patch: WorkflowPatch, opts: { by?: string; now?: Date } = {}): Workflow {
  const w = clone(w0);
  const now = opts.now ?? new Date();
  if (patch.title !== undefined && patch.title.trim() && patch.title.trim() !== w.title) {
    w.title = patch.title.trim();
    log(w, `Renamed to “${w.title}”`, opts.by, now);
  }
  if (patch.due !== undefined) {
    if (patch.due) w.due = patch.due;
    else delete w.due;
  }
  if (patch.owner) w.owner = compact(patch.owner) as Assignee;
  if (patch.fields) {
    const changed = Object.keys(patch.fields).filter((k) => (w.fields[k] ?? '') !== (patch.fields![k] ?? ''));
    w.fields = { ...w.fields, ...patch.fields };
    if (changed.length) log(w, `Updated ${changed.join(', ')}`, opts.by, now);
  }
  if (patch.status && patch.status !== w.status) {
    w.status = patch.status;
    if (patch.status === 'done' || patch.status === 'cancelled') w.closed = isoDate(now);
    else delete w.closed;
    log(w, `Marked ${WORKFLOW_STATUS_LABEL[patch.status].toLowerCase()}`, opts.by, now);
  }
  return w;
}

/** Adds a line to the activity feed, for comments and agents' notes. */
export function addActivity(w0: Workflow, text: string, opts: { by?: string; now?: Date } = {}): Workflow {
  const w = clone(w0);
  log(w, text.trim(), opts.by, opts.now ?? new Date());
  return w;
}

// ---------------------------------------------------------------- ids and placeholders

export function initialsOf(name: string): string {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length > 1 ? words.map((w) => w[0]).join('').slice(0, 4) : (words[0] ?? 'WF').slice(0, 3);
}

/** The next free id for a prefix: PR-0001, PR-0002… */
export function nextWorkflowId(prefix: string, existing: string[]): string {
  const re = new RegExp(`^${prefix.replace(/[^A-Za-z0-9]/g, '')}-(\\d+)$`, 'i');
  let max = 0;
  for (const id of existing) {
    const m = re.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(4, '0')}`;
}

/** Fills {{key}} placeholders in a document template. Unknown keys are left as written. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\p{L}\p{N}_]+)\s*\}\}/gu, (all, key: string) => (key in values ? values[key]! : all));
}

/** The values documents can use: every field, plus id, title, template, today and owner. */
export function placeholderValues(w: Workflow, names: { group?: string; person?: string } = {}): Record<string, string> {
  return {
    ...w.fields,
    id: w.id,
    title: w.title,
    template: w.template ?? '',
    today: isoDate(),
    created: w.created,
    owner: names.person ?? names.group ?? '',
  };
}
