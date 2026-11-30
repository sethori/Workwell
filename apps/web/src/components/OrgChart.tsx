import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { groupTree, openTasks, removeGroup, slugId, wouldLoop, type Org, type OrgGroup, type OrgPerson, type TreeNode } from '@workwell/shared';
import { colorFor, initials, useData } from '../lib/data';
import { keep, remember } from '../lib/theme';
import { errorText, tw } from '../lib/vault';
import { ConfirmDialog, Dialog } from './Dialog';
import { Icon } from './Icon';

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 1.6;

/**
 * Where each person appears on the chart: the highest of the groups they belong
 * to. Someone in a department and a team inside it shows only at the
 * department. Someone in two unrelated groups shows at both.
 */
export function chartPlacement(org: Org): Map<string, OrgPerson[]> {
  const parent = new Map(org.groups.map((g) => [g.id, g.parent]));
  const out = new Map<string, OrgPerson[]>();
  for (const p of org.people) {
    const assigned = new Set(p.groups);
    for (const id of assigned) {
      if (!parent.has(id)) continue;
      let up = parent.get(id);
      let covered = false;
      while (up) {
        if (assigned.has(up)) {
          covered = true;
          break;
        }
        up = parent.get(up);
      }
      if (!covered) out.set(id, [...(out.get(id) ?? []), p]);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

type Editing = { kind: 'group'; group: OrgGroup | null; parent?: string } | { kind: 'person'; person: OrgPerson | null; group?: string } | { kind: 'remove-group'; group: OrgGroup };

/** The org chart: groups top-down with their people. Click to edit; changes save to Org/Org chart.md. */
export function OrgChart() {
  const { org, workflows, reload, notify } = useData();
  const tree = useMemo(() => groupTree(org.groups), [org.groups]);
  const placed = useMemo(() => chartPlacement(org), [org]);
  const [showPeople, setShowPeople] = useState(() => remember('orgPeople', true));
  const [query, setQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Editing | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);

  // Open tasks per person, to show who is busy.
  const load = useMemo(() => {
    const m = new Map<string, number>();
    for (const w of workflows) for (const t of openTasks(w.workflow)) if (t.person) m.set(t.person, (m.get(t.person) ?? 0) + 1);
    return m;
  }, [workflows]);

  const save = async (next: Org) => {
    try {
      await tw.saveOrg(next);
      await reload();
    } catch (err) {
      notify(errorText(err));
      throw err;
    }
  };

  const q = query.trim().toLowerCase();
  const { hits, opened } = useMemo(() => {
    const hits = new Set<string>();
    const opened = new Set<string>();
    if (!q) return { hits, opened };
    const parent = new Map(org.groups.map((g) => [g.id, g.parent]));
    const mark = (id: string) => {
      hits.add(id);
      let up = parent.get(id);
      while (up) {
        opened.add(up);
        up = parent.get(up);
      }
    };
    for (const g of org.groups) if (g.name.toLowerCase().includes(q)) mark(g.id);
    for (const [gid, people] of placed) if (people.some((p) => p.name.toLowerCase().includes(q) || (p.title ?? '').toLowerCase().includes(q))) mark(gid);
    return { hits, opened };
  }, [q, org.groups, placed]);

  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const fit = useCallback(() => {
    const sc = scroller.current;
    const treeEl = canvas.current?.querySelector('.oc-tree');
    if (!sc || !treeEl) return;
    const natural = treeEl.getBoundingClientRect().width / zoomRef.current;
    setZoom(Number(Math.min(1, Math.max(ZOOM_MIN, (sc.clientWidth - 32) / natural)).toFixed(2)));
    requestAnimationFrame(() => {
      sc.scrollLeft = 0;
      sc.scrollTop = 0;
    });
  }, []);

  // Ctrl/Cmd + wheel zooms, like a map.
  useEffect(() => {
    const sc = scroller.current;
    if (!sc) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number((z * (e.deltaY < 0 ? 1.1 : 0.9)).toFixed(2)))));
    };
    sc.addEventListener('wheel', onWheel, { passive: false });
    return () => sc.removeEventListener('wheel', onWheel);
  }, []);

  // Drag the empty background to pan.
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, a, select')) return;
    const sc = scroller.current!;
    pan.current = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop };
    sc.setPointerCapture(e.pointerId);
    sc.classList.add('panning');
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    if (!p) return;
    const sc = scroller.current!;
    sc.scrollLeft = p.left - (e.clientX - p.x);
    sc.scrollTop = p.top - (e.clientY - p.y);
  };
  const endPan = () => {
    pan.current = null;
    scroller.current?.classList.remove('panning');
  };

  function renderGroup(node: TreeNode<OrgGroup>) {
    const g = node.item;
    const people = placed.get(g.id) ?? [];
    const isOpen = q ? opened.has(g.id) || !collapsed.has(g.id) : !collapsed.has(g.id);
    const kids = node.children.length;
    const lead = g.lead ? org.people.find((p) => p.id === g.lead) : undefined;
    return (
      <li key={g.id}>
        <div className={`oc-card ${hits.has(g.id) ? 'hit' : ''} ${q && !hits.has(g.id) ? 'dim' : ''}`} style={{ borderTopColor: colorFor(g.id) }}>
          {g.kind && <div className="oc-type">{g.kind}</div>}
          <button type="button" className="oc-name" title="Edit group" onClick={() => setEditing({ kind: 'group', group: g })}>
            {g.name}
          </button>
          {lead && <div className="oc-lead">Lead: {lead.name}</div>}
          {showPeople && people.length > 0 && (
            <div className="oc-people">
              {people.map((p) => {
                const match = q && (p.name.toLowerCase().includes(q) || (p.title ?? '').toLowerCase().includes(q));
                const n = load.get(p.id) ?? 0;
                return (
                  <button key={p.id} type="button" className={`oc-person ${match ? 'hit' : ''}`} onClick={() => setEditing({ kind: 'person', person: p })} title="Edit person">
                    <span className="avatar" style={{ background: colorFor(p.id) }}>
                      {initials(p.name)}
                    </span>
                    <span className="oc-pname">
                      {p.name}
                      {p.title && <small>{p.title}</small>}
                    </span>
                    {n > 0 && (
                      <span className="oc-load" title={`${n} open task${n === 1 ? '' : 's'}`}>
                        {n}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          {!showPeople && people.length > 0 && (
            <div className="oc-count">
              {people.length} {people.length === 1 ? 'person' : 'people'}
            </div>
          )}
          <div className="oc-actions">
            <button type="button" className="ib" title="Add a person here" aria-label={`Add a person to ${g.name}`} onClick={() => setEditing({ kind: 'person', person: null, group: g.id })}>
              <Icon name="user" small />
            </button>
            <button type="button" className="ib" title="Add a group under this one" aria-label={`Add a group under ${g.name}`} onClick={() => setEditing({ kind: 'group', group: null, parent: g.id })}>
              <Icon name="plus" small />
            </button>
          </div>
          {kids > 0 && (
            <button
              type="button"
              className="oc-toggle"
              aria-expanded={isOpen}
              aria-label={isOpen ? `Collapse ${g.name}` : `Expand ${g.name}`}
              title={isOpen ? 'Collapse' : `Show ${kids} below`}
              onClick={() => toggle(g.id)}
            >
              {isOpen ? <Icon name="minus" small /> : <span>{kids}</span>}
            </button>
          )}
        </div>
        {kids > 0 && isOpen && <ul>{node.children.map(renderGroup)}</ul>}
      </li>
    );
  }

  const unplaced = org.people.filter((p) => !p.groups.some((g) => org.groups.some((x) => x.id === g)));

  return (
    <div className="orgchart">
      <div className="topbar">
        <Icon name="org" />
        <h1 className="title-static">Org chart</h1>
        <span className="chip">
          {org.groups.length} groups · {org.people.length} {org.people.length === 1 ? 'person' : 'people'}
        </span>
        <div className="search inline">
          <Icon name="search" small />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a group or person" aria-label="Find a group or person" />
        </div>
        <label className="oc-switch" title="Show the people in each group">
          <input
            type="checkbox"
            role="switch"
            checked={showPeople}
            onChange={(e) => {
              setShowPeople(e.target.checked);
              keep('orgPeople', e.target.checked);
            }}
          />
          <span className="track" aria-hidden="true" />
          <span>People</span>
        </label>
        <span className="push" />
        <button type="button" className="btn" onClick={() => setEditing({ kind: 'group', group: null })}>
          <Icon name="plus" small /> Group
        </button>
        <button type="button" className="btn" onClick={() => setEditing({ kind: 'person', person: null })}>
          <Icon name="user" small /> Person
        </button>
        <span className="sep" />
        <button type="button" className="ib" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => Math.max(ZOOM_MIN, Number((z - 0.1).toFixed(2))))}>
          <Icon name="minus" small />
        </button>
        <button type="button" className="oc-zoom" onClick={() => setZoom(1)} title="Reset to 100%">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" className="ib" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => Math.min(ZOOM_MAX, Number((z + 0.1).toFixed(2))))}>
          <Icon name="plus" small />
        </button>
        <button type="button" className="ib" aria-label="Fit to width" title="Fit to width" onClick={fit}>
          <Icon name="fit" small />
        </button>
      </div>
      <div className="oc-scroll" ref={scroller} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endPan} onPointerCancel={endPan}>
        <div className="oc-canvas" ref={canvas} style={{ zoom }}>
          {tree.length ? (
            <ul className="oc-tree">{tree.map(renderGroup)}</ul>
          ) : (
            <div className="welcome">
              <h2>No groups yet</h2>
              <p>Add your organization, its departments and teams, then the people in them. Workflow tasks are assigned to these.</p>
              <button type="button" className="btn pri" onClick={() => setEditing({ kind: 'group', group: null })}>
                Add a group
              </button>
            </div>
          )}
          {unplaced.length > 0 && (
            <div className="oc-unplaced">
              <div className="sech">
                <span>Not in a group</span>
              </div>
              {unplaced.map((p) => (
                <button key={p.id} type="button" className="oc-person" onClick={() => setEditing({ kind: 'person', person: p })}>
                  <span className="avatar" style={{ background: colorFor(p.id) }}>
                    {initials(p.name)}
                  </span>
                  <span className="oc-pname">
                    {p.name}
                    {p.title && <small>{p.title}</small>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {editing?.kind === 'group' && (
        <GroupDialog
          org={org}
          group={editing.group}
          parent={editing.parent}
          onClose={() => setEditing(null)}
          onSave={save}
          onRemove={(g) => setEditing({ kind: 'remove-group', group: g })}
        />
      )}
      {editing?.kind === 'remove-group' && (
        <ConfirmDialog
          title={`Remove ${editing.group.name}?`}
          message="Groups under it move up a level, and its people stay in the org chart. Tasks already assigned to it keep the assignment."
          confirm="Remove"
          danger
          onClose={() => setEditing(null)}
          onConfirm={() => save(removeGroup(org, editing.group.id))}
        />
      )}
      {editing?.kind === 'person' && <PersonDialog org={org} person={editing.person} group={editing.group} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}

function GroupDialog({
  org,
  group,
  parent,
  onClose,
  onSave,
  onRemove,
}: {
  org: Org;
  group: OrgGroup | null;
  parent?: string;
  onClose: () => void;
  onSave: (o: Org) => Promise<void>;
  onRemove: (g: OrgGroup) => void;
}) {
  const [name, setName] = useState(group?.name ?? '');
  const [kind, setKind] = useState(group?.kind ?? '');
  const [par, setPar] = useState(group?.parent ?? parent ?? '');
  const [lead, setLead] = useState(group?.lead ?? '');
  const [error, setError] = useState<string | null>(null);
  const kinds = [...new Set(['Organization', 'Division', 'Department', 'Team', 'Committee', ...org.groups.map((g) => g.kind).filter((k): k is string => Boolean(k))])];
  return (
    <Dialog title={group ? `Edit ${group.name}` : 'New group'} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const id = group?.id ?? slugId(name, org.groups.map((g) => g.id));
          if (group && wouldLoop(org, group.id, par || undefined)) return setError("A group can't sit under itself or one of its own groups.");
          const next: OrgGroup = { id, name: name.trim(), ...(par ? { parent: par } : {}), ...(kind.trim() ? { kind: kind.trim() } : {}), ...(lead ? { lead } : {}) };
          try {
            await onSave({ ...org, groups: group ? org.groups.map((g) => (g.id === group.id ? next : g)) : [...org.groups, next] });
            onClose();
          } catch (err) {
            setError(errorText(err));
          }
        }}
      >
        <label className="field">
          <span>Name</span>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
        <label className="field">
          <span>Kind</span>
          <input className="input" list="group-kinds" value={kind} onChange={(e) => setKind(e.target.value)} placeholder="Department, Team…" />
          <datalist id="group-kinds">
            {kinds.map((k) => (
              <option key={k} value={k} />
            ))}
          </datalist>
        </label>
        <label className="field">
          <span>Part of</span>
          <select className="input" value={par} onChange={(e) => setPar(e.target.value)}>
            <option value="">Nothing (top level)</option>
            {org.groups
              .filter((g) => !group || !wouldLoop(org, group.id, g.id))
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span>Lead</span>
          <select className="input" value={lead} onChange={(e) => setLead(e.target.value)}>
            <option value="">Nobody</option>
            {[...org.people]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          {group && (
            <button type="button" className="btn danger" onClick={() => onRemove(group)}>
              Remove
            </button>
          )}
          <span className="push" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn pri" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function PersonDialog({ org, person, group, onClose, onSave }: { org: Org; person: OrgPerson | null; group?: string; onClose: () => void; onSave: (o: Org) => Promise<void> }) {
  const [name, setName] = useState(person?.name ?? '');
  const [title, setTitle] = useState(person?.title ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [groups, setGroups] = useState<string[]>(person?.groups ?? (group ? [group] : []));
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sorted = useMemo(() => [...org.groups].sort((a, b) => a.name.localeCompare(b.name)), [org.groups]);

  if (confirm && person) {
    return (
      <ConfirmDialog
        title={`Remove ${person.name}?`}
        message="They are taken off the org chart. Tasks already assigned to them keep the assignment."
        confirm="Remove"
        danger
        onClose={onClose}
        onConfirm={() =>
          onSave({ ...org, people: org.people.filter((p) => p.id !== person.id), groups: org.groups.map((g) => (g.lead === person.id ? { ...g, lead: undefined } : g)) })
        }
      />
    );
  }
  return (
    <Dialog title={person ? `Edit ${person.name}` : 'New person'} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const next: OrgPerson = {
            id: person?.id ?? slugId(name, org.people.map((p) => p.id)),
            name: name.trim(),
            groups,
            ...(title.trim() ? { title: title.trim() } : {}),
            ...(email.trim() ? { email: email.trim() } : {}),
          };
          try {
            await onSave({ ...org, people: person ? org.people.map((p) => (p.id === person.id ? next : p)) : [...org.people, next] });
            onClose();
          } catch (err) {
            setError(errorText(err));
          }
        }}
      >
        <label className="field">
          <span>Name</span>
          <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
        <label className="field">
          <span>Job title</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        </label>
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
        </label>
        <div className="field">
          <span>Groups</span>
          <div className="checks">
            {sorted.map((g) => (
              <label key={g.id} className="check">
                <input type="checkbox" checked={groups.includes(g.id)} onChange={(e) => setGroups((x) => (e.target.checked ? [...x, g.id] : x.filter((y) => y !== g.id)))} />
                {g.name}
              </label>
            ))}
            {sorted.length === 0 && <span className="muted">No groups yet.</span>}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          {person && (
            <button type="button" className="btn danger" onClick={() => setConfirm(true)}>
              Remove
            </button>
          )}
          <span className="push" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn pri" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
