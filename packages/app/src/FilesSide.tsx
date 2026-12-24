import { useCallback, useEffect, useRef, useState } from 'react';
import { showText } from '../../core/src/display.js';
import { say } from './appEvents.js';
import { listFiles, type Listing } from './find.js';
import { Icon } from './icons.js';
import { folderName, type Sess } from './state.js';
import './files.css';

const KEY_TIP = 'Reins does not open files that may hold keys.';
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The Files side: the chat's folder as a tree. A folder lists the first time it opens (500 at most). Opening a file is the app's job (`onOpen`). */
export function FilesSide({ sess, onOpen }: { sess: Sess | undefined; onOpen: (path: string) => void }) {
  const [lists, setLists] = useState<Record<string, Listing>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const asked = useRef(new Set<string>());
  const id = sess?.id;
  const load = useCallback((dir: string) => {
    const mine = asked.current; // another chat, or Refresh, starts a new set: an answer to an older one is dropped
    if (!id || mine.has(dir)) return;
    mine.add(dir);
    listFiles(id, dir).then((l) => { if (asked.current === mine) setLists((p) => ({ ...p, [dir]: l })); }, (e) => {
      if (asked.current !== mine) return;
      mine.delete(dir);
      setOpen((p) => { const n = new Set(p); n.delete(dir); return n; });
      say(`Could not list ${dir || 'the folder'}: ${words(e)}`);
    });
  }, [id]);
  const reset = () => { asked.current = new Set(); setLists({}); setOpen(new Set()); load(''); };
  useEffect(() => { asked.current = new Set(); setLists({}); setOpen(new Set()); load(''); }, [id, load]);
  const toggle = (dir: string) => {
    setOpen((p) => { const n = new Set(p); if (n.has(dir)) n.delete(dir); else { n.add(dir); load(dir); } return n; });
  };
  const branch = (dir: string) => {
    const l = lists[dir];
    if (!l) return <p className="hint fmore">Loading…</p>;
    return (
      <ul role="group" className="ftree">
        {l.entries.map((e) => {
          const path = dir ? `${dir}/${e.name}` : e.name;
          const folder = e.type === 'dir';
          return (
            <li key={e.name}>
              <button type="button" className={e.secret ? 'fent secret' : 'fent'} {...(folder ? { 'aria-expanded': open.has(path) } : {})} title={e.secret ? KEY_TIP : showText(e.name)}
                onClick={() => (folder ? toggle(path) : onOpen(path))}>
                <Icon name={folder ? 'folder' : 'mem'} />
                <span className="fname">{showText(e.name)}</span>
                {e.type === 'link' && <span className="fmark" title="A link">link</span>}
              </button>
              {folder && open.has(path) && branch(path)}
            </li>
          );
        })}
        {l.more ? <li className="hint fmore">{l.more} more not shown.</li> : null}
        {l.entries.length === 0 && !l.more && <li className="hint fmore">Empty.</li>}
      </ul>
    );
  };
  return (
    <aside className="inlist" aria-label="Files">
      <div className="sidehead"><b>{sess ? folderName(sess.cwd) : 'Files'}</b>{sess && <button type="button" onClick={reset}>Refresh</button>}</div>
      {sess ? <div className="ftop">{branch('')}</div> : <p className="hint">Open a chat to see its files.</p>}
    </aside>
  );
}
