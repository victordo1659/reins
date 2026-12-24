import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HEAD, REIN } from './Horse.js';
import { LogIn } from './LogIn.js';
import { Card, ListRow, Page, PageHeader, PageSection } from './parts.js';
import { Mark } from './toolLook.js';
import { folderName } from './state.js';
import './front-door.css';

export interface Recent { cwd: string; name: string; chats: number; words: string }
export interface ProviderLabel { id: string; label: string; ready?: boolean; words?: string; login?: boolean }
/** login: the id of the default, when its words are a missing login and it can be logged in to. */
export interface AiLine { words: string; use?: ProviderLabel; login?: string }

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

/** The chat to select for a folder: its newest chat that is not archived, else the newest archived one. `liveOnly`: only chats that are not archived or closed. */
export function newestChatIn<T extends { id: string; cwd: string; lastTs: number; archived?: boolean; status?: string }>(sessions: T[], cwd: string, liveOnly = false): T | undefined {
  const mine = sessions.filter((s) => s.cwd === cwd).sort((a, b) => b.lastTs - a.lastTs);
  return liveOnly ? mine.find((s) => !s.archived && s.status !== 'closed') : mine.find((s) => !s.archived) ?? mine[0];
}

/** The side with no chat open (Playbooks, Memory): the recent folders to pick from, or a way to open one. */
export function PickFolder({ recent, lead, onPick, onOpen }: { recent: Recent[]; lead: string; onPick(cwd: string): void; onOpen(): void }) {
  return recent.length === 0 ? (
    <><p className="hint">No folders yet.</p><button className="primary" onClick={onOpen}>Open a project folder</button></>
  ) : (
    <><p className="hint">{lead}</p><Card list>{recent.map((r) => <ListRow key={r.cwd} label={r.name} line={r.words} lead={<Mark name="folder" tone="edit" />} onOpen={() => onPick(r.cwd)} />)}</Card></>
  );
}

/** "No AI ready": the default is the one the server names, and it is ready or not as the server says; its words, and another provider the server calls ready. */
export function aiLine(defaultProvider: string, providers: ProviderLabel[]): AiLine | undefined {
  const def = providers.find((p) => p.id === defaultProvider);
  if (!def || def.ready !== false) return undefined;
  const use = providers.find((p) => p.id !== def.id && p.ready === true);
  return { words: def.words ?? '', ...(use ? { use: { id: use.id, label: use.label } } : {}), ...(def.login ? { login: def.id } : {}) };
}

/** The first screen (spec 6.1). `onStart` answers the server's words when a folder is refused. */
export function FrontDoor({ recent, defaultProvider, providers, line, focusBox, suggest, onOpen, onPlain, onStart, onSettings, onUse }: {
  /** A chat that needs no project folder. */
  onPlain?(): void;
  recent: Recent[]; defaultProvider: string; providers: ProviderLabel[]; line?: ReactNode;
  /** The folders that start with the typed path (the server lists them); none = no suggestions. */
  suggest?: (typed: string) => Promise<string[]>;
  /** The keyboard goes to the path box while this is true. */
  focusBox?: boolean;
  onOpen(): void; onStart(cwd: string): Promise<string | undefined>; onSettings(): void; onUse(id: string): Promise<void>;
}) {
  const [path, setPath] = useState('');
  const [problem, setProblem] = useState('');
  const [chose, setChose] = useState('');
  const [seen, setSeen] = useState<string[]>([]);
  const boxRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focusBox) boxRef.current?.focus(); }, [focusBox]);
  // The newest answer wins: a slow one for an older text is dropped. A refusal (not a folder yet) just shows nothing.
  useEffect(() => {
    let live = true;
    if (!suggest || !path.trim() || typedPathRefusal(path)) { setSeen([]); return; }   // a share is never asked about
    suggest(path).then((r) => { if (live) setSeen(r); }, () => { if (live) setSeen([]); });
    return () => { live = false; };
  }, [path]);
  const ai = aiLine(defaultProvider, providers);
  const open = async (cwd: string) => {
    const refused = typedPathRefusal(cwd);
    setProblem(refused ?? '');
    if (!refused) setProblem((await onStart(cwd)) ?? '');
  };
  const use = async (p: ProviderLabel) => {
    try { await onUse(p.id); setChose(`New chats use ${p.label}.`); } catch (e) { setProblem((e as Error).message); }
  };
  return (
    <Page label="Front door">
      <div className="fdoor">
        <svg className="logo" viewBox="0 0 1024 1024" aria-hidden="true">
          <path className="head" fillRule="evenodd" d={HEAD} />
          <path className="rein" fillRule="evenodd" d={REIN} />
        </svg>
        <PageHeader title="Let the AI code without fear" actions={<>{onPlain && <button onClick={onPlain}>Chat without a project</button>}<button className="primary fd-open" onClick={onOpen}>Open a project folder</button></>} />
        <ul className="fd-proofs">
          <li>Before each job, Reins saves your project folder. Put it back with one click, even after commands.</li>
          <li>You see the cost as it goes. Give a run a dollar limit and it pauses when the limit is reached.</li>
          <li>It asks you before it runs a command.</li>
        </ul>
        {(ai || chose) && (
          <p className="fd-ai" role="status">
            {chose || ai?.words}
            {!chose && ai?.login && <LogIn id={ai.login} />}
            {!chose && <button onClick={onSettings}>Open Settings</button>}
            {!chose && ai?.use && <button onClick={() => void use(ai.use!)}>Use {ai.use.label} for new chats</button>}
          </p>
        )}
        {line}
        <form className="fd-path" onSubmit={(e) => { e.preventDefault(); void open(path.trim()); }}>
          <label>or type a path <input ref={boxRef} aria-label="Folder path" value={path} onChange={(e) => setPath(e.target.value)} placeholder="D:\work\shop" /></label>
          <button type="submit" disabled={!path.trim()}>Open</button>
        </form>
        {seen.length > 0 && <ul className="fd-suggest" aria-label="Folder suggestions">{seen.map((f) => <li key={f}><button type="button" onClick={() => { setPath(f + (f.includes('\\') ? '\\' : '/')); boxRef.current?.focus(); }}>{f}</button></li>)}</ul>}
        {problem && <p className="fd-bad" role="alert">{problem}</p>}
        {recent.length > 0 && (
          <PageSection title="Recent folders">
            <Card list>
              {recent.map((r) => <ListRow key={r.cwd} label={r.name} line={r.cwd} end={r.words} onOpen={() => void open(r.cwd)} />)}
            </Card>
          </PageSection>
        )}
      </div>
    </Page>
  );
}
