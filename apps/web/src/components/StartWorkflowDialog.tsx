import { useMemo, useState } from 'react';
import type { Assignee, FieldDef } from '@workwell/shared';
import { useData } from '../lib/data';
import { errorText, tw } from '../lib/vault';
import { AssigneePicker } from './Assign';
import { Dialog } from './Dialog';

export function FieldInput({ def, value, onChange, id }: { def: FieldDef; value: string; onChange: (v: string) => void; id?: string }) {
  if (def.type === 'longtext') return <textarea id={id} className="input" rows={3} value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <input
      id={id}
      className="input"
      type={def.type === 'date' ? 'date' : 'text'}
      inputMode={def.type === 'number' || def.type === 'money' ? 'decimal' : undefined}
      placeholder={def.type === 'money' ? '$0.00' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** Pick a template, give the workflow a title, fill in its fields and choose an owner. */
export function StartWorkflowDialog({ initialTemplate, onClose }: { initialTemplate?: string; onClose: () => void }) {
  const { templates, org, open, reload } = useData();
  const [dir, setDir] = useState(initialTemplate ?? templates[0]?.dir ?? '');
  const item = useMemo(() => templates.find((t) => t.dir === dir), [templates, dir]);
  const [title, setTitle] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [owner, setOwner] = useState<Assignee | null>(null);
  const [due, setDue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!templates.length) {
    return (
      <Dialog title="Start a workflow" onClose={onClose}>
        <p className="muted">There are no templates yet. Make one on the Templates page first: it says what stages and tasks this kind of work has.</p>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn pri"
            onClick={() => {
              onClose();
              open({ view: 'templates' });
            }}
          >
            Go to Templates
          </button>
        </div>
      </Dialog>
    );
  }

  const t = item?.template;
  const effectiveOwner = owner ?? t?.owner ?? {};
  return (
    <Dialog title="Start a workflow" onClose={onClose} wide>
      <form
        className="start-dialog"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!item || !title.trim()) return;
          setBusy(true);
          setError(null);
          try {
            const created = await tw.startWorkflow(item.dir, { title, fields, owner: effectiveOwner, due: due || undefined });
            await reload();
            onClose();
            open({ view: 'workflows', path: created });
          } catch (err) {
            setError(errorText(err));
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span>Kind of workflow</span>
          <select
            className="input"
            value={dir}
            onChange={(e) => {
              setDir(e.target.value);
              setOwner(null);
            }}
          >
            {templates.map((x) => (
              <option key={x.dir} value={x.dir}>
                {x.template.name}
              </option>
            ))}
          </select>
          {t?.description && <small className="muted">{t.description}</small>}
        </label>
        <label className="field">
          <span>Title</span>
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t ? `For example: ${t.name === 'Procurement request' ? 'Laptops for new hires' : 'What this one is about'}` : ''} maxLength={120} />
        </label>
        {t?.fields.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`f-${f.key}`}>
              <span>
                {f.label}
                {f.required && <b className="req"> *</b>}
              </span>
            </label>
            <FieldInput id={`f-${f.key}`} def={f} value={fields[f.key] ?? ''} onChange={(v) => setFields((x) => ({ ...x, [f.key]: v }))} />
          </div>
        ))}
        <div className="field">
          <span>Owner</span>
          <AssigneePicker org={org} value={effectiveOwner} onChange={setOwner} label="Owner" />
        </div>
        <label className="field">
          <span>Due date (optional)</span>
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        {t && (
          <p className="hint flush">
            {t.stages.length} stages, {t.stages.reduce((n, s) => n + s.tasks.length, 0)} tasks
            {item!.documents.length ? `, and ${item!.documents.length} document${item!.documents.length === 1 ? '' : 's'} to fill in (${item!.documents.join(', ')})` : ''}.
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn pri" disabled={busy || !title.trim() || !item}>
            Start
          </button>
        </div>
      </form>
    </Dialog>
  );
}
