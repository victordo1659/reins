import { useEffect, useState } from 'react';
import { post } from './api.js';

/** Sent on `window` when a login was saved or a row says one is needed: the app reads /api/state again, so the status bar and the pickers follow. */
export const LOGIN_EVENT = 'reins-login';

const path = (id: string) => `/api/mods/${encodeURIComponent(id)}/login`;
/** `caught`: the browser comes back to Reins by itself after the login, so there is nothing to paste. */
export const startLogin = (id: string, send: typeof post = post): Promise<{ url: string; caught?: boolean }> => send<{ url: string; caught?: boolean }>(path(id), {});
/** The words of a login the server caught; undefined while it waits. */
export const checkLogin = (id: string, send: typeof post = post): Promise<string | undefined> => send<{ message?: string }>(path(id), { check: true }).then((r) => r.message);
/** The pasted text often ends in a newline; the server splits `code#state`. */
export const finishLogin = (id: string, code: string, send: typeof post = post): Promise<string> => send<{ message: string }>(path(id), { code: code.trim() }).then((r) => r.message);
/** A failed turn that says the user has to log in again. */
export const isLoginRow = (row: { type: string; data?: unknown }): boolean => row.type === 'turn_failed' && typeof (row.data as { login?: unknown } | undefined)?.login === 'string';

const CHECK_MS = 1500;

export function LoginView({ url, caught, code, msg, onStart, onCode, onFinish }: { url: string | undefined; caught?: boolean; code: string; msg: string; onStart(): void; onCode(v: string): void; onFinish(): void }) {
  return (
    <span className="login">
      {url === undefined ? <button onClick={onStart}>Log in</button> : (
        <>
          <a href={url} target="_blank" rel="noreferrer">Open the login page</a>
          {caught && <span>Reins goes on by itself when you have logged in.</span>}
          <input aria-label="Login code" placeholder={caught ? 'Only if that page does not load: paste its address here.' : 'Paste the code the page shows. If the page does not load, paste the address from the address bar.'} value={code} onChange={(e) => onCode(e.target.value)} />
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
  const [open, setOpen] = useState<{ url: string; caught?: boolean }>();
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const run = (what: () => Promise<void>) => what().catch((e) => setMsg((e as Error).message));
  const done = (words: string) => {
    setMsg(words);
    setOpen(undefined); setCode('');
    window.dispatchEvent(new Event(LOGIN_EVENT));
    onDone?.();
  };
  useEffect(() => {
    if (!open?.caught) return;
    let off = false;
    const t = setInterval(() => void checkLogin(id).then((m) => { if (m && !off) { off = true; done(m); } }).catch(() => undefined), CHECK_MS);
    return () => { off = true; clearInterval(t); };
  }, [open, id]);
  return (
    <LoginView url={open?.url} caught={open?.caught} code={code} msg={msg}
      onStart={() => void run(async () => { setMsg(''); setOpen(await startLogin(id)); setCode(''); })}
      onCode={setCode}
      onFinish={() => void run(async () => done(await finishLogin(id, code)))} />
  );
}
