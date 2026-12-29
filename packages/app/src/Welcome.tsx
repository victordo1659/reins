import { useEffect, useRef, type ReactNode } from 'react';
import { ModStore, useModsData } from './ModStore.js';
import './welcome.css';

/**
 * The welcome: the Marketplace in a native dialog with a welcome header, providers only (the installed ones first, marked Added) and one line of help.
 * A click on a row opens its detail, where Log in and Set key are. `onDone` runs on Start, on Not now and on Esc. It names no provider: the cards come from the server.
 */
export function Welcome({ onDone, onChanged }: { onDone: () => void; onChanged?: () => void }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const { problem, ...mods } = useModsData();
  useEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} className="marketplace" aria-label="Welcome to Reins" onClose={onDone}>
      <header className="mwelcome"><h2>Welcome to Reins</h2></header>
      <p className="mhelp">Pick the AI you want to use. The ones marked Added come with Reins. You can add or remove mods any time from the Mods button.</p>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      <ModStore mods={mods} welcome {...(onChanged ? { onChanged } : {})} />
      <p className="mfoot">
        <button className="primary" onClick={onDone}>Start</button>
        <button onClick={onDone}>Not now</button>
      </p>
    </dialog>
  );
}
