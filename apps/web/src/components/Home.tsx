import { useMemo, useState } from 'react';
import { addDays, isoDate, isOverdue, openTasks, peopleIn, type Task } from '@workwell/shared';
import { useData } from '../lib/data';
import { keep, remember } from '../lib/theme';
import { Due, Who } from './Assign';
import { Icon } from './Icon';

interface OpenTask {
  dir: string;
  wid: string;
  wtitle: string;
  task: Task;
}

/** Your work at a glance: open tasks across every active workflow, and how things stand. */
export function Home() {
  const { workflows, org, me, info, open, startWorkflow, templates } = useData();
  const [scope, setScope] = useState<'mine' | 'all'>(() => remember('homeScope', 'all'));
  const today = isoDate();
  const weekEnd = addDays(today, 7);

  const tasks = useMemo(() => {
    const all: OpenTask[] = [];
    for (const w of workflows) for (const t of openTasks(w.workflow)) all.push({ dir: w.dir, wid: w.workflow.id, wtitle: w.workflow.title, task: t });
    return all.sort((a, b) => (a.task.due ?? '9999').localeCompare(b.task.due ?? '9999') || a.wid.localeCompare(b.wid));
  }, [workflows]);

  // Mine: assigned to me, or to a group I belong to with no one named.
  const myGroups = useMemo(() => new Set(me ? org.groups.filter((g) => peopleIn(org, g.id).some((p) => p.id === me.id)).map((g) => g.id) : []), [org, me]);
  const mine = tasks.filter((t) => me && (t.task.person === me.id || (!t.task.person && t.task.group && myGroups.has(t.task.group))));
  const list = scope === 'mine' ? mine : tasks;

  const active = workflows.filter((w) => w.workflow.status === 'active');
  const overdue = tasks.filter((t) => isOverdue(t.task.due, today));
  const thisWeek = tasks.filter((t) => t.task.due && t.task.due >= today && t.task.due <= weekEnd);
  const monthStart = today.slice(0, 8) + '01';
  const doneThisMonth = workflows.filter((w) => w.workflow.status === 'done' && (w.workflow.closed ?? '') >= monthStart);
  const recent = [...workflows].sort((a, b) => (b.workflow.activity.at(-1)?.at ?? '').localeCompare(a.workflow.activity.at(-1)?.at ?? '')).slice(0, 6);

  const setS = (s: 'mine' | 'all') => {
    setScope(s);
    keep('homeScope', s);
  };

  return (
    <>
      <div className="topbar">
        <Icon name="home" />
        <h1 className="title-static">Home</h1>
        <span className="push" />
        <button type="button" className="btn pri" onClick={() => startWorkflow()}>
          <Icon name="plus" small /> Start a workflow
        </button>
      </div>
      <div className="stage">
        <div className="home wide-col">
          <h2>Good {greeting()}, {info.userName}</h2>
          <div className="stats">
            <button type="button" className="stat" onClick={() => open({ view: 'workflows' })}>
              <b>{active.length}</b>
              <span>Active workflows</span>
            </button>
            <div className={`stat ${overdue.length ? 'bad' : ''}`}>
              <b>{overdue.length}</b>
              <span>Overdue tasks</span>
            </div>
            <div className="stat">
              <b>{thisWeek.length}</b>
              <span>Due in the next 7 days</span>
            </div>
            <div className="stat">
              <b>{doneThisMonth.length}</b>
              <span>Completed this month</span>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              Open tasks
              <span className="push" />
              <div className="segs inline" role="group" aria-label="Whose tasks">
                <button type="button" className={`seg ${scope === 'all' ? 'on' : ''}`} onClick={() => setS('all')}>
                  Everyone
                </button>
                <button type="button" className={`seg ${scope === 'mine' ? 'on' : ''}`} onClick={() => setS('mine')}>
                  Mine
                </button>
              </div>
            </div>
            {scope === 'mine' && !me && (
              <p className="hint flush">
                To see your own tasks, add yourself to the org chart as “{info.userName}”, or change your name in Settings to match how you appear there.
              </p>
            )}
            {list.length === 0 && <div className="empty">{tasks.length ? 'Nothing assigned to you right now.' : 'No open tasks. Start a workflow to get going.'}</div>}
            <ul className="tasklist">
              {list.slice(0, 40).map((t) => (
                <li key={`${t.dir}:${t.task.id}`}>
                  <button type="button" className="ot" onClick={() => open({ view: 'workflows', path: t.dir })}>
                    <span className="ot-main">
                      <span className="strong">{t.task.title}</span>
                      <span className="muted small">
                        {t.wid} · {t.wtitle}
                      </span>
                    </span>
                    <Due due={t.task.due} today={today} />
                    <Who org={org} a={t.task} />
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {recent.length > 0 && (
            <div className="card">
              <div className="card-h">Recently updated</div>
              <ul className="tasklist">
                {recent.map((w) => (
                  <li key={w.dir}>
                    <button type="button" className="ot" onClick={() => open({ view: 'workflows', path: w.dir })}>
                      <span className="ot-main">
                        <span className="strong">
                          {w.workflow.id} · {w.workflow.title}
                        </span>
                        <span className="muted small">{w.workflow.activity.at(-1)?.text}</span>
                      </span>
                      <span className="faint small">{w.workflow.activity.at(-1)?.at.slice(0, 10)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {workflows.length === 0 && (
            <div className="card">
              <div className="card-h">Getting started</div>
              <ol className="steps">
                <li>
                  Look at the example <button type="button" className="link-btn" onClick={() => open({ view: 'templates', path: templates[0]?.dir })}>{templates[0]?.template.name ?? 'template'}</button>: its stages, tasks and document templates. Change it to match how you work.
                </li>
                <li>
                  Add your groups and people to the <button type="button" className="link-btn" onClick={() => open({ view: 'org' })}>org chart</button>, so tasks can be assigned.
                </li>
                <li>
                  Write your procedures as <button type="button" className="link-btn" onClick={() => open({ view: 'sops' })}>SOPs</button> and link them from template tasks.
                </li>
                <li>
                  <button type="button" className="link-btn" onClick={() => startWorkflow()}>Start a workflow</button>, then work through its tasks and documents.
                </li>
              </ol>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
}
