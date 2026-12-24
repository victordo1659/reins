import { useState } from 'react';
import { post } from './api.js';

/** Sent on `window` when a login was saved or a row says one is needed: the app reads /api/state again, so the status bar and the pickers follow. */
export const LOGIN_EVENT = 'reins-login';

const path = (id: string) => `/api/mods/${encodeURIComponent(id)}/login`;
export const startLogin = (id: string, send: typeof post = post): Promise<string> => send<{ url: string }>(path(id), {}).then((r) => r.url);
/** The pasted text often ends in a newline; the server splits `code#state`. */
export const finishLogin = (id: string, code: string, send: typeof post = post): Promise<string> => send<{ message: string }>(path(id), { code: code.trim() }).then((r) => r.message);
/** A failed turn that says the user has to log in again. */
export const isLoginRow = (row: { type: string; data?: unknown }): boolean => row.type === 'turn_failed' && typeof (row.data as { login?: unknown } | undefined)?.login === 'string';

export function LoginView({ url, code, msg, onStart, onCode, onFinish }: { url: string | undefined; code: string; msg: string; onStart(): void; onCode(v: string): void; onFinish(): void }) {
  return (
    <span className="login">
      {url === undefined ? <button onClick={onStart}>Log in</button> : (
        <>
          <a href={url} target="_blank" rel="noreferrer">Open the login page</a>
          <input aria-label="Login code" placeholder="Paste the code the page shows. If the page does not load, paste the address from the address bar." value={code} onChange={(e) => onCode(e.target.value)} />
          <button disabled={!code.trim()} onClick={onFinish}>Finish login</button>
          {/* it did not work: mend the code, or start again (a login that took too long says to) */}
          {msg && <button onClick={onStart}>Log in</button>}
        </>
      )}
      {msg && <span role="status">{msg}</span>}
    </span>
  );
}

/** Log in to the provider `id`: the button, then the link and the box for the pasted code. `onDone` runs after the server saved the login. */
export function LogIn({ id, onDone }: { id: string; onDone?: () => void }) {
  const [url, setUrl] = useState<string>();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const run = (what: () => Promise<void>) => what().catch((e) => setMsg((e as Error).message));
  return (
    <LoginView url={url} code={code} msg={msg}
      onStart={() => void run(async () => { setMsg(''); setUrl(await startLogin(id)); setCode(''); })}
      onCode={setCode}
      onFinish={() => void run(async () => {
        setMsg(await finishLogin(id, code));
        setUrl(undefined); setCode('');
        window.dispatchEvent(new Event(LOGIN_EVENT));
        onDone?.();
      })} />
  );
}