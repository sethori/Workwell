import type { View } from '../lib/data';
import { Icon, type IconName } from './Icon';

const VIEWS: [View, IconName, string][] = [
  ['home', 'home', 'Home'],
  ['workflows', 'workflow', 'Workflows'],
  ['templates', 'template', 'Templates'],
  ['sops', 'book', 'SOPs'],
  ['org', 'org', 'Org chart'],
];

export function Rail({ view, overdue, onView, onSearch, onSettings }: { view: View; overdue: number; onView: (v: View) => void; onSearch: () => void; onSettings: () => void }) {
  const btn = (on: boolean, icon: IconName, label: string, run: () => void, badge = 0) => (
    <button type="button" className={`rb ${on ? 'on' : ''}`} aria-label={badge ? `${label}, ${badge} overdue` : label} title={label} aria-pressed={on} onClick={run}>
      <Icon name={icon} />
      {badge > 0 && <span className="badge">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );
  return (
    <nav className="rail" aria-label="Main">
      <div className="logo" aria-hidden="true">
        <Icon name="workflow" />
      </div>
      {VIEWS.map(([v, icon, label]) => btn(view === v, icon, label, () => onView(v), v === 'home' ? overdue : 0))}
      {btn(false, 'search', 'Search (Ctrl+K)', onSearch)}
      <div className="spacer" />
      {btn(false, 'settings', 'Settings', onSettings)}
    </nav>
  );
}
