import { createContext, useContext } from 'react';
import { sectionOf, type Entry, type Org, type OrgPerson } from '@workwell/shared';
import type { TemplateItem, WorkflowItem, WorkspaceInfo } from './vault';

/** The pages, one per button on the rail. */
export type View = 'home' | 'workflows' | 'templates' | 'sops' | 'org';

/** Where you are: a page, and optionally what is open on it (a workflow folder, a template folder or a file). */
export interface Nav {
  view: View;
  path?: string;
}

/** The page a workspace path belongs on. */
export function navFor(path: string): Nav {
  const s = sectionOf(path);
  return { view: s ?? 'home', path };
}

export interface AppData {
  info: WorkspaceInfo;
  org: Org;
  workflows: WorkflowItem[];
  templates: TemplateItem[];
  entries: Entry[];
  /** The latest batch of paths changed on disk, with a counter so repeats are noticed. */
  changed: { paths: string[]; n: number };
  /** The person in the org chart with your name, if there is one. */
  me: OrgPerson | undefined;
  open: (nav: Nav) => void;
  /** Opens a workspace path on the page it belongs to. */
  openPath: (path: string) => void;
  startWorkflow: (templateDir?: string) => void;
  notify: (msg: string) => void;
  /** Reloads workflows, templates and the org chart now (after a change the app made). */
  reload: () => Promise<void>;
}

export const DataContext = createContext<AppData | null>(null);

export function useData(): AppData {
  const d = useContext(DataContext);
  if (!d) throw new Error('useData outside the app');
  return d;
}

/** "3 days ago" style, for dates as YYYY-MM-DD. */
export function relativeDay(date: string | undefined, today: string): string {
  if (!date) return '';
  const ms = Date.parse(date + 'T00:00:00') - Date.parse(today + 'T00:00:00');
  const days = Math.round(ms / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 1 && days < 14) return `in ${days} days`;
  if (days < -1 && days > -14) return `${-days} days ago`;
  return new Date(date + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: days > 300 || days < -300 ? 'numeric' : undefined });
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts.at(-1)![0] : '')).toUpperCase();
}

/** A stable color for a person or group id. */
export function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 45%)`;
}
