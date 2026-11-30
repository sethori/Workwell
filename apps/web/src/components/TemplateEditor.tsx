import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { DIRS, fieldKey, FIELD_TYPES, isNotePath, noteName, type FieldDef, type FieldType, type StageDef, type TaskDef, type Template } from '@workwell/shared';
import { useData } from '../lib/data';
import { errorText, tw } from '../lib/vault';
import { AssigneePicker } from './Assign';
import { ConfirmDialog, PromptDialog } from './Dialog';
import { Icon } from './Icon';

const TYPE_LABEL: Record<FieldType, string> = { text: 'Text', longtext: 'Long text', number: 'Number', money: 'Money', date: 'Date' };

function move<T>(list: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Edit a template: basics, fields, stages and their tasks. Changes are saved with Save. */
export function TemplateEditor({ dir, rightSlot }: { dir: string; rightSlot: HTMLElement | null }) {
  const { templates, org, entries, openPath, notify, reload, startWorkflow, open } = useData();
  const item = templates.find((t) => t.dir === dir);
  const [draft, setDraft] = useState<Template | null>(item ? structuredClone(item.template) : null);
  const [dirty, setDirty] = useState(false);
  const [ask, setAsk] = useState<'doc' | 'trash' | null>(null);

  // Take changes from disk while there is nothing unsaved here.
  useEffect(() => {
    if (item && !dirty) setDraft(structuredClone(item.template));
  }, [item, dirty]);

  const sops = useMemo(() => entries.filter((e) => e.path.startsWith(DIRS.sops + '/') && isNotePath(e.path)).map((e) => e.path), [entries]);

  if (!item || !draft) {
    return (
      <div className="stage">
        <div className="welcome">
          <h2>Template not found</h2>
          <button type="button" className="btn" onClick={() => open({ view: 'templates' })}>
            All templates
          </button>
        </div>
      </div>
    );
  }

  const set = (fn: (t: Template) => Template) => {
    setDraft((d) => fn(structuredClone(d!)));
    setDirty(true);
  };
  const setStage = (si: number, fn: (s: StageDef) => StageDef) => set((t) => ({ ...t, stages: t.stages.map((s, i) => (i === si ? fn(s) : s)) }));
  const setTask = (si: number, ti: number, patch: Partial<TaskDef>) =>
    setStage(si, (s) => ({
      ...s,
      tasks: s.tasks.map((task, i) => {
        if (i !== ti) return task;
        const next: TaskDef = { ...task, ...patch };
        for (const k of Object.keys(next) as (keyof TaskDef)[]) if (k !== 'title' && (next[k] === undefined || next[k] === '' || next[k] === false)) delete next[k];
        return next;
      }),
    }));
  const setField = (fi: number, patch: Partial<FieldDef>) => set((t) => ({ ...t, fields: t.fields.map((f, i) => (i === fi ? { ...f, ...patch } : f)) }));

  const save = async () => {
    try {
      await tw.saveTemplate(dir, draft);
      setDirty(false);
      await reload();
      notify('Template saved');
    } catch (err) {
      notify(errorText(err));
    }
  };

  const taskCount = draft.stages.reduce((n, s) => n + s.tasks.length, 0);

  return (
    <>
      <div className="topbar">
        <Icon name="template" />
        <input className="title-input" aria-label="Template name" value={draft.name} onChange={(e) => set((t) => ({ ...t, name: e.target.value }))} />
        <span className={`chip ${dirty ? 'warn' : ''}`}>{dirty ? 'Unsaved changes' : 'Saved'}</span>
        <span className="push" />
        {dirty && (
          <button type="button" className="btn" onClick={() => (setDirty(false), setDraft(structuredClone(item.template)))}>
            Discard
          </button>
        )}
        <button type="button" className="btn pri" disabled={!dirty} onClick={() => void save()}>
          Save
        </button>
        <button type="button" className="btn" disabled={dirty} title={dirty ? 'Save first' : undefined} onClick={() => startWorkflow(dir)}>
          <Icon name="play" small /> Start one
        </button>
        <button type="button" className="ib" title="Move this template to the trash" aria-label="Move this template to the trash" onClick={() => setAsk('trash')}>
          <Icon name="trash" />
        </button>
      </div>
      <div className="stage">
        <div className="wide-col tpl">
          <button type="button" className="crumbs link-btn" onClick={() => open({ view: 'templates' })}>
            <Icon name="arrowLeft" small /> All templates
          </button>

          <div className="card">
            <div className="card-h">About</div>
            <label className="field">
              <span>Description</span>
              <input className="input" value={draft.description ?? ''} placeholder="What this workflow is for" onChange={(e) => set((t) => ({ ...t, description: e.target.value || undefined }))} />
            </label>
            <div className="grid2">
              <label className="field">
                <span>Id prefix</span>
                <input
                  className="input"
                  value={draft.prefix}
                  maxLength={8}
                  onChange={(e) => set((t) => ({ ...t, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))}
                />
                <small className="muted">New workflows are numbered {draft.prefix || 'WF'}-0001, {draft.prefix || 'WF'}-0002…</small>
              </label>
              <div className="field">
                <span>Default owner</span>
                <AssigneePicker org={org} value={draft.owner} onChange={(owner) => set((t) => ({ ...t, owner }))} label="Default owner" />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              Fields
              <span className="muted small">Asked for when a workflow starts. Use them in documents as {'{{key}}'}.</span>
            </div>
            {draft.fields.length > 0 && (
              <table className="field-table">
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Placeholder</th>
                    <th>Type</th>
                    <th>Required</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {draft.fields.map((f, fi) => (
                    <tr key={fi}>
                      <td>
                        <input className="input" aria-label="Field label" value={f.label} onChange={(e) => setField(fi, { label: e.target.value })} onBlur={() => !f.key && setField(fi, { key: fieldKey(f.label) })} />
                      </td>
                      <td>
                        <input className="input mono" aria-label="Field key" value={f.key} onChange={(e) => setField(fi, { key: fieldKey(e.target.value) })} />
                      </td>
                      <td>
                        <select className="input" aria-label="Field type" value={f.type} onChange={(e) => setField(fi, { type: e.target.value as FieldType })}>
                          {FIELD_TYPES.map((x) => (
                            <option key={x} value={x}>
                              {TYPE_LABEL[x]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="center">
                        <input type="checkbox" aria-label="Required" checked={Boolean(f.required)} onChange={(e) => setField(fi, { required: e.target.checked || undefined })} />
                      </td>
                      <td className="row-actions">
                        <button type="button" className="ib" aria-label="Move up" onClick={() => set((t) => ({ ...t, fields: move(t.fields, fi, -1) }))}>
                          <Icon name="up" small />
                        </button>
                        <button type="button" className="ib" aria-label="Move down" onClick={() => set((t) => ({ ...t, fields: move(t.fields, fi, 1) }))}>
                          <Icon name="down" small />
                        </button>
                        <button type="button" className="ib" aria-label="Remove field" onClick={() => set((t) => ({ ...t, fields: t.fields.filter((_, i) => i !== fi) }))}>
                          <Icon name="close" small />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <button
              type="button"
              className="btn"
              onClick={() =>
                set((t) => {
                  const taken = new Set(t.fields.map((f) => f.key));
                  let key = 'field';
                  for (let n = 2; taken.has(key); n++) key = `field_${n}`;
                  return { ...t, fields: [...t.fields, { key, label: 'New field', type: 'text' }] };
                })
              }
            >
              <Icon name="plus" small /> Add field
            </button>
          </div>

          <h3 className="section-h">
            Stages <span className="muted small">{draft.stages.length} stages · {taskCount} tasks</span>
          </h3>
          {draft.stages.map((s, si) => (
            <section key={si} className="stage-card edit">
              <header>
                <span className="snum">{si + 1}</span>
                <input className="input stage-name" aria-label="Stage name" value={s.name} onChange={(e) => setStage(si, (x) => ({ ...x, name: e.target.value }))} />
                <span className="push" />
                <button type="button" className="ib" aria-label="Move stage up" title="Move up" onClick={() => set((t) => ({ ...t, stages: move(t.stages, si, -1) }))}>
                  <Icon name="up" small />
                </button>
                <button type="button" className="ib" aria-label="Move stage down" title="Move down" onClick={() => set((t) => ({ ...t, stages: move(t.stages, si, 1) }))}>
                  <Icon name="down" small />
                </button>
                <button type="button" className="ib" aria-label="Remove stage" title="Remove stage" onClick={() => set((t) => ({ ...t, stages: t.stages.filter((_, i) => i !== si) }))}>
                  <Icon name="trash" small />
                </button>
              </header>
              {s.tasks.map((task, ti) => (
                <div key={ti} className="tpl-task">
                  <div className="tpl-task-row">
                    <input className="input grow" aria-label="Task" value={task.title} onChange={(e) => setTask(si, ti, { title: e.target.value })} />
                    <label className="check small" title="A sign-off: done means approved">
                      <input type="checkbox" checked={Boolean(task.approval)} onChange={(e) => setTask(si, ti, { approval: e.target.checked })} />
                      Approval
                    </label>
                    <button type="button" className="ib" aria-label="Move task up" onClick={() => setStage(si, (x) => ({ ...x, tasks: move(x.tasks, ti, -1) }))}>
                      <Icon name="up" small />
                    </button>
                    <button type="button" className="ib" aria-label="Move task down" onClick={() => setStage(si, (x) => ({ ...x, tasks: move(x.tasks, ti, 1) }))}>
                      <Icon name="down" small />
                    </button>
                    <button type="button" className="ib" aria-label="Remove task" onClick={() => setStage(si, (x) => ({ ...x, tasks: x.tasks.filter((_, i) => i !== ti) }))}>
                      <Icon name="close" small />
                    </button>
                  </div>
                  <div className="tpl-task-opts">
                    <AssigneePicker org={org} value={{ group: task.group, person: task.person }} onChange={(a) => setTask(si, ti, { group: a.group, person: a.person })} compact />
                    <label className="inline-field">
                      Due in
                      <input
                        className="input tiny"
                        type="number"
                        min={0}
                        aria-label="Days after the stage starts"
                        value={task.due_in ?? ''}
                        onChange={(e) => setTask(si, ti, { due_in: e.target.value === '' ? undefined : Math.max(0, Math.round(Number(e.target.value))) })}
                      />
                      days
                    </label>
                    <select className="input" aria-label="Document" value={task.document ?? ''} onChange={(e) => setTask(si, ti, { document: e.target.value || undefined })}>
                      <option value="">No document</option>
                      {item.documents.map((d) => (
                        <option key={d} value={d}>
                          {noteName(d)}
                        </option>
                      ))}
                      {task.document && !item.documents.includes(task.document) && <option value={task.document}>{task.document} (missing)</option>}
                    </select>
                    <select className="input" aria-label="SOP" value={task.sop ?? ''} onChange={(e) => setTask(si, ti, { sop: e.target.value || undefined })}>
                      <option value="">No SOP</option>
                      {sops.map((p) => (
                        <option key={p} value={p}>
                          {p.slice(DIRS.sops.length + 1).replace(/\.md$/i, '')}
                        </option>
                      ))}
                      {task.sop && !sops.includes(task.sop) && <option value={task.sop}>{task.sop} (missing)</option>}
                    </select>
                  </div>
                  <input className="input desc" aria-label="Task instructions" placeholder="Instructions (optional)" value={task.description ?? ''} onChange={(e) => setTask(si, ti, { description: e.target.value })} />
                </div>
              ))}
              <button type="button" className="btn add-task" onClick={() => setStage(si, (x) => ({ ...x, tasks: [...x.tasks, { title: 'New task' }] }))}>
                <Icon name="plus" small /> Add task
              </button>
            </section>
          ))}
          <button type="button" className="btn" onClick={() => set((t) => ({ ...t, stages: [...t.stages, { name: `Stage ${t.stages.length + 1}`, tasks: [] }] }))}>
            <Icon name="plus" small /> Add stage
          </button>
        </div>
      </div>

      {rightSlot &&
        createPortal(
          <aside className="right" aria-label="Template documents">
            <div className="sech">
              <span>Document templates</span>
              <button type="button" className="ib" title="New document template" aria-label="New document template" onClick={() => setAsk('doc')}>
                <Icon name="plus" small />
              </button>
            </div>
            {item.documents.map((d) => (
              <button key={d} type="button" className="it" onClick={() => openPath(`${dir}/${d}`)}>
                <Icon name="note" small />
                <span className="label">{noteName(d)}</span>
              </button>
            ))}
            {item.documents.length === 0 && <div className="empty">None yet.</div>}
            <div className="hint">
              Each new workflow gets a copy of these, with placeholders filled in:{' '}
              {['id', 'title', 'today', 'owner', ...draft.fields.map((f) => f.key)].map((k) => (
                <code key={k}>{`{{${k}}}`} </code>
              ))}
            </div>
            <div className="hint">Files in this template's attachments folder (blank forms, spreadsheets) are copied too.</div>
          </aside>,
          rightSlot,
        )}

      {ask === 'doc' && (
        <PromptDialog
          title="New document template"
          label="Name"
          sub={`In ${dir}`}
          confirm="Create"
          onClose={() => setAsk(null)}
          onSubmit={async (name) => {
            const p = await tw.createNote(dir, name, `# ${name} for {{id}}\n\n`);
            await reload();
            openPath(p);
          }}
        />
      )}
      {ask === 'trash' && (
        <ConfirmDialog
          title={`Move the ${draft.name} template to the trash?`}
          message="Workflows already started from it are not affected. You can restore it from your system's trash."
          confirm="Move to trash"
          danger
          onClose={() => setAsk(null)}
          onConfirm={async () => {
            await tw.trash(dir);
            await reload();
            open({ view: 'templates' });
          }}
        />
      )}
    </>
  );
}

/** All templates, with a button to make a new one. */
export function TemplateList() {
  const { templates, workflows, open, startWorkflow, reload } = useData();
  const [ask, setAsk] = useState(false);
  return (
    <>
      <div className="topbar">
        <Icon name="template" />
        <h1 className="title-static">Templates</h1>
        <span className="chip">{templates.length}</span>
        <span className="push" />
        <button type="button" className="btn pri" onClick={() => setAsk(true)}>
          <Icon name="plus" small /> New template
        </button>
      </div>
      <div className="stage">
        <div className="wide-col">
          <p className="muted">A template describes how a kind of work goes: its stages, the tasks in each, who usually does them, and the documents and SOPs they use.</p>
          <div className="tiles">
            {templates.map((t) => {
              const used = workflows.filter((w) => w.workflow.template === t.template.name);
              return (
                <div key={t.dir} className="tile" data-template={t.dir}>
                  <button type="button" className="tile-main" onClick={() => open({ view: 'templates', path: t.dir })}>
                    <span className="strong">{t.template.name}</span>
                    {t.template.description && <span className="muted small">{t.template.description}</span>}
                    <span className="faint small">
                      {t.template.stages.length} stages · {t.template.stages.reduce((n, s) => n + s.tasks.length, 0)} tasks · {t.documents.length} documents · {used.filter((w) => w.workflow.status === 'active').length} active
                    </span>
                  </button>
                  <button type="button" className="btn" onClick={() => startWorkflow(t.dir)}>
                    <Icon name="play" small /> Start
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {ask && (
        <PromptDialog
          title="New template"
          label="Name"
          sub="For example: Employee onboarding, Contract review, Travel request"
          confirm="Create"
          onClose={() => setAsk(false)}
          onSubmit={async (name) => {
            const dir = await tw.createTemplate(name);
            await reload();
            open({ view: 'templates', path: dir });
          }}
        />
      )}
    </>
  );
}
