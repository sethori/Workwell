/**
 * The calls the web app can make to the desktop app, shared by the main
 * process (which implements them), the preload script (which exposes them as
 * window.thoughtwell) and the web app (which types them).
 */
import type { FileKind, Section } from './layout.js';
import type { Org } from './org.js';
import type { Assignee, TaskPatch, Template, Workflow, WorkflowPatch } from './workflow.js';

export interface Entry {
  /** Workspace-relative, forward slashes. */
  path: string;
  name: string;
  kind: 'dir' | FileKind;
  size: number;
  /** Modified time in milliseconds. */
  mtime: number;
}

export interface SearchHit {
  path: string;
  section: Section | null;
  kind: FileKind;
  title: string;
  summary?: string;
  tags: string[];
  snippet: string;
  score: number;
}

export interface WorkspaceInfo {
  root: string;
  version: string;
  /** The app's own settings and logs folder (not the workspace). */
  appData: string;
  /** Command and arguments that start this app as an MCP server for agents. */
  mcpCommand: string[];
  /** Your name, as written in workflow activity. */
  userName: string;
  platform: string;
}

/** A workflow and where it lives (its folder). */
export interface WorkflowItem {
  dir: string;
  workflow: Workflow;
}

/** A template, its folder and the document templates in it (file names). */
export interface TemplateItem {
  dir: string;
  template: Template;
  documents: string[];
}

export interface StartWorkflowInput {
  title: string;
  fields?: Record<string, string>;
  owner?: Assignee;
  due?: string;
}

export interface UpdateStatus {
  /**
   * idle: not checked yet. current: this is the latest release. available: a newer release exists
   * but can't be installed here (see message). ready: the update is in place (or, on Windows,
   * downloaded and installs when you quit); it runs on the next start. unsupported: this copy can't
   * update itself (development).
   */
  state: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'unsupported';
  current: string;
  latest?: string;
  /** 0 to 1 while downloading. */
  progress?: number;
  notes?: string;
  releaseUrl?: string;
  message?: string;
  /** When the last check finished, in milliseconds. */
  checkedAt?: number;
  /** Check (and download) when the app opens. */
  auto: boolean;
}

export interface Bridge {
  info(): Promise<WorkspaceInfo>;
  setUserName(name: string): Promise<void>;
  updateStatus(): Promise<UpdateStatus>;
  /** Looks for a newer release and, if there is one, downloads and installs it for the next start. */
  checkForUpdates(): Promise<UpdateStatus>;
  setUpdateOptions(options: { auto?: boolean }): Promise<UpdateStatus>;
  /** Restarts into the installed update. */
  restartToUpdate(): Promise<void>;
  onUpdate(fn: (status: UpdateStatus) => void): () => void;

  // Workflows, templates and the org chart.
  workflows(): Promise<WorkflowItem[]>;
  workflow(dir: string): Promise<WorkflowItem>;
  startWorkflow(templateDir: string, input: StartWorkflowInput): Promise<string>;
  updateTask(dir: string, taskId: string, patch: TaskPatch): Promise<Workflow>;
  updateWorkflow(dir: string, patch: WorkflowPatch): Promise<Workflow>;
  addComment(dir: string, text: string): Promise<Workflow>;
  templates(): Promise<TemplateItem[]>;
  createTemplate(name: string): Promise<string>;
  /** Saves a template's structure; its description (the file's body) is kept. */
  saveTemplate(dir: string, template: Template): Promise<void>;
  org(): Promise<Org>;
  saveOrg(org: Org): Promise<void>;

  // Files.
  list(): Promise<Entry[]>;
  /** version identifies this state of the file; pass it back to write. */
  read(path: string): Promise<{ content: string; version: string }>;
  /** expectedVersion: refuse if the file changed since it was read (null to skip the check). */
  write(path: string, content: string, expectedVersion: string | null): Promise<{ version: string }>;
  createNote(dir: string, title: string, body?: string): Promise<string>;
  createFolder(dir: string, name: string): Promise<string>;
  move(from: string, to: string): Promise<string>;
  /** Moves to the system trash, so it can be restored. */
  trash(path: string): Promise<void>;
  saveAttachment(notePath: string, fileName: string, bytes: Uint8Array): Promise<{ path: string; link: string }>;
  importPaths(absPaths: string[], destDir: string): Promise<string[]>;
  /** Shows a file picker and copies what was picked into destDir. */
  pickAndImport(destDir: string): Promise<string[]>;
  /** Saves a document as a PDF wherever you choose. Resolves to the saved path, or null if cancelled. */
  exportPdf(path: string): Promise<string | null>;
  /** The real path of a file dropped onto the window. */
  pathForFile(file: File): string;
  search(query: string, section?: Section): Promise<SearchHit[]>;
  backlinks(path: string): Promise<SearchHit[]>;
  resolveLink(target: string, fromPath?: string): Promise<string | null>;
  reveal(path: string): Promise<void>;
  openWithDefaultApp(path: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** Asks for another workspace folder, then reloads the app on it. */
  chooseWorkspace(): Promise<void>;
  copyText(text: string): Promise<void>;
  /** Paths changed on disk by anyone (you, an agent, a sync tool). */
  onChange(fn: (paths: string[]) => void): () => void;
  /** Menu commands such as "new-workflow", "search". */
  onCommand(fn: (command: string) => void): () => void;
}

/** Every call goes through one channel each; failures come back as data so the error code survives. */
export type Reply<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export const CALLS = [
  'info',
  'setUserName',
  'updateStatus',
  'checkForUpdates',
  'setUpdateOptions',
  'restartToUpdate',
  'workflows',
  'workflow',
  'startWorkflow',
  'updateTask',
  'updateWorkflow',
  'addComment',
  'templates',
  'createTemplate',
  'saveTemplate',
  'org',
  'saveOrg',
  'list',
  'read',
  'write',
  'createNote',
  'createFolder',
  'move',
  'trash',
  'saveAttachment',
  'importPaths',
  'pickAndImport',
  'exportPdf',
  'search',
  'backlinks',
  'resolveLink',
  'reveal',
  'openWithDefaultApp',
  'openUrl',
  'chooseWorkspace',
  'copyText',
] as const satisfies readonly (keyof Bridge)[];

export type Call = (typeof CALLS)[number];

/** Errors reach the page as "[code] message". parseError reads them back. */
export function errorMessage(code: string, message: string): string {
  return `[${code}] ${message}`;
}

export function parseError(err: unknown): { code: string; message: string } {
  const raw = String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
  const m = /^\[([a-z_]+)\] ([\s\S]*)$/.exec(raw);
  return m ? { code: m[1]!, message: m[2]! } : { code: 'error', message: raw };
}
