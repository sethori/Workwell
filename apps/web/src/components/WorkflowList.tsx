import { useMemo, useState } from 'react';
import { currentStageIndex, currentStageName, isoDate, isOverdue, openTasks, progress, WORKFLOW_STATUSES, WORKFLOW_STATUS_LABEL, type WorkflowStatus } from '@workwell/shared';
import { useData } from '../lib/data';
import { keep, remember } from '../lib/theme';
import type { WorkflowItem } from '../lib/vault';
import { Due, ProgressBar, Who, WorkflowStatusChip } from './Assign';
import { Icon } from './Icon';

type Layout = 'table' | 'board';
type StatusFilter = WorkflowStatus | 'open' | 'all';

/** Every workflow, as a table or a board of stages, with filters. */
export function WorkflowList() {
  const { workflows, templates, org, open, startWorkflow } = useData();
  const [layout, setLayout] = useState<Layout>(() => remember('wfLayout', 'table'));
  const [status, setStatus] = useState<StatusFilter>(() => remember('wfStatus', 'open'));
  const [template, setTemplate] = useState<string>('');
  const [q, setQ] = useState('');
  const today = isoDate();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return workflows
      .filter((w) => {
        const s = w.workflow.status;
        if (status === 'open' ? s !== 'active' && s !== 'on-hold' : status !== 'all' && s !== status) return false;
        if (template && w.workflow.template !== template) return false;
        if (needle && !`${w.workflow.id} ${w.workflow.title} ${Object.values(w.workflow.fields).join(' ')}`.toLowerCase().includes(needle)) return false;
        return true;
      })
      .sort((a, b) => b.workflow.created.localeCompare(a.workflow.created) || b.workflow.id.localeCompare(a.workflow.id, undefined, { numeric: true }));
  }, [workflows, status, template, q]);

  const templateNames = useMemo(() => [...new Set([...templates.map((t) => t.template.name), ...workflows.map((w) => w.workflow.template).filter((x): x is string => Boolean(x))])].sort(), [templates, workflows]);

  const setL = (l: Layout) => {
    setLayout(l);
    keep('wfLayout', l);
  };
  const setS = (s: StatusFilter) => {
    setStatus(s);
    keep('wfStatus', s);
  };

  return (
    <>
      <div className="topbar">
        <Icon name="workflow" />
        <h1 className="title-static">Workflows</h1>
        <span className="chip">{shown.length}</span>
        <div className="search inline">
          <Icon name="search" small />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by id, title or detail" aria-label="Filter workflows" />
        </div>
        <select className="input narrow" aria-label="Status" value={status} onChange={(e) => setS(e.target.value as StatusFilter)}>
          <option value="open">Open (active and on hold)</option>
          {WORKFLOW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {WORKFLOW_STATUS_LABEL[s]}
            </option>
          ))}
          <option value="all">All</option>
        </select>
        <select className="input narrow" aria-label="Kind" value={template} onChange={(e) => setTemplate(e.target.value)}>
          <option value="">Every kind</option>
          {templateNames.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="push" />
        <div className="segs inline" role="group" aria-label="Layout">
          <button type="button" className={`seg ${layout === 'table' ? 'on' : ''}`} onClick={() => setL('table')} aria-pressed={layout === 'table'}>
            <Icon name="list" small /> Table
          </button>
          <button type="button" className={`seg ${layout === 'board' ? 'on' : ''}`} onClick={() => setL('board')} aria-pressed={layout === 'board'}>
            <Icon name="board" small /> Board
          </button>
        </div>
        <button type="button" className="btn pri" onClick={() => startWorkflow()}>
          <Icon name="plus" small /> Start a workflow
        </button>
      </div>
      <div className="stage full">
        {shown.length === 0 ? (
          <div className="welcome">
            <h2>{workflows.length ? 'Nothing matches' : 'No workflows yet'}</h2>
            <p>{workflows.length ? 'Try another filter.' : 'Start one from a template, such as the example procurement request.'}</p>
            {!workflows.length && (
              <button type="button" className="btn pri" onClick={() => startWorkflow()}>
                Start a workflow
              </button>
            )}
          </div>
        ) : layout === 'table' ? (
          <table className="wf-table">
            <thead>
              <tr>
                <th>Id</th>
                <th>Title</th>
                <th>Kind</th>
                <th>Stage</th>
                <th>Progress</th>
                <th>Waiting on</th>
                <th>Due</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <Row key={item.dir} item={item} today={today} onOpen={() => open({ view: 'workflows', path: item.dir })} org={org} />
              ))}
            </tbody>
          </table>
        ) : (
          <Board items={shown} today={today} />
        )}
      </div>
    </>
  );
}

function Row({ item, today, onOpen, org }: { item: WorkflowItem; today: string; onOpen: () => void; org: ReturnType<typeof useData>['org'] }) {
  const w = item.workflow;
  const p = progress(w);
  const next = openTasks(w);
  const late = next.some((t) => isOverdue(t.due, today)) || (w.status === 'active' && isOverdue(w.due, today));
  return (
    <tr className={late ? 'late' : ''} data-wf={item.dir} onClick={onOpen} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <td className="mono">{w.id}</td>
      <td className="strong">{w.title}</td>
      <td className="muted">{w.template}</td>
      <td>{currentStageName(w)}</td>
      <td>
        <ProgressBar done={p.done} total={p.total} />
      </td>
      <td>{next[0] ? <Who org={org} a={next[0]} /> : <span className="faint">—</span>}</td>
      <td>
        <Due due={next.map((t) => t.due).filter(Boolean).sort()[0] ?? w.due} today={today} />
      </td>
      <td>
        <WorkflowStatusChip status={w.status} />
      </td>
    </tr>
  );
}

/** Columns by current stage name, in the order stages appear in their templates. */
function Board({ items, today }: { items: WorkflowItem[]; today: string }) {
  const { org, open } = useData();
  const columns = useMemo(() => {
    const order: string[] = [];
    const cols = new Map<string, WorkflowItem[]>();
    const add = (name: string, item?: WorkflowItem) => {
      if (!cols.has(name)) {
        cols.set(name, []);
        order.push(name);
      }
      if (item) cols.get(name)!.push(item);
    };
    for (const it of items) for (const s of it.workflow.stages) add(s.name);
    for (const it of items) add(currentStageName(it.workflow), it);
    return order.filter((n) => cols.get(n)!.length || !['Complete', 'Cancelled'].includes(n)).map((n) => ({ name: n, items: cols.get(n)! }));
  }, [items]);
  return (
    <div className="board">
      {columns.map((c) => (
        <div key={c.name} className="col">
          <div className="col-h">
            {c.name} <span className="chip">{c.items.length}</span>
          </div>
          {c.items.map((it) => {
            const w = it.workflow;
            const p = progress(w);
            const next = openTasks(w);
            const due = next.map((t) => t.due).filter(Boolean).sort()[0];
            return (
              <button key={it.dir} type="button" className="bcard" data-wf={it.dir} onClick={() => open({ view: 'workflows', path: it.dir })}>
                <span className="mono faint">{w.id}</span>
                <span className="strong">{w.title}</span>
                <span className="muted small">{w.template}</span>
                <ProgressBar done={p.done} total={p.total} />
                <span className="bcard-foot">
                  {next[0] ? <Who org={org} a={next[0]} /> : <span className="faint small">Stage {Math.min(currentStageIndex(w) + 1, w.stages.length)}</span>}
                  <Due due={due} today={today} />
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
