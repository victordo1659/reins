import { Icon } from '../icons.js';
import { useModsData } from '../ModStore.js';
import { SECTIONS } from './index.js';
import './settings.css';

/** The open section: `open` is the id from the address, and an unknown one is the first. */
const current = (open: string | null) => SECTIONS.find((s) => s.id === open) ?? SECTIONS[0]!;

/** The side panel while Settings is open: Close, then the list of sections. */
export function SettingsSide({ open, onOpen, onClose }: { open: string | null; onOpen: (id: string) => void; onClose: () => void }) {
  const cur = current(open);
  return (
    <aside className="rail" aria-label="Settings">
      <div className="sidehead">
        <h2>Settings</h2>
        <button type="button" className="ibtn" aria-label="Close settings" title="Close settings" onClick={onClose}><Icon name="x" /></button>
      </div>
      <nav className="snav" aria-label="Settings sections">
        {SECTIONS.map((s) => <button key={s.id} type="button" className="item" aria-current={s.id === cur.id ? 'page' : undefined} onClick={() => onOpen(s.id)}>{s.label}</button>)}
      </nav>
    </aside>
  );
}

/** The Settings page: the open section. */
export function Settings({ open, folders }: { open: string | null; folders: string[] }) {
  const { problem, ...mods } = useModsData();
  const cur = current(open);
  return (
    <main className="providers" aria-label="Settings">
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <cur.Body mods={mods} folders={folders} />
    </main>
  );
}
