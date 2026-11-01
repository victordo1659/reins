import { Icon, type IconName } from './icons.js';
import type { Theme } from './theme.js';

export type Side = 'sessions' | 'playbooks';

const VIEWS: Array<{ side: Side; label: string; icon: IconName }> = [
  { side: 'sessions', label: 'Sessions', icon: 'chat' },
  { side: 'playbooks', label: 'Playbooks', icon: 'book' },
];

/** The activity bar: the views at the top, the theme and Settings at the bottom. `side` is undefined while Settings is showing. */
export function Activity({ side, settings, theme, onSide, onSettings, onTheme }: {
  side: Side | undefined; settings: boolean; theme: Theme; onSide: (s: Side) => void; onSettings: () => void; onTheme: () => void;
}) {
  return (
    <nav className="activity" aria-label="Views">
      <div className="logo" title="Reins" aria-hidden="true">R</div>
      {VIEWS.map((v) => (
        <button key={v.side} className="ibtn" aria-label={v.label} title={v.label} aria-pressed={side === v.side} onClick={() => onSide(v.side)}><Icon name={v.icon} /></button>
      ))}
      <div className="sp" />
      <button className="ibtn" aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'} onClick={onTheme}><Icon name={theme === 'dark' ? 'moon' : 'sun'} /></button>
      <button className="ibtn" aria-label="Settings: Providers" title="Providers and settings" aria-pressed={settings} onClick={onSettings}><Icon name="gear" /></button>
    </nav>
  );
}
