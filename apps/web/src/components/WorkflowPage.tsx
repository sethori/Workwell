import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  currentStageIndex,
  fileKind,
  isFinished,
  isoDate,
  noteName,
  progress,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  WORKFLOW_FILE,
  WORKFLOW_STATUSES,
  WORKFLOW_STATUS_LABEL,
  type Assignee,
  type FieldDef,
  type Task,
  type TaskPatch,
  type Workflow,
  type WorkflowPatch,
} from '@workwell/shared';
import { useData } from '../lib/data';
import { errorText, tw } from '../lib/vault';
import { AssigneePicker, Due, ProgressBar, TaskStatusChip, Who, WorkflowStatusChip } from './Assign';
import { ConfirmDialog, PromptDialog } from './Dialog';
import { Icon, type IconName } from './Icon';
import { FieldInput } from './StartWorkflowDialog';

const FILE_ICON: Record<string, IconName> = { note: 'note', image: 'image', pdf: 'pdf', sketch: 'sketch' };

export function WorkflowPage({ dir, rightSlot }: { dir: string; rightSlot: HTMLElement | null }) {
  const { workflows, templates, org, entries, info, openPath, notify, reload, open } = useData();
  const fromList = workflows.find((w) => w.dir === dir)?.workflow;
  // The latest copy we wrote, shown straight away while the list reloads.
  const [mine, setMine] = useState<Workflow | null>(null);
  const w = mine ?? fromList;
  useEffect(() => setMine(null), [fromList]);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [ask, setAsk] = useState<'doc' | 'trash' | null>(null);
  const today = isoDate();

  const template = templates.find((t) => t.template.name === w?.template)?.template;
  const fieldDefs: FieldDef[] = useMemo(() => {
    if (!w) return [];
    const defs = [...(template?.fields ?? [])];
    for (const k of Object.keys(w.fields)) if (!defs.some((d) => d.key === k)) defs.push({ key: k, label: k.replace(/_/g, ' '), type: 'text' });
    return defs;
  }, [w, template]);

  const files = useMemo(
    () => entries.filter((e) => e.kind !== 'dir' && e.path.startsWith(dir + '/') && e.path !== `${dir}/${WORKFLOW_FILE}`).sort((a, b) => Number(b.kind === 'note') - Number(a.kind === 'note') || a.path.localeCompare(b.path)),
    [entries, dir],
  );

  if (!w) {
    return (
      <div className="stage">
        <div className="welcome">
          <h2>Workflow not found</h2>
          <p>It may have been moved or deleted.</p>
          <button type="button" className="btn" onClick={() => open({ view: 'workflows' })}>
            All workflows
          </button>
        </div>
      </div>
    );
  }

  const run = async (fn: () => Promise<Workflow>) => {
    try {
      setMine(await fn());
      void reload();
    } catch (err) {
      notify(errorText(err));
    }
  };
  const patchTask = (id: string, patch: TaskPatch) => run(() => tw.updateTask(dir, id, patch));
  const patchWorkflow = (patch: WorkflowPatch) => run(() => tw.updateWorkflow(dir, patch));

  const cur = currentStageIndex(w);
  const p = progress(w);
  const docPath = (t: Task) => (t.document ? `${dir}/${t.document}` : null);

  return (
    <>
      <div className="topbar">
        <Icon name="workflow" />
        <span className="chip mono">{w.id || 'No id'}</span>
        <TitleField key={w.title} value={w.title} onCommit={(title) => void patchWorkflow({ title })} />
        <select className="input status-select" aria-label="Workflow status" value={w.status} onChange={(e) => void patchWorkflow({ status: e.target.value as Workflow['status'] })}>
          {WORKFLOW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {WORKFLOW_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <span className="push" />
        <button type="button" className="ib" title="Show in file manager" aria-label="Show in file manager" onClick={() => void tw.reveal(`${dir}/${WORKFLOW_FILE}`)}>
          <Icon name="folder" />
        </button>
        <button type="button" className="ib" title="Move this workflow to the trash" aria-label="Move this workflow to the trash" onClick={() => setAsk('trash')}>
          <Icon name="trash" />
        </button>
      </div>

      <div className="stage wf-page">
        <div className="wide-col">
          <button type="button" className="crumbs link-btn" onClick={() => open({ view: 'workflows' })}>
            <Icon name="arrowLeft" small /> All workflows
          </button>

          <ol className="stepper" aria-label="Stages">
            {w.stages.map((s, i) => {
              const done = i < cur;
              return (
                <li key={i} className={`${done ? 'done' : ''} ${i === cur && w.status === 'active' ? 'current' : ''}`}>
                  <a href={`#stage-${i}`} onClick={(e) => (e.preventDefault(), document.getElementById(`stage-${i}`)?.scrollIntoView({ behavior: 'smooth' }))}>
                    <span className="dot">{done ? <Icon name="check" small /> : i + 1}</span>
                    <span className="sname">{s.name}</span>
                  </a>
                </li>
              );
            })}
            <li className={cur >= w.stages.length ? 'done' : ''}>
              <span className="dot">
                <Icon name="check" small />
              </span>
              <span className="sname">Complete</span>
            </li>
          </ol>

          <div className="card wf-summary">
            <div className="kv">
              <span>Status</span>
              <WorkflowStatusChip status={w.status} />
            </div>
            <div className="kv">
              <span>Progress</span>
              <ProgressBar done={p.done} total={p.total} />
            </div>
            <div className="kv">
              <span>Template</span>
              <span>{w.template ?? '—'}</span>
            </div>
            <div className="kv">
              <span>Started</span>
              <span>{w.created || '—'}</span>
            </div>
            {w.closed && (
              <div className="kv">
                <span>Closed</span>
                <span>{w.closed}</span>
              </div>
            )}
            <div className="kv">
              <span>Due</span>
              <input className="input date" type="date" aria-label="Workflow due date" value={w.due ?? ''} onChange={(e) => void patchWorkflow({ due: e.target.value || null })} />
            </div>
            <div className="kv wide">
              <span>Owner</span>
              <AssigneePicker org={org} value={w.owner} onChange={(owner) => void patchWorkflow({ owner })} label="Owner" />
            </div>
          </div>

          {fieldDefs.length > 0 && <FieldsCard defs={fieldDefs} values={w.fields} onSave={(fields) => void patchWorkflow({ fields })} />}

          {w.stages.map((s, si) => {
            const finished = s.tasks.filter(isFinished).length;
            const state = si < cur ? 'done' : si === cur ? 'current' : 'later';
            return (
              <section key={si} id={`stage-${si}`} className={`stage-card ${state}`}>
                <header>
                  <h3>
                    <span className="snum">{si + 1}</span>
                    {s.name}
                  </h3>
                  <span className="muted small">
                    {s.started ? `Started ${s.started} · ` : state === 'later' ? 'Not started · ' : ''}
                    {finished}/{s.tasks.length} done
                  </span>
                </header>
                {s.tasks.length === 0 && <div className="empty">No tasks in this stage.</div>}
                {s.tasks.map((t) => {
                  const expanded = openTask === t.id;
                  const doc = docPath(t);
                  return (
                    <div key={t.id} className={`task ${t.status} ${expanded ? 'open' : ''}`} data-task={t.id}>
                      <div className="task-row">
                        <button
                          type="button"
                          className={`task-check ${isFinished(t) ? 'on' : ''}`}
                          aria-label={isFinished(t) ? `Reopen “${t.title}”` : t.approval ? `Approve “${t.title}”` : `Mark “${t.title}” done`}
                          title={isFinished(t) ? 'Reopen' : t.approval ? 'Approve' : 'Mark done'}
                          aria-pressed={isFinished(t)}
                          onClick={() => void patchTask(t.id, { status: isFinished(t) ? 'todo' : 'done' })}
                        >
                          {t.status === 'skipped' ? <Icon name="minus" small /> : <Icon name="check" small />}
                        </button>
                        <button type="button" className="task-title" onClick={() => setOpenTask(expanded ? null : t.id)} aria-expanded={expanded}>
                          <span className="tt">{t.title}</span>
                          {t.approval && <span className="chip accent">Approval</span>}
                          {t.status === 'doing' && <TaskStatusChip status="doing" />}
                          {t.status === 'skipped' && <TaskStatusChip status="skipped" />}
                        </button>
                        <span className="task-meta">
                          {doc && (
                            <button type="button" className="link-btn doc-link" title={`Open ${t.document}`} onClick={() => openPath(doc)}>
                              <Icon name="note" small /> {noteName(t.document!)}
                            </button>
                          )}
                          {t.sop && (
                            <button type="button" className="link-btn" title={`Open SOP ${t.sop}`} onClick={() => openPath(t.sop!)}>
                              <Icon name="book" small /> SOP
                            </button>
                          )}
                          <Due due={t.due} today={today} done={isFinished(t)} />
                          <Who org={org} a={t} />
                        </span>
                      </div>
                      {t.note && !expanded && <div className="task-note">{t.note}</div>}
                      {t.done_at && !expanded && (
                        <div className="task-note faint">
                          {t.status === 'skipped' ? 'Skipped' : t.approval ? 'Approved' : 'Done'} {t.done_at}
                          {t.done_by ? ` by ${t.done_by}` : ''}
                        </div>
                      )}
                      {expanded && <TaskEditor task={t} onPatch={(patch) => void patchTask(t.id, patch)} />}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
      </div>

      {rightSlot &&
        createPortal(
          <aside className="right" aria-label="Documents and activity">
            <div className="sech">
              <span>Documents</span>
              <span className="lhd-actions">
                <button type="button" className="ib" title="New document" aria-label="New document" onClick={() => setAsk('doc')}>
                  <Icon name="plus" small />
                </button>
                <button
                  type="button"
                  className="ib"
                  title="Add files (quotes, forms, spreadsheets…)"
                  aria-label="Add files"
                  onClick={() => void tw.pickAndImport(`${dir}/attachments`).then((a) => a.length && notify(`Added ${a.length} file${a.length === 1 ? '' : 's'}`))}
                >
                  <Icon name="upload" small />
                </button>
              </span>
            </div>
            <DropFiles dir={`${dir}/attachments`}>
              {files.map((f) => (
                <button key={f.path} type="button" className="it doc-item" title={f.path} onClick={() => openPath(f.path)}>
                  <Icon name={FILE_ICON[fileKind(f.path)] ?? 'folder'} small />
                  <span className="label">{f.kind === 'note' ? noteName(f.path) : f.name}</span>
                </button>
              ))}
              {files.length === 0 && <div className="empty">No documents yet.</div>}
              <div className="hint drop-hint">Drop files here to attach them.</div>
            </DropFiles>
            <Activity workflow={w} dir={dir} onChanged={setMine} userName={info.userName} />
          </aside>,
          rightSlot,
        )}

      {ask === 'doc' && (
        <PromptDialog
          title="New document"
          label="Name"
          sub={`In ${dir}`}
          confirm="Create"
          onClose={() => setAsk(null)}
          onSubmit={async (name) => {
            const p = await tw.createNote(dir, name, `# ${name}\n\n`);
            openPath(p);
          }}
        />
      )}
      {ask === 'trash' && (
        <ConfirmDialog
          title={`Move ${w.id || w.title} to the trash?`}
          message="Its folder, with all its documents, goes to your system's trash. You can restore it from there."
          confirm="Move to trash"
          danger
          onClose={() => setAsk(null)}
          onConfirm={async () => {
            await tw.trash(dir);
            await reload();
            open({ view: 'workflows' });
          }}
        />
      )}
    </>
  );
}

function TitleField({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <input
      className="title-input"
      aria-label="Workflow title"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() && v.trim() !== value && onCommit(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function TaskEditor({ task, onPatch }: { task: Task; onPatch: (p: TaskPatch) => void }) {
  const { org } = useData();
  const [note, setNote] = useState(task.note ?? '');
  return (
    <div className="task-edit">
      {task.description && <p className="muted">{task.description}</p>}
      <div className="grid2">
        <label className="field">
          <span>Status</span>
          <select className="input" value={task.status} onChange={(e) => onPatch({ status: e.target.value as Task['status'], note: note || undefined })}>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s === 'done' && task.approval ? 'Approved' : TASK_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Due</span>
          <input className="input" type="date" value={task.due ?? ''} onChange={(e) => onPatch({ due: e.target.value || null })} />
        </label>
      </div>
      <div className="field">
        <span>Assigned to</span>
        <AssigneePicker org={org} value={{ group: task.group, person: task.person }} onChange={(a: Assignee) => onPatch({ group: a.group ?? '', person: a.person ?? '' })} />
      </div>
      <label className="field">
        <span>Note</span>
        <input
          className="input"
          value={note}
          placeholder={task.approval ? 'For example: approved up to $5,000' : 'Anything worth recording'}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => note !== (task.note ?? '') && onPatch({ note: note || null })}
        />
      </label>
    </div>
  );
}

function FieldsCard({ defs, values, onSave }: { defs: FieldDef[]; values: Record<string, string>; onSave: (v: Record<string, string>) => void }) {
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  return (
    <div className="card fields-card">
      <div className="card-h">
        Details
        <span className="push" />
        {edit ? (
          <>
            <button type="button" className="btn" onClick={() => setEdit(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                onSave(edit);
                setEdit(null);
              }}
            >
              Save
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={() => setEdit({ ...values })}>
            <Icon name="edit" small /> Edit
          </button>
        )}
      </div>
      <div className="fields">
        {defs.map((d) =>
          edit ? (
            <label key={d.key} className="field">
              <span>{d.label}</span>
              <FieldInput def={d} value={edit[d.key] ?? ''} onChange={(v) => setEdit((x) => ({ ...x!, [d.key]: v }))} />
            </label>
          ) : (
            <div key={d.key} className={`kv ${d.type === 'longtext' ? 'wide' : ''}`}>
              <span>{d.label}</span>
              <span className={values[d.key] ? 'val' : 'val faint'}>{values[d.key] || '—'}</span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

function Activity({ workflow, dir, onChanged, userName }: { workflow: Workflow; dir: string; onChanged: (w: Workflow) => void; userName: string }) {
  const { notify, reload } = useData();
  const [text, setText] = useState('');
  const items = [...workflow.activity].reverse();
  return (
    <>
      <div className="sech">
        <span>Activity</span>
      </div>
      <form
        className="comment-box"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          try {
            onChanged(await tw.addComment(dir, text));
            setText('');
            void reload();
          } catch (err) {
            notify(errorText(err));
          }
        }}
      >
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Comment as ${userName}`} aria-label="Comment" />
      </form>
      <ul className="activity">
        {items.map((a, i) => (
          <li key={i}>
            <span className="a-text">{a.text}</span>
            <span className="a-meta">
              {a.by ? `${a.by} · ` : ''}
              {a.at}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Files dropped from the desktop are copied into the workflow's attachments. */
function DropFiles({ dir, children }: { dir: string; children: React.ReactNode }) {
  const { notify } = useData();
  const [over, setOver] = useState(false);
  return (
    <div
      className={`dropzone ${over ? 'drop' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const paths = [...e.dataTransfer.files].map((f) => tw.pathForFile(f)).filter(Boolean);
        if (!paths.length) return;
        try {
          const added = await tw.importPaths(paths, dir);
          notify(`Attached ${added.length} file${added.length === 1 ? '' : 's'}`);
        } catch (err) {
          notify(errorText(err));
        }
      }}
    >
      {children}
    </div>
  );
}
