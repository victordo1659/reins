import { Icon, type IconName } from './icons.js';
import type { Theme } from './theme.js';

export type Side = 'sessions' | 'playbooks' | 'agents' | 'memory' | 'schedule';

const VIEWS: Array<{ side: Side; label: string; icon: IconName }> = [
  { side: 'sessions', label: 'Chats', icon: 'chat' },
  { side: 'playbooks', label: 'Playbooks', icon: 'book' },
  { side: 'agents', label: 'Agents', icon: 'agents' },
  { side: 'memory', label: 'Memory', icon: 'mem' },
  { side: 'schedule', label: 'Schedule', icon: 'cycle' },   // icons.tsx is not this task's file: the repeat arrow stands in for a clock
];

// ponytail: layout only, inline, because app.css is nobody's file this wave; move both into app.css when it is open.
const LABEL = { fontSize: 10, lineHeight: 1.1 } as const;
const WIDE = { width: 'auto', height: 'auto', minWidth: 34, padding: '4px 2px', gap: 2 } as const;

/** The activity bar: the views at the top, the theme and Settings at the bottom. `side` is undefined while Settings is showing. */
export function Activity({ side, settings, theme, needs, onSide, onSettings, onMarketplace, onTheme }: {
  side: Side | undefined; settings: boolean; needs: boolean; theme: Theme; onSide: (s: Side) => void; onSettings: () => void; onMarketplace: () => void; onTheme: () => void;
}) {
  return (
    <nav className="activity" aria-label="Views">
      <div className="logo" title="Reins" aria-hidden="true">R</div>
      {VIEWS.map((v) => {
        const words = v.side === 'agents' && needs ? 'Agents, needs you' : v.label;   // the dot is for the eye; the label says it too
        return <button key={v.side} className="ibtn" style={WIDE} aria-label={words} title={words} aria-pressed={side === v.side} onClick={() => onSide(v.side)}><Icon name={v.icon} /><span className="ilabel" style={LABEL}>{v.label}</span>{v.side === 'agents' && needs && <span className="n" aria-hidden="true" />}</button>;
      })}
      <div className="sp" />
      <button className="ibtn" aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'} onClick={onTheme}><Icon name={theme === 'dark' ? 'moon' : 'sun'} /></button>
      <button className="ibtn" style={WIDE} aria-label="Marketplace" title="Marketplace: add and remove mods" onClick={onMarketplace}><Icon name="store" /><span className="ilabel" style={LABEL}>Mods</span></button>
      <button className="ibtn" style={WIDE} aria-label="Settings" title="Settings" aria-pressed={settings} onClick={onSettings}><Icon name="gear" /><span className="ilabel" style={LABEL}>Settings</span></button>
    </nav>
  );
}
