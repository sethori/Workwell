import { useMemo } from 'react';
import { groupTree, isOverdue, peopleIn, TASK_STATUS_LABEL, WORKFLOW_STATUS_LABEL, type Assignee, type Org, type TaskStatus, type TreeNode, type OrgGroup, type WorkflowStatus } from '@workwell/shared';
import { colorFor, initials, relativeDay } from '../lib/data';

/** Groups as <option>s, indented to show the tree. */
function groupOptions(org: Org) {
  const out: { id: string; label: string }[] = [];
  const walk = (nodes: TreeNode<OrgGroup>[], depth: number) => {
    for (const n of nodes) {
      out.push({ id: n.item.id, label: `${' '.repeat(depth)}${n.item.name}` });
      walk(n.children, depth + 1);
    }
  };
  walk(groupTree(org.groups), 0);
  return out;
}

/**
 * Pick a group, then a person in it (or anyone, if no group is picked).
 * Choosing a person outside the group clears nothing: both are kept as chosen.
 */
export function AssigneePicker({
  org,
  value,
  onChange,
  compact,
  label = 'Assigned to',
}: {
  org: Org;
  value: Assignee;
  onChange: (a: Assignee) => void;
  compact?: boolean;
  label?: string;
}) {
  const groups = useMemo(() => groupOptions(org), [org]);
  const people = useMemo(() => {
    const inGroup = peopleIn(org, value.group);
    // Keep showing the chosen person even when they aren't in the chosen group.
    const chosen = value.person && !inGroup.some((p) => p.id === value.person) ? org.people.find((p) => p.id === value.person) : undefined;
    return chosen ? [chosen, ...inGroup] : inGroup;
  }, [org, value.group, value.person]);
  const unknownGroup = value.group && !org.groups.some((g) => g.id === value.group);
  const unknownPerson = value.person && !org.people.some((p) => p.id === value.person);
  return (
    <div className={`assign ${compact ? 'compact' : ''}`} role="group" aria-label={label}>
      <select
        className="input"
        aria-label={`${label}: group`}
        value={value.group ?? ''}
        onChange={(e) => {
          const group = e.target.value || undefined;
          // A person who isn't in the new group is cleared, so the choice stays consistent.
          const keep = value.person && group && peopleIn(org, group).some((p) => p.id === value.person) ? value.person : group ? undefined : value.person;
          onChange({ group, person: keep });
        }}
      >
        <option value="">Any group</option>
        {unknownGroup && <option value={value.group}>{value.group} (not in org chart)</option>}
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.label}
          </option>
        ))}
      </select>
      <select className="input" aria-label={`${label}: person`} value={value.person ?? ''} onChange={(e) => onChange({ group: value.group, person: e.target.value || undefined })}>
        <option value="">{value.group ? 'Anyone in the group' : 'Nobody in particular'}</option>
        {unknownPerson && <option value={value.person}>{value.person} (not in org chart)</option>}
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.title ? ` · ${p.title}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A small avatar and name for who a task is assigned to. */
export function Who({ org, a }: { org: Org; a: Assignee }) {
  const person = a.person ? org.people.find((p) => p.id === a.person) : undefined;
  const group = a.group ? org.groups.find((g) => g.id === a.group) : undefined;
  if (!a.person && !a.group) return <span className="who none">Unassigned</span>;
  const name = person?.name ?? a.person ?? group?.name ?? a.group!;
  return (
    <span className="who" title={[person?.name ?? a.person, group?.name ?? a.group].filter(Boolean).join(' · ')}>
      <span className={`avatar ${a.person ? '' : 'group'}`} style={{ background: colorFor(a.person ?? a.group!) }}>
        {initials(name)}
      </span>
      <span className="who-name">
        {name}
        {a.person && (group || a.group) && <small>{group?.name ?? a.group}</small>}
      </span>
    </span>
  );
}

export function WorkflowStatusChip({ status }: { status: WorkflowStatus }) {
  const cls = status === 'done' ? 'ok' : status === 'on-hold' ? 'warn' : status === 'cancelled' ? '' : 'accent';
  return <span className={`chip ${cls}`}>{WORKFLOW_STATUS_LABEL[status]}</span>;
}

export function TaskStatusChip({ status }: { status: TaskStatus }) {
  const cls = status === 'done' ? 'ok' : status === 'doing' ? 'accent' : '';
  return <span className={`chip ${cls}`}>{TASK_STATUS_LABEL[status]}</span>;
}

export function Due({ due, today, done }: { due?: string; today: string; done?: boolean }) {
  if (!due) return null;
  const late = !done && isOverdue(due, today);
  const soon = !done && !late && relativeDay(due, today) === 'today';
  return (
    <span className={`due ${late ? 'late' : soon ? 'soon' : ''}`} title={`Due ${due}`}>
      {late ? 'Overdue · ' : 'Due '}
      {relativeDay(due, today)}
    </span>
  );
}

export function ProgressBar({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className="progress" title={`${done} of ${total} tasks finished`}>
      <span className="bar">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="pct">
        {done}/{total}
      </span>
    </span>
  );
}
