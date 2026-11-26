import { useModsData } from '../ModStore.js';
import { SECTIONS } from './index.js';
import './settings.css';

/** The Settings page: a list of sections on the left, the open one on the right. `open` is the id from the address. */
export function Settings({ open, onOpen, onClose, folders }: { open: string | null; onOpen: (id: string) => void; onClose: () => void; folders: string[] }) {
  const { problem, ...mods } = useModsData();
  const cur = SECTIONS.find((s) => s.id === open) ?? SECTIONS[0]!;
  return (
    <main className="providers" aria-label="Settings">
      <header className="phead2"><h2>Settings</h2><button onClick={onClose}>Close</button></header>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <div className="sbody">
        <nav className="snav" aria-label="Settings sections">
          {SECTIONS.map((s) => <button key={s.id} type="button" aria-current={s.id === cur.id ? 'page' : undefined} onClick={() => onOpen(s.id)}>{s.label}</button>)}
        </nav>
        <div className="spane">
          <cur.Body mods={mods} folders={folders} />
        </div>
      </div>
    </main>
  );
}
