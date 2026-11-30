/**
 * The workspace's layout. A workspace is an ordinary folder of Markdown files:
 *
 *   Workflows/<ID Title>/workflow.md   one folder per workflow you run, with its documents
 *   Templates/<Name>/template.md       how a kind of workflow goes, with its document templates
 *   SOPs/                              standard operating procedures, any folders you like
 *   Org/Org chart.md                   groups and people, for assigning work
 *
 * Paths inside the workspace always use forward slashes.
 */
export const DIRS = {
  workflows: 'Workflows',
  templates: 'Templates',
  sops: 'SOPs',
  org: 'Org',
} as const;

export type Section = keyof typeof DIRS;
export const SECTIONS = Object.keys(DIRS) as Section[];

/** The file inside a workflow folder that holds its stages, tasks and fields. */
export const WORKFLOW_FILE = 'workflow.md';
/** The file inside a template folder that describes the workflow. */
export const TEMPLATE_FILE = 'template.md';
export const ORG_FILE = `${DIRS.org}/Org chart.md`;
export const AGENTS_FILE = 'AGENTS.md';
/** Attachments for a document live in this folder beside it. */
export const ATTACHMENTS_DIR = 'attachments';

export function sectionOf(path: string): Section | null {
  const top = path.split('/')[0];
  return (SECTIONS.find((s) => DIRS[s] === top) as Section | undefined) ?? null;
}

/** The workflow folder a path is in (Workflows/<folder>), or null. */
export function workflowDirOf(path: string): string | null {
  const parts = path.split('/');
  return parts[0] === DIRS.workflows && parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null;
}

/** The template folder a path is in (Templates/<folder>), or null. */
export function templateDirOf(path: string): string | null {
  const parts = path.split('/');
  return parts[0] === DIRS.templates && parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : null;
}

export function isNotePath(path: string): boolean {
  return /\.md$/i.test(path);
}

/** File name without folders or the .md extension. */
export function noteName(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.md$/i, '');
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/');
}

/** Resolves a link written in a document (relative to its folder) to a workspace path, or null if it leaves the workspace. */
export function resolveRelative(fromDir: string, link: string): string | null {
  let target = link;
  try {
    target = decodeURI(link);
  } catch {
    /* keep it as written */
  }
  const parts = (target.startsWith('/') ? [] : fromDir.split('/').filter(Boolean)).concat(target.split('/'));
  const out: string[] = [];
  for (const p of parts) {
    if (p === '' || p === '.') continue;
    if (p === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(p);
  }
  return out.join('/');
}

/** A file name that is safe on Linux, macOS and Windows. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 120)
    .trim();
  return cleaned || 'Untitled';
}

export type FileKind = 'note' | 'image' | 'pdf' | 'video' | 'audio' | 'text' | 'sketch' | 'office' | 'other';

const EXT: Record<string, FileKind> = {
  md: 'note',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', bmp: 'image',
  pdf: 'pdf',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', mkv: 'video', ogv: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', ogg: 'audio', flac: 'audio', aac: 'audio', opus: 'audio',
  txt: 'text', csv: 'text', tsv: 'text', json: 'text', yaml: 'text', yml: 'text', xml: 'text', html: 'text', htm: 'text',
  log: 'text', js: 'text', ts: 'text', py: 'text', sh: 'text', toml: 'text', ini: 'text',
  excalidraw: 'sketch',
  doc: 'office', docx: 'office', odt: 'office', rtf: 'office', xls: 'office', xlsx: 'office', ods: 'office', ppt: 'office', pptx: 'office', odp: 'office',
};

export function fileKind(path: string): FileKind {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  return EXT[ext] ?? 'other';
}
