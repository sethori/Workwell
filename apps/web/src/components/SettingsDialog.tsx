import { useState } from 'react';
import { ACCENT_PRESETS, DENSITIES, THEME_MODES, type AccentPreset, type Preferences } from '@notes/shared';
import { tw, type UpdateStatus, type WorkspaceInfo } from '../lib/vault';
import { Dialog } from './Dialog';
import { UpdatesSection } from './UpdatesSection';

/** How to add the app's MCP server to an agent, quoted for a shell. */
function claudeCommand(cmd: string[], windows: boolean): string {
  const q = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : windows ? `"${s}"` : `'${s.replace(/'/g, `'\\''`)}'`);
  return `claude mcp add --scope user thoughtwell -- ${cmd.map(q).join(' ')}`;
}

export function SettingsDialog({
  prefs,
  info,
  update,
  onChange,
  onUserName,
  onClose,
}: {
  prefs: Preferences;
  info: WorkspaceInfo;
  update: UpdateStatus | null;
  onChange: (p: Preferences) => void;
  onUserName: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(info.userName);
  const choice = <T extends string>(label: string, values: readonly T[], value: T, set: (v: T) => void, swatch?: (v: T) => string) => (
    <div className="field">
      <span>{label}</span>
      <div className="choices">
        {values.map((v) => (
          <button key={v} type="button" className={`choice ${v === value ? 'on' : ''}`} onClick={() => set(v)}>
            {swatch && <i className="swatch" style={{ background: swatch(v) }} />}
            {v[0]!.toUpperCase() + v.slice(1)}
          </button>
        ))}
      </div>
    </div>
  );
  const mcp = claudeCommand(info.mcpCommand, info.platform === 'win32');
  return (
    <Dialog title="Settings" onClose={onClose}>
      <label className="field">
        <span>Your name</span>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() !== info.userName && onUserName(name.trim())}
          placeholder="As it appears in the org chart"
        />
        <small className="muted">Written in workflow activity, and used to find your tasks when it matches a person in the org chart.</small>
      </label>
      {choice('Mode', THEME_MODES, prefs.mode, (mode) => onChange({ ...prefs, mode }))}
      {choice('Accent', Object.keys(ACCENT_PRESETS) as AccentPreset[], prefs.accent, (accent) => onChange({ ...prefs, accent }), (v) => ACCENT_PRESETS[v][prefs.mode])}
      {choice('Density', DENSITIES, prefs.density, (density) => onChange({ ...prefs, density }))}
      <div className="field">
        <span>Workspace folder</span>
        <code className="path">{info.root}</code>
        <div className="row">
          <button type="button" className="btn" onClick={() => void tw.copyText(info.root)}>
            Copy path
          </button>
          <button type="button" className="btn" onClick={() => void tw.reveal('AGENTS.md')}>
            Show in file manager
          </button>
          <button type="button" className="btn" onClick={() => void tw.chooseWorkspace()}>
            Open another workspace…
          </button>
        </div>
      </div>
      <div className="field">
        <span>AI agents (MCP)</span>
        <small className="muted">Agents such as Claude Code can read your workflows, update tasks and draft documents through Thoughtwell's MCP server. To add it to Claude Code:</small>
        <code className="path">{mcp}</code>
        <div className="row">
          <button type="button" className="btn" onClick={() => void tw.copyText(mcp)}>
            Copy command
          </button>
        </div>
      </div>
      {update && <UpdatesSection status={update} />}
      <p className="hint">
        Thoughtwell {info.version}. Everything stays on this computer: your workflows are the Markdown files in the workspace folder. App settings live in {info.appData}.
      </p>
    </Dialog>
  );
}
