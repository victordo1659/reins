import { useState, type ReactNode } from 'react';
import { problemOf } from './shell.js';
import { folderName } from './state.js';
import type { Engines } from './ProviderBanner.js';
import './front-door.css';

export interface Recent { cwd: string; name: string; chats: number; words: string }
export interface ProviderLabel { id: string; label: string }
export interface AiLine { words: string; use?: ProviderLabel }

export const NETWORK_WORDS = 'Reins does not open network folders typed here. Use Open a project folder.';
/** The same pattern as the server's `isNetworkForm`: asking the server would `statSync` a share, which can hang. */
export const typedPathRefusal = (path: string): string | undefined => (/^[\\/]{2}/.test(path) ? NETWORK_WORDS : undefined);

const DAY = 86_400_000;
const midnight = (t: number) => new Date(new Date(t).setHours(0, 0, 0, 0)).getTime();
const ageWords = (t: number, at: number): string => {
  const days = Math.max(0, Math.round((midnight(at) - midnight(t)) / DAY));
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

/** Distinct folders of the known chats, newest first, at most 5, with the count and the age in words. `at` is the time now. */
export function recentFolders(sessions: Array<{ cwd: string; lastTs: number }>, at: number): Recent[] {
  const by = new Map<string, { chats: number; last: number }>();
  for (const s of sessions) {
    const k = by.get(s.cwd);
    by.set(s.cwd, { chats: (k?.chats ?? 0) + 1, last: Math.max(k?.last ?? 0, s.lastTs) });
  }
  return [...by].sort((a, b) => b[1].last - a[1].last).slice(0, 5).map(([cwd, v]) => ({ cwd, name: folderName(cwd), chats: v.chats, words: `${v.chats} chat${v.chats === 1 ? '' : 's'} . ${ageWords(v.last, at)}` }));
}

/** "No AI ready": the first provider is the one new chats use here (the app is not told the setting); its probe words, and another provider whose probe is well. */
export function aiLine(engines: Engines, providers: ProviderLabel[]): AiLine | undefined {
  const first = providers[0];
  const words = first && problemOf(engines, first.id);
  if (!first || words === undefined) return undefined;
  const use = providers.slice(1).find((p) => problemOf(engines, p.id) === undefined && engines.some((e) => e.id === p.id));
  return { words, ...(use ? { use } : {}) };
}

/** The first screen (spec 6.1). `onStart` answers the server's words when a folder is refused. */
export function FrontDoor({ recent, engines, providers, line, onOpen, onStart, onSettings, onUse }: {
  recent: Recent[]; engines: Engines; providers: ProviderLabel[]; line?: ReactNode;
  onOpen(): void; onStart(cwd: string): Promise<string | undefined>; onSettings(): void; onUse(id: string): Promise<void>;
}) {
  const [path, setPath] = useState('');
  const [problem, setProblem] = useState('');
  const [chose, setChose] = useState('');
  const ai = aiLine(engines, providers);
  const open = async (cwd: string) => {
    const refused = typedPathRefusal(cwd);
    setProblem(refused ?? '');
    if (!refused) setProblem((await onStart(cwd)) ?? '');
  };
  const use = async (p: ProviderLabel) => {
    try { await onUse(p.id); setChose(`New chats use ${p.label}.`); } catch (e) { setProblem((e as Error).message); }
  };
  return (
    <main className="chat fdoor" aria-label="Front door">
      <p>Reins lets an AI work in a folder on your computer.</p>
      <p>You watch each step, see every change, and can put files back.</p>
      {ai && (
        <p className="fd-ai" role="status">
          {chose || ai.words}
          {!chose && <button onClick={onSettings}>Open Settings</button>}
          {!chose && ai.use && <button onClick={() => void use(ai.use!)}>Use {ai.use.label} for new chats</button>}
        </p>
      )}
      <button className="primary fd-open" onClick={onOpen}>Open a project folder</button>
      {line}
      <form className="fd-path" onSubmit={(e) => { e.preventDefault(); void open(path.trim()); }}>
        <label>or type a path <input aria-label="Folder path" value={path} onChange={(e) => setPath(e.target.value)} placeholder="D:\work\shop" /></label>
        <button type="submit" disabled={!path.trim()}>Open</button>
      </form>
      {problem && <p className="fd-bad" role="alert">{problem}</p>}
      {recent.length > 0 && (
        <section aria-label="Recent folders">
          <h2>Recent folders</h2>
          <ul>
            {recent.map((r) => (
              <li key={r.cwd}><button className="fd-recent" onClick={() => void open(r.cwd)}><b>{r.name}</b><span>{r.cwd}</span><span>{r.words}</span></button></li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
