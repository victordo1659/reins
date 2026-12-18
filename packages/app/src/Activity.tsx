import { HEAD, REIN } from './Horse.js';
import { Icon, type IconName } from './icons.js';
import type { Theme } from './theme.js';
import { usePanel } from './panels.js';
import { useShortcut } from './shortcuts.js';

export type Side = 'sessions' | 'playbooks' | 'agents' | 'memory' | 'schedule';

const VIEWS: Array<{ side: Side; label: string; icon: IconName }> = [
  { side: 'sessions', label: 'Chats', icon: 'chat' },
  { side: 'playbooks', label: 'Playbooks', icon: 'book' },
  { side: 'agents', label: 'Agents', icon: 'agents' },
  { side: 'memory', label: 'Memory', icon: 'mem' },
  { side: 'schedule', label: 'Schedule', icon: 'clock' },
];

/** The one button that hides the Playbook's inspector. It sits beside the panel, not in it, so it stays when the panel is hidden. */
export function InspectorToggle() {
  const [open, toggle] = usePanel('inspector');
  return (
    <button className="ibtn ptoggle" aria-label={open ? 'Hide inspector' : 'Show inspector'} aria-expanded={open} title={open ? 'Hide inspector' : 'Show inspector'} onClick={toggle}>
      <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M14.5 5v14" /></svg>
    </button>
  );
}

/** The activity bar: the views at the top, the theme and Settings at the bottom. `side` is undefined while Settings is showing. */
export function Activity({ side, settings, theme, needs, onSide, onSettings, onMarketplace, onTheme }: {
  side: Side | undefined; settings: boolean; needs: boolean; theme: Theme; onSide: (s: Side) => void; onSettings: () => void; onMarketplace: () => void; onTheme: () => void;
}) {
  const [open, toggle] = usePanel('side');
  useShortcut('side', toggle);
  return (
    <nav className="activity" aria-label="Views">
      <div className="logo" title="Reins"><svg viewBox="0 0 1024 1024" aria-hidden="true"><path className="head" fillRule="evenodd" d={HEAD} /><path className="rein" fillRule="evenodd" d={REIN} /></svg></div>
      {VIEWS.map((v) => {
        const words = v.side === 'agents' && needs ? 'Agents, needs you' : v.label;   // the dot is for the eye; the label says it too
        return <button key={v.side} className="ibtn" aria-label={words} title={words} aria-pressed={side === v.side} onClick={() => onSide(v.side)}><Icon name={v.icon} /><span className="ilabel">{v.label}</span>{v.side === 'agents' && needs && <span className="n" aria-hidden="true" />}</button>;
      })}
      <div className="sp" />
      <button className="ibtn short" aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'} onClick={onTheme}><Icon name={theme === 'dark' ? 'moon' : 'sun'} /></button>
      <button className="ibtn" aria-label="Marketplace" title="Marketplace: add and remove mods" onClick={onMarketplace}><Icon name="store" /><span className="ilabel">Mods</span></button>
      <button className="ibtn short" aria-label={open ? 'Hide side panel' : 'Show side panel'} aria-expanded={open} title={open ? 'Hide side panel (Chats, the playbook list, Settings sections). Ctrl+B' : 'Show side panel. Ctrl+B'} onClick={toggle}>
        <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M9.5 5v14" /></svg>
      </button>
      <button className="ibtn" aria-label="Settings"title="Settings" aria-pressed={settings} onClick={onSettings}><Icon name="gear" /><span className="ilabel">Settings</span></button>
    </nav>
  );
}
