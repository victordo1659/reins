import { HEAD, REIN } from './Horse.js';
import { Icon, type IconName } from './icons.js';
import type { Theme } from './theme.js';

export type Side = 'sessions' | 'playbooks' | 'agents' | 'memory' | 'schedule';

const VIEWS: Array<{ side: Side; label: string; icon: IconName }> = [
  { side: 'sessions', label: 'Chats', icon: 'chat' },
  { side: 'playbooks', label: 'Playbooks', icon: 'book' },
  { side: 'agents', label: 'Agents', icon: 'agents' },
  { side: 'memory', label: 'Memory', icon: 'mem' },
  { side: 'schedule', label: 'Schedule', icon: 'clock' },
];

/** The activity bar: the views at the top, the theme and Settings at the bottom. `side` is undefined while Settings is showing. */
export function Activity({ side, settings, theme, needs, onSide, onSettings, onMarketplace, onTheme }: {
  side: Side | undefined; settings: boolean; needs: boolean; theme: Theme; onSide: (s: Side) => void; onSettings: () => void; onMarketplace: () => void; onTheme: () => void;
}) {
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
      <button className="ibtn" aria-label="Settings" title="Settings" aria-pressed={settings} onClick={onSettings}><Icon name="gear" /><span className="ilabel">Settings</span></button>
    </nav>
  );
}
