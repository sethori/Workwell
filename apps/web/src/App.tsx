import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DIRS,
  isoDate,
  isOverdue,
  openTasks,
  TEMPLATE_FILE,
  templateDirOf,
  WORKFLOW_FILE,
  workflowDirOf,
  type Entry,
  type Org,
  type Preferences,
} from '@notes/shared';
import { hasBridge, tw, type TemplateItem, type UpdateStatus, type WorkflowItem, type WorkspaceInfo } from './lib/vault';
import { applyTheme, keep, loadPreferences, remember, savePreferences } from './lib/theme';
import { DataContext, navFor, type AppData, type Nav, type View } from './lib/data';
import { Rail } from './components/Rail';
import { FileTree } from './components/FileTree';
import { DocumentView } from './components/DocumentView';
import { FileView } from './components/FileView';
import { Home } from './components/Home';
import { WorkflowList } from './components/WorkflowList';
import { WorkflowPage } from './components/WorkflowPage';
import { TemplateEditor, TemplateList } from './components/TemplateEditor';
import { OrgChart } from './components/OrgChart';
import { SearchDialog } from './components/SearchDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { StartWorkflowDialog } from './components/StartWorkflowDialog';
import { Icon } from './components/Icon';

const EMPTY_ORG: Org = { groups: [], people: [], extra: {} };

/** Workflow.md and template.md open as their pages, not as documents. */
function normalize(nav: Nav): Nav {
  const p = nav.path;
  if (!p) return nav;
  const w = workflowDirOf(p);
  if (w && (p === w || p === `${w}/${WORKFLOW_FILE}`)) return { view: 'workflows', path: w };
  const t = templateDirOf(p);
  if (t && (p === t || p === `${t}/${TEMPLATE_FILE}`)) return { view: 'templates', path: t };
  if (p === DIRS.org || p.startsWith(`${DIRS.org}/`)) return { view: 'org' };
  return nav;
}

export function App() {
  const [prefs, setPrefs] = useState<Preferences>(loadPreferences);
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [org, setOrg] = useState<Org>(EMPTY_ORG);
  const [nav, setNav] = useState<Nav>(() => normalize(remember<Nav>('nav', { view: 'home' })));
  const [changed, setChanged] = useState<{ paths: string[]; n: number }>({ paths: [], n: 0 });
  const [rightSlot, setRightSlot] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'search' | 'settings' } | { kind: 'start'; template?: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  // The "restart to update" notice was closed for this version.
  const [laterFor, setLaterFor] = useState<string | null>(null);

  useEffect(() => applyTheme(prefs), [prefs]);

  const reload = useCallback(async () => {
    const [e, w, t, o] = await Promise.all([tw.list(), tw.workflows(), tw.templates(), tw.org()]);
    setEntries(e);
    setWorkflows(w);
    setTemplates(t);
    setOrg(o);
  }, []);

  useEffect(() => {
    if (!hasBridge) return;
    void tw.info().then(setInfo);
    void tw.updateStatus().then(setUpdate);
    const offUpdate = tw.onUpdate(setUpdate);
    void reload();
    // Anything that changes the folder (you, an agent, a sync tool) refreshes what is shown.
    let t: number | undefined;
    const offChange = tw.onChange((paths) => {
      setChanged((c) => ({ paths, n: c.n + 1 }));
      window.clearTimeout(t);
      t = window.setTimeout(() => void reload(), 120);
    });
    return () => {
      offUpdate();
      offChange();
    };
  }, [reload]);

  const notify = useCallback((msg: string) => setToast(msg), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const open = useCallback((next: Nav) => {
    const n = normalize(next);
    setNav(n);
    keep('nav', n);
  }, []);
  const openPath = useCallback((path: string) => open(navFor(path)), [open]);
  const startWorkflow = useCallback((template?: string) => setDialog({ kind: 'start', template }), []);

  const entry = useMemo(() => (nav.path ? (entries.find((e) => e.path === nav.path) ?? null) : null), [entries, nav.path]);

  // A file that isn't there any more (deleted, renamed): list again once before closing it.
  const recheck = useRef<string | null>(null);
  useEffect(() => {
    const p = nav.path;
    if (!p || entry || !entries.length) return;
    if (recheck.current === p) {
      recheck.current = null;
      open({ view: nav.view });
    } else {
      recheck.current = p;
      void reload();
    }
  }, [nav, entries, entry, open, reload]);

  useEffect(() => {
    if (!hasBridge) return;
    return tw.onCommand((cmd) => {
      if (cmd === 'search') setDialog({ kind: 'search' });
      else if (cmd === 'new-workflow') setDialog({ kind: 'start' });
      else if (cmd === 'check-updates') {
        setDialog({ kind: 'settings' });
        void tw.checkForUpdates();
      }
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setDialog({ kind: 'search' });
      }
    };
    window.addEventListener('keydown', onKey);
    // Files dropped outside a drop zone must not replace the app.
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const me = useMemo(() => {
    const n = info?.userName.trim().toLowerCase();
    return n ? org.people.find((p) => p.name.toLowerCase() === n || p.id === n) : undefined;
  }, [org, info]);

  const today = isoDate();
  const overdue = useMemo(() => workflows.reduce((n, w) => n + openTasks(w.workflow).filter((t) => isOverdue(t.due, today)).length, 0), [workflows, today]);

  const data: AppData | null = useMemo(
    () => (info ? { info, org, workflows, templates, entries, changed, me, open, openPath, startWorkflow, notify, reload } : null),
    [info, org, workflows, templates, entries, changed, me, open, openPath, startWorkflow, notify, reload],
  );

  if (!hasBridge) {
    return (
      <div className="stage">
        <div className="welcome">
          <h2>Thoughtwell runs as a desktop app</h2>
          <p>Start it with pnpm dev (which opens the desktop window), or install the AppImage or the Windows installer.</p>
        </div>
      </div>
    );
  }
  if (!data || !info) return null;

  const isFile = Boolean(entry && entry.kind !== 'dir');
  const view: View = nav.view;
  const showTree = view === 'sops';

  let center: React.ReactNode;
  if (isFile && entry!.kind === 'note') {
    center = (
      <DocumentView
        key={entry!.path}
        path={entry!.path}
        changed={changed}
        rightSlot={rightSlot}
        onOpen={openPath}
        onRenamed={(p) => {
          openPath(p);
          void reload();
        }}
        onClosed={() => {
          open({ view });
          void reload();
        }}
        notify={notify}
      />
    );
  } else if (isFile) {
    center = <FileView key={entry!.path} entry={entry!} rightSlot={rightSlot} onOpen={openPath} onClosed={() => open({ view })} notify={notify} />;
  } else if (view === 'workflows') {
    center = nav.path ? <WorkflowPage key={nav.path} dir={nav.path} rightSlot={rightSlot} /> : <WorkflowList />;
  } else if (view === 'templates') {
    center = nav.path ? <TemplateEditor key={nav.path} dir={nav.path} rightSlot={rightSlot} /> : <TemplateList />;
  } else if (view === 'org') {
    center = <OrgChart />;
  } else if (view === 'sops') {
    center = (
      <div className="stage">
        <div className="welcome">
          <Icon name="book" />
          <h2>Standard operating procedures</h2>
          <p>Write how things are done here, one document per procedure. Link them from template tasks so they show up right where the work happens.</p>
        </div>
      </div>
    );
  } else {
    center = <Home />;
  }

  return (
    <DataContext.Provider value={data}>
      <div className={`app view-${view}`} data-app-ready>
        <Rail view={view} overdue={overdue} onView={(v) => open({ view: v })} onSearch={() => setDialog({ kind: 'search' })} onSettings={() => setDialog({ kind: 'settings' })} />
        {showTree && (
          <FileTree
            root={DIRS.sops}
            title="SOPs"
            newLabel="New SOP"
            entries={entries}
            selected={nav.path ?? null}
            onOpen={openPath}
            onMoved={(from, to) => {
              if (nav.path === from) openPath(to);
              else if (nav.path?.startsWith(from + '/')) openPath(to + nav.path.slice(from.length));
              void reload();
            }}
            notify={notify}
          />
        )}
        <main className="center">{center}</main>
        {/* The open page puts its own panel here. */}
        <div className="right-slot" ref={setRightSlot} />

        {dialog?.kind === 'search' && <SearchDialog onOpen={openPath} onClose={() => setDialog(null)} />}
        {dialog?.kind === 'start' && <StartWorkflowDialog initialTemplate={dialog.template} onClose={() => setDialog(null)} />}
        {dialog?.kind === 'settings' && (
          <SettingsDialog
            prefs={prefs}
            info={info}
            update={update}
            onChange={(p) => {
              setPrefs(p);
              savePreferences(p);
            }}
            onUserName={(name) => void tw.setUserName(name).then(() => tw.info().then(setInfo))}
            onClose={() => setDialog(null)}
          />
        )}
        {update?.state === 'ready' && laterFor !== update.latest && dialog?.kind !== 'settings' && (
          <div className="update-notice" role="status">
            <span>
              Thoughtwell {update.latest} is {info.platform === 'win32' ? 'downloaded and installs when you close the app' : 'installed and starts next time you open it'}.
            </span>
            <button type="button" className="btn pri" onClick={() => void tw.restartToUpdate()}>
              Restart now
            </button>
            <button type="button" className="btn" onClick={() => setLaterFor(update.latest ?? null)}>
              Later
            </button>
          </div>
        )}
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
    </DataContext.Provider>
  );
}
