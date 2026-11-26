import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ModStore, useModsData } from './ModStore.js';

/**
 * The welcome: a native dialog over the Marketplace list. Step 1 is the providers (the whole list one click away), step 2 the installed
 * providers' own rows (Log in, Set key). `onDone` runs on Start, on Not now and on Esc. It names no provider: the cards come from the server.
 */
export function Welcome({ onDone, onChanged }: { onDone: () => void; onChanged?: () => void }): ReactNode {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<1 | 2>(1);
  const [all, setAll] = useState(false);
  const { problem, ...mods } = useModsData();
  useEffect(() => { if (ref.current && !ref.current.open) ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} className="marketplace" aria-label="Welcome to Reins" onClose={onDone}>
      <header className="phead2"><h2>Welcome to Reins</h2></header>
      <p className="hint">Pick the AI you want to use. You can add or remove mods any time in Settings &gt; Mods.</p>
      {problem && <p className="ferr" role="alert">{problem}</p>}
      {step === 1 && !all && <p><button onClick={() => setAll(true)}>Show all mods</button></p>}
      {/* the filter starts on providers; `key` makes "Show all mods" start a new list with no filter */}
      <ModStore key={`${step}${all}`} mods={mods} kind={step === 1 && !all ? 'provider' : ''} installedProviders={step === 2} {...(onChanged ? { onChanged } : {})} />
      <p className="pactions">
        {step === 1 ? <button className="primary" onClick={() => setStep(2)}>Next</button> : <button className="primary" onClick={onDone}>Start</button>}
        <button onClick={onDone}>Not now</button>
      </p>
    </dialog>
  );
}
