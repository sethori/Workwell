import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { DIRS, dirname as posixDirname, markdownToHtmlPage, noteName, ORG_FILE } from '@workwell/shared';
import { VaultError, VaultService } from '@workwell/vault';
import { findWorkspace, runStdio } from '@workwell/mcp';
import { CALLS, type Bridge, type Call, type Reply } from './bridge';
import { handleApp, handleVault, registerSchemes } from './protocols';
import { smokeTest } from './smoke';
import { Updater } from './updates';

export const PRODUCT = 'Workwell';

// --smoke: start on a throwaway workspace, check the app end to end, print SMOKE OK and exit.
const SMOKE = process.argv.includes('--smoke');
// --mcp: no window; serve the workspace to an AI agent over MCP on stdin/stdout (see packages/mcp).
const MCP = process.argv.includes('--mcp');
const DEV_URL = process.env.WORKWELL_DEV_URL;
const WINDOWS = process.platform === 'win32';
const here = dirname(fileURLToPath(import.meta.url));

// AppImages cannot ship the SUID helper Chromium's sandbox wants.
if (process.env.APPIMAGE || SMOKE) app.commandLine.appendSwitch('no-sandbox');
if (SMOKE) app.setPath('userData', mkdtempSync(join(tmpdir(), 'workwell-smoke-')));
if (MCP) app.disableHardwareAcceleration();

registerSchemes();

const resources = process.env.WORKWELL_RESOURCES ?? process.resourcesPath;
const settingsFile = () => join(app.getPath('userData'), 'settings.json');

interface Settings {
  /** The workspace folder. (Older notes-app versions used vaultPath for a different kind of folder; it is ignored.) */
  workspacePath?: string;
  /** Your name in workflow activity. */
  userName?: string;
  /** Check for updates when the app opens (default on). */
  autoUpdate?: boolean;
}

function loadSettings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsFile(), 'utf8')) as Settings;
  } catch {
    return {};
  }
}

function saveSettings(s: Settings): void {
  mkdirSync(dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

function userName(): string {
  const saved = loadSettings().userName?.trim();
  if (saved) return saved;
  try {
    return userInfo().username;
  } catch {
    return 'me';
  }
}

// Linux: the AppImage replaces itself. Windows: an installed copy downloads the new installer.
const updater = new Updater({
  version: app.getVersion(),
  target: process.env.APPIMAGE ?? (WINDOWS && app.isPackaged ? join(app.getPath('userData'), 'updates') : undefined),
  platform: process.platform,
  arch: process.arch,
  auto: () => loadSettings().autoUpdate !== false,
  onStatus: (s) => win?.webContents.send('tw:update', s),
});

/** Windows: run the downloaded installer silently, once. With relaunch, it starts the app again afterwards. */
let installerStarted = false;
function runInstaller(relaunch: boolean): void {
  if (installerStarted || !updater.installer || !existsSync(updater.installer)) return;
  installerStarted = true;
  spawn(updater.installer, ['/S', ...(relaunch ? ['--force-run'] : [])], { detached: true, stdio: 'ignore' }).unref();
}

let service: VaultService | null = null;
let win: BrowserWindow | null = null;
let unwatch: (() => void) | null = null;

/** A folder is fine for a workspace if it is empty, missing, or already looks like one. */
function looksUsable(dir: string): boolean {
  if (!existsSync(dir)) return true;
  const names = readdirSync(dir).filter((n) => !n.startsWith('.'));
  return names.length === 0 || (names.includes(DIRS.workflows) && names.includes(DIRS.templates));
}

async function askForWorkspace(parent: BrowserWindow | null, firstRun: boolean): Promise<string | null> {
  const suggested = join(homedir(), 'Workflows');
  if (firstRun) {
    const r = await dialog.showMessageBox({
      type: 'question',
      buttons: [`Use ${suggested}`, 'Choose another folder…', 'Quit'],
      defaultId: 0,
      cancelId: 2,
      message: `Where should ${PRODUCT} keep your workflows?`,
      detail:
        'Your workflows, templates, SOPs and org chart are ordinary Markdown files in a folder on this computer. ' +
        'You can back it up, sync it, or point AI agents at it.',
    });
    if (r.response === 2) return null;
    if (r.response === 0) {
      if (looksUsable(suggested)) return suggested;
      await dialog.showMessageBox({ type: 'info', message: `${suggested} already has other files in it.`, detail: `Choose an empty folder or an existing ${PRODUCT} workspace.` });
    }
  }
  for (;;) {
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose a workspace folder',
      buttonLabel: 'Use this folder',
      defaultPath: homedir(),
      properties: ['openDirectory', 'createDirectory'],
    };
    const picked = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
    const dir = picked.canceled ? undefined : picked.filePaths[0];
    if (!dir) return null;
    if (looksUsable(dir)) return dir;
    const r = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Choose again', 'Use it anyway'],
      defaultId: 0,
      cancelId: 0,
      message: 'That folder already has other files in it.',
      detail: `${PRODUCT} will add Workflows/, Templates/, SOPs/, Org/ and AGENTS.md next to them. It never deletes or changes your existing files.`,
    });
    if (r.response === 1) return dir;
  }
}

async function openWorkspace(dir: string): Promise<void> {
  unwatch?.();
  await service?.close();
  service = await VaultService.open(dir, { watch: true });
  unwatch = service.onChange((e) => win?.webContents.send('tw:changed', e.paths));
}

function ws(): VaultService {
  if (!service) throw new VaultError('not_found', 'No workspace is open');
  return service;
}

const me = () => ({ by: userName() });

/** Saves a Markdown document as a PDF, rendered in a hidden window with scripts off. */
async function exportPdf(path: string): Promise<string | null> {
  const { content } = await ws().vault.read(path);
  const dir = posixDirname(path);
  const base = 'vault://f/' + (dir ? dir.split('/').map(encodeURIComponent).join('/') + '/' : '');
  const page = markdownToHtmlPage(content, { title: noteName(path), baseHref: base, footer: `${path} · exported ${new Date().toLocaleString()}` });
  const opts: Electron.SaveDialogOptions = {
    title: 'Export as PDF',
    defaultPath: join(app.getPath('documents'), `${noteName(path)}.pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  };
  const target = SMOKE ? join(app.getPath('userData'), 'export.pdf') : (win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)).filePath;
  if (!target) return null;
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, contextIsolation: true } });
  try {
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(page));
    const pdf = await pdfWin.webContents.printToPDF({ printBackground: true, margins: { marginType: 'default' } });
    await writeFile(target, pdf);
  } finally {
    pdfWin.destroy();
  }
  return target;
}

// ---------------------------------------------------------------- calls from the web app

const handlers: { [K in Call]: (...args: Parameters<Bridge[K]>) => ReturnType<Bridge[K]> | Awaited<ReturnType<Bridge[K]>> } = {
  info: () => ({ root: ws().root, version: app.getVersion(), appData: app.getPath('userData'), mcpCommand: mcpCommand(), userName: userName(), platform: process.platform }),
  async setUserName(name) {
    saveSettings({ ...loadSettings(), userName: name.trim() || undefined });
  },
  updateStatus: () => updater.status(),
  checkForUpdates: () => updater.check(),
  setUpdateOptions({ auto }) {
    if (auto !== undefined) saveSettings({ ...loadSettings(), autoUpdate: auto });
    updater.changed();
    return updater.status();
  },
  async restartToUpdate() {
    if (updater.status().state !== 'ready') throw new VaultError('invalid', 'No update is waiting');
    if (WINDOWS) {
      // The installer closes this copy, installs over it and starts the new one.
      runInstaller(true);
      app.quit();
      return;
    }
    if (!process.env.APPIMAGE) throw new VaultError('invalid', 'No update is waiting');
    // The new AppImage is already at $APPIMAGE; start it with the same arguments and quit this one.
    app.relaunch({ execPath: process.env.APPIMAGE, args: process.argv.slice(1) });
    app.quit();
  },

  workflows: () => ws().workspace.workflows(),
  workflow: (dir) => ws().workspace.workflow(dir),
  async startWorkflow(templateDir, input) {
    const dir = await ws().workspace.start(templateDir, input, me());
    await ws().touched(dir);
    return dir;
  },
  async updateTask(dir, taskId, patch) {
    const w = await ws().workspace.updateTask(dir, taskId, patch, me());
    await ws().touched(`${dir}/workflow.md`);
    return w;
  },
  async updateWorkflow(dir, patch) {
    const w = await ws().workspace.updateWorkflow(dir, patch, me());
    await ws().touched(`${dir}/workflow.md`);
    return w;
  },
  async addComment(dir, text) {
    const w = await ws().workspace.comment(dir, text, me());
    await ws().touched(`${dir}/workflow.md`);
    return w;
  },
  templates: () => ws().workspace.templates(),
  async createTemplate(name) {
    const dir = await ws().workspace.createTemplate(name);
    await ws().touched(dir);
    return dir;
  },
  async saveTemplate(dir, template) {
    await ws().workspace.saveTemplate(dir, template);
    await ws().touched(`${dir}/template.md`);
  },
  org: () => ws().workspace.org(),
  async saveOrg(org) {
    await ws().workspace.saveOrg(org);
    await ws().touched(ORG_FILE);
  },

  list: () => ws().vault.list(),
  read: (path) => ws().vault.read(path),
  async write(path, content, expectedVersion) {
    const r = await ws().vault.write(path, content, { expectedVersion });
    await ws().touched(path);
    return r;
  },
  async createNote(dir, title, body) {
    const p = await ws().vault.createNote(dir, title, body);
    await ws().touched(p);
    return p;
  },
  createFolder: (dir, name) => ws().vault.createFolder(dir, name),
  async move(from, to) {
    const p = await ws().vault.move(from, to);
    ws().index.removeUnder(from);
    await ws().touched(p);
    return p;
  },
  async trash(path) {
    const abs = ws().vault.checkDeletable(path);
    await shell.trashItem(abs);
    ws().index.removeUnder(path);
  },
  async saveAttachment(notePath, fileName, bytes) {
    const r = await ws().vault.saveAttachment(notePath, fileName, bytes);
    await ws().touched(r.path);
    return r;
  },
  async importPaths(absPaths, destDir) {
    const out = await ws().vault.importPaths(absPaths, destDir);
    await ws().touched(...out);
    return out;
  },
  async pickAndImport(destDir) {
    const opts: Electron.OpenDialogOptions = { title: 'Add files', buttonLabel: 'Add', properties: ['openFile', 'multiSelections'] };
    const picked = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled) return [];
    return handlers.importPaths(picked.filePaths, destDir);
  },
  exportPdf: (path) => exportPdf(path),
  search: (q, section) => ws().index.search(q, { section, limit: 50 }),
  backlinks: (path) => ws().index.backlinks(path),
  resolveLink: (target, from) => ws().index.resolveLink(target, from),
  async reveal(path) {
    shell.showItemInFolder(ws().vault.resolve(path));
  },
  async openWithDefaultApp(path) {
    const err = await shell.openPath(ws().vault.resolve(path));
    if (err) throw new VaultError('invalid', err);
  },
  async openUrl(url) {
    if (!/^(https?|mailto):/i.test(url)) throw new VaultError('invalid', 'Only web and mail links open outside the app');
    await shell.openExternal(url);
  },
  async chooseWorkspace() {
    const dir = await askForWorkspace(win, false);
    if (!dir) return;
    await openWorkspace(dir);
    saveSettings({ ...loadSettings(), workspacePath: dir });
    win?.webContents.reload();
  },
  async copyText(text) {
    clipboard.writeText(text);
  },
};

function registerCalls(): void {
  for (const name of CALLS) {
    ipcMain.handle(`tw:${name}`, async (event, ...args: unknown[]): Promise<Reply<unknown>> => {
      // Only our own window may call in.
      if (!win || event.sender !== win.webContents) return { ok: false, code: 'denied', message: 'Not allowed' };
      try {
        const fn = handlers[name] as (...a: unknown[]) => unknown;
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        const code = err instanceof VaultError ? err.code : 'error';
        return { ok: false, code, message: (err as Error).message };
      }
    });
  }
}

// ---------------------------------------------------------------- window and menu

function appUrl(): string {
  return DEV_URL ?? 'app://workwell/index.html';
}

function createWindow(show: boolean): BrowserWindow {
  const w = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show,
    backgroundColor: '#0f1115',
    title: PRODUCT,
    icon: join(here, 'icon.png'),
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The built-in PDF viewer.
      plugins: true,
    },
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, target) => {
    if (target.startsWith(appUrl().replace(/index\.html$/, ''))) return;
    e.preventDefault();
    if (/^(https?|mailto):/i.test(target)) void shell.openExternal(target);
  });
  return w;
}

async function loadApp(w: BrowserWindow): Promise<void> {
  // In development the Vite server may still be starting.
  for (let i = 0; ; i++) {
    try {
      await w.loadURL(appUrl());
      return;
    } catch (err) {
      if (!DEV_URL || i > 60) throw err;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

const send = (command: string) => () => win?.webContents.send('tw:command', command);

function buildMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        { label: 'Start a workflow…', accelerator: 'CmdOrCtrl+N', click: send('new-workflow') },
        { label: 'Search', accelerator: 'CmdOrCtrl+K', click: send('search') },
        { type: 'separator' },
        { label: 'Open another workspace folder…', click: () => void handlers.chooseWorkspace() },
        { label: 'Show workspace in file manager', click: () => service && void shell.openPath(service.root) },
        { label: 'Copy workspace path (for your AI agents)', click: () => service && clipboard.writeText(service.root) },
        { type: 'separator' },
        { label: 'Check for updates…', click: send('check-updates') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- start

/**
 * How an agent starts this app as its MCP server: the AppImage or installed app itself, or Electron
 * with this app in development. On Linux, agents often start servers without a display, and Chromium
 * picks its display platform before any app code runs, so the headless switch has to be on the command line.
 */
export const MCP_ARGS = WINDOWS ? ['--mcp'] : ['--mcp', '--ozone-platform=headless'];
function mcpCommand(): string[] {
  if (process.env.APPIMAGE) return [process.env.APPIMAGE, ...MCP_ARGS];
  if (app.isPackaged) return [process.execPath, ...MCP_ARGS];
  return [process.execPath, app.getAppPath(), ...MCP_ARGS];
}

/** --mcp: serve the workspace the app last opened (or --workspace) to one agent, then exit when it disconnects. */
async function runMcpMode(): Promise<void> {
  if (WINDOWS) {
    // Electron's main process can't read stdin on Windows: run the server as plain Node in a child
    // that inherits the agent's stdio, and exit with it.
    const args = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => a !== '--mcp');
    const child = spawn(process.execPath, [join(here, 'mcp.mjs'), ...args], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', WORKWELL_SETTINGS_DIR: app.getPath('userData'), WORKWELL_VERSION: app.getVersion() },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.on('exit', (code) => app.exit(code ?? 1));
    child.on('error', (err) => {
      console.error(err);
      app.exit(1);
    });
    return;
  }
  const dir = findWorkspace(process.argv, app.getPath('userData'));
  if (!dir || !existsSync(dir)) {
    console.error(`${PRODUCT}: no workspace found. Open ${PRODUCT} once to choose one, or pass --workspace <folder>.`);
    app.exit(2);
    return;
  }
  await runStdio(dir, { version: app.getVersion() });
  app.exit(0);
}

async function main(): Promise<void> {
  // Runs alongside the open app, so it must not take the single-instance lock.
  if (MCP) return runMcpMode();
  if (!SMOKE && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    void service?.close();
  });
  // Windows: a downloaded update installs as the app closes, so the next start runs it.
  app.on('will-quit', () => {
    if (WINDOWS && !SMOKE) runInstaller(false);
  });

  await app.whenReady();
  buildMenu();
  registerCalls();
  if (!DEV_URL) handleApp(join(resources, 'web'));
  handleVault(() => service?.vault ?? null);

  let dir: string | null | undefined = SMOKE ? join(app.getPath('userData'), 'workspace') : loadSettings().workspacePath;
  if (dir && !existsSync(dir) && !SMOKE) {
    await dialog.showMessageBox({ type: 'warning', message: 'Your workspace folder is missing', detail: `${dir} could not be found. It may be on a drive that is not connected. Choose where your workspace is.` });
    dir = null;
  }
  if (!dir) {
    dir = await askForWorkspace(null, true);
    if (!dir) {
      app.quit();
      return;
    }
    saveSettings({ ...loadSettings(), workspacePath: dir });
  }
  await openWorkspace(dir);

  win = createWindow(!SMOKE);
  try {
    await loadApp(win);
  } catch (err) {
    if (!SMOKE) dialog.showErrorBox(`${PRODUCT} could not start`, (err as Error).message);
    throw err;
  }

  if (SMOKE) {
    try {
      await smokeTest(win, ws(), { exportPdf });
      console.log('SMOKE OK');
      await service?.close();
      app.exit(0);
    } catch (err) {
      console.error(`SMOKE FAILED: ${(err as Error).message}`);
      app.exit(1);
    }
    return;
  }

  // Look for a newer release once the window is up. Builds that aren't releases (0.0.0) only check when asked.
  if (updater.status().state !== 'unsupported' && app.getVersion() !== '0.0.0' && loadSettings().autoUpdate !== false) {
    setTimeout(() => void updater.check(), 5000);
  }
}

main().catch((err) => {
  console.error(err);
  if (SMOKE) console.error('SMOKE FAILED');
  app.exit(1);
});
