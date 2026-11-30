/**
 * The org chart: groups (departments, teams, units) in a tree, and people who
 * belong to one or more groups. Stored as YAML frontmatter in Org/Org chart.md.
 * Workflows refer to groups and people by id, so renaming someone keeps their
 * assignments.
 */
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import { joinFrontmatter, splitFrontmatter } from './frontmatter.js';

export interface OrgGroup {
  id: string;
  name: string;
  /** The group this one sits under; none for the top. */
  parent?: string;
  /** What kind of group: Department, Team, Division… Free text. */
  kind?: string;
  /** The person who leads it. */
  lead?: string;
}

export interface OrgPerson {
  id: string;
  name: string;
  title?: string;
  email?: string;
  /** Group ids this person belongs to. */
  groups: string[];
}

export interface Org {
  groups: OrgGroup[];
  people: OrgPerson[];
  extra: Record<string, unknown>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.trim() || undefined : typeof v === 'number' ? String(v) : undefined);

/** "Jane Doe" → "jane-doe", made unique against `taken`. */
export function slugId(name: string, taken: Iterable<string> = []): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item';
  const used = new Set(taken);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function parseOrg(markdown: string): { org: Org; body: string } {
  const { frontmatter, body } = splitFrontmatter(markdown);
  let d: Obj = {};
  try {
    const parsed = frontmatter ? parseYaml(frontmatter) : {};
    if (isObj(parsed)) d = parsed;
  } catch {
    /* unreadable: an empty chart, and the file is left alone until saved */
  }
  const taken = new Set<string>();
  const groups: OrgGroup[] = [];
  for (const g of Array.isArray(d.groups) ? d.groups : []) {
    if (!isObj(g)) continue;
    const name = str(g.name);
    if (!name) continue;
    const id = str(g.id) && !taken.has(str(g.id)!) ? str(g.id)! : slugId(name, taken);
    taken.add(id);
    const group: OrgGroup = { id, name };
    const parent = str(g.parent);
    const kind = str(g.kind);
    const lead = str(g.lead);
    if (parent) group.parent = parent;
    if (kind) group.kind = kind;
    if (lead) group.lead = lead;
    groups.push(group);
  }
  // A parent that doesn't exist, or a loop, puts the group at the top.
  const ids = new Set(groups.map((g) => g.id));
  for (const g of groups) {
    if (g.parent && (!ids.has(g.parent) || g.parent === g.id)) delete g.parent;
  }
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    let up = g.parent;
    while (up) {
      if (seen.has(up)) {
        delete g.parent;
        break;
      }
      seen.add(up);
      up = groups.find((x) => x.id === up)?.parent;
    }
  }
  const people: OrgPerson[] = [];
  const takenPeople = new Set<string>();
  for (const p of Array.isArray(d.people) ? d.people : []) {
    if (!isObj(p)) continue;
    const name = str(p.name);
    if (!name) continue;
    const id = str(p.id) && !takenPeople.has(str(p.id)!) ? str(p.id)! : slugId(name, takenPeople);
    takenPeople.add(id);
    const raw = Array.isArray(p.groups) ? p.groups : str(p.group) ? [p.group] : [];
    const person: OrgPerson = { id, name, groups: raw.map(str).filter((x): x is string => Boolean(x && ids.has(x))) };
    const title = str(p.title);
    const email = str(p.email);
    if (title) person.title = title;
    if (email) person.email = email;
    people.push(person);
  }
  const extra: Obj = {};
  for (const [k, v] of Object.entries(d)) if (!['type', 'groups', 'people'].includes(k)) extra[k] = v;
  return { org: { groups, people, extra }, body };
}

export function orgToMarkdown(org: Org, body: string): string {
  const data = {
    type: 'org',
    groups: org.groups.map((g) => Object.fromEntries(Object.entries(g).filter(([, v]) => v !== undefined && v !== ''))),
    people: org.people.map((p) =>
      Object.fromEntries(Object.entries({ id: p.id, name: p.name, title: p.title, email: p.email, groups: p.groups }).filter(([, v]) => v !== undefined && v !== '')),
    ),
    ...org.extra,
  };
  return joinFrontmatter(toYaml(data, { lineWidth: 0 }).trimEnd(), body);
}

export interface TreeNode<T> {
  item: T;
  children: TreeNode<T>[];
}

/** Groups as a nested tree, each level sorted by name. */
export function groupTree(groups: OrgGroup[]): TreeNode<OrgGroup>[] {
  const byId = new Map<string, TreeNode<OrgGroup>>();
  for (const g of groups) byId.set(g.id, { item: g, children: [] });
  const roots: TreeNode<OrgGroup>[] = [];
  for (const node of byId.values()) {
    const parent = node.item.parent ? byId.get(node.item.parent) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const sort = (nodes: TreeNode<OrgGroup>[]) => {
    nodes.sort((a, b) => a.item.name.localeCompare(b.item.name));
    nodes.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

/** A group and every group under it. */
export function groupAndBelow(org: Org, groupId: string): Set<string> {
  const out = new Set<string>([groupId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of org.groups) {
      if (g.parent && out.has(g.parent) && !out.has(g.id)) {
        out.add(g.id);
        grew = true;
      }
    }
  }
  return out;
}

/** People in a group, or in any group under it. Everyone when no group is given. */
export function peopleIn(org: Org, groupId?: string): OrgPerson[] {
  if (!groupId) return [...org.people].sort((a, b) => a.name.localeCompare(b.name));
  const ids = groupAndBelow(org, groupId);
  return org.people.filter((p) => p.groups.some((g) => ids.has(g))).sort((a, b) => a.name.localeCompare(b.name));
}

/** "Name (Group)" style label helpers. Unknown ids show as written. */
export function personName(org: Org, id?: string): string | undefined {
  if (!id) return undefined;
  return org.people.find((p) => p.id === id)?.name ?? id;
}

export function groupName(org: Org, id?: string): string | undefined {
  if (!id) return undefined;
  return org.groups.find((g) => g.id === id)?.name ?? id;
}

/** "Jane Doe · Finance", "Finance", or "Unassigned". */
export function assigneeLabel(org: Org, a: { group?: string; person?: string }): string {
  const p = personName(org, a.person);
  const g = groupName(org, a.group);
  return p && g ? `${p} · ${g}` : (p ?? g ?? 'Unassigned');
}

/** Removes a group: its children move up to its parent and people lose that membership. */
export function removeGroup(org: Org, groupId: string): Org {
  const gone = org.groups.find((g) => g.id === groupId);
  return {
    ...org,
    groups: org.groups.filter((g) => g.id !== groupId).map((g) => (g.parent === groupId ? { ...g, parent: gone?.parent } : g)),
    people: org.people.map((p) => ({ ...p, groups: p.groups.filter((g) => g !== groupId) })),
  };
}

/** True if making `parent` the parent of `groupId` would put a group under itself. */
export function wouldLoop(org: Org, groupId: string, parent: string | undefined): boolean {
  return Boolean(parent && groupAndBelow(org, groupId).has(parent));
}
