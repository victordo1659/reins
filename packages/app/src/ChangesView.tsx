import { useEffect, useState, type KeyboardEvent } from 'react';
import { showText } from '../../core/src/display.js';
import { readChanges, readDiff } from './api.js';
import { diffLines, type Changes, type FileChange } from './changes.js';
import type { AgentRow } from './agents.js';
import type { Sess } from './state.js';
import { FileViewer } from './FileViewer.js';
import { JobChanges } from './JobChanges.js';
import type { PointFile } from '@reins/server/safety-types.js';

const plural = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/** The changed files of a session against its base, read on mount and again when the session's status changes. No polling. */
export function useChanges(id: string, status: string): Changes | undefined {
  const [c, set] = useState<Changes>();
  useEffect(() => {
    let on = true;
    readChanges(id).then((r) => on && set(r)).catch(() => on && set(undefined));
    return () => { on = false; };
  }, [id, status]);
  return c;
}

const Counts = ({ f }: { f: FileChange }) => f.untracked ? <span className="num t3">new</span> : f.add === null ? <span className="num t3">binary</span> : <><span className="add num">+{f.add}</span><span className="del num">−{f.del}</span></>;

/** `Changes · 3 files +42 −7`, for the head of a list. */
export function ChangesHead({ c }: { c: Changes }) {
  const add = c.files.reduce((n, f) => n + (f.add ?? 0), 0);
  const del = c.files.reduce((n, f) => n + (f.del ?? 0), 0);
  return <>Changes · {plural(c.files.length)} {add > 0 && <span className="add">+{add}</span>} {del > 0 && <span className="del">−{del}</span>}</>;
}

export function ChangeFiles({ c, current, onOpen }: { c: Changes; current?: string; onOpen: (path: string) => void }) {
  return (
    <div className="files">
      {c.files.map((f) => (
        <button key={f.path} className="file" aria-current={f.path === current ? 'true' : undefined} onClick={() => onOpen(f.path)}>
          <span className="mono" title={showText(f.path)}>{showText(f.path)}</span><span className="grow" /><Counts f={f} />
        </button>
      ))}
      {c.truncated && <p className="hint">List cut short.</p>}
    </div>
  );
}

/** The Changes view of one agent, in the main area: the file list and the diff of one file. Read only. Escape or Back returns. */
export function ChangesView({ row, sess, file, onBack, jobs, pick: job, onPick }: { row?: AgentRow; sess: Sess; file?: string; onBack: () => void;
  /** A chat's jobs: a Show picker, one entry per job and then the whole folder. `pick`: a job id or 'folder'. No `row`: the header names the chat. */
  jobs?: Array<{ id: string; label: string; files: PointFile[] }>; pick?: string; onPick?: (c: string) => void }) {
  const c = useChanges(sess.id, sess.status);
  const [pick, setPick] = useState(file);
  const [diff, setDiff] = useState<{ diff: string; truncated?: true }>();
  const cur = c?.files.find((f) => f.path === pick) ?? c?.files[0];
  const [live, setLive] = useState<string>();
  const text = cur && (cur.untracked || cur.add !== null); // a binary file has no lines; a new one reads as all added
  useEffect(() => {
    setDiff(undefined);
    if (!cur || !text) return;
    let on = true;
    readDiff(sess.id, cur.path).then((r) => on && setDiff(r)).catch(() => on && setDiff({ diff: '' }));
    return () => { on = false; };
  }, [sess.id, sess.status, cur?.path, text]);
  const picked = jobs?.find((j) => j.id === job);
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onBack(); };
  return (
    <main className="chat" aria-label="Changes" onKeyDown={key}>
      <header className="titlebar">
        <button onClick={onBack} autoFocus>Back</button>
        <div className="crumb"><h2 className="s">Changes</h2><span className="p">· {row ? row.name : (sess.explicitTitle ?? sess.firstMessage ?? 'This chat').slice(0, 60)}</span>{row?.branch &&<span className="p">· {row.branch}</span>}</div>
      </header>
      {jobs && (
        <label className="lab">Show{' '}
          <select aria-label="Show" value={job ?? 'folder'} onChange={(e) => onPick?.(e.target.value)}>
            {jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
            <option value="folder">Whole folder since the last commit</option>
          </select>
        </label>
      )}
      {picked && <JobChanges key={picked.id} sessionId={sess.id} point={picked.id} files={picked.files} />}
      {!picked && c && (
        <div className="chsplit">
          <nav className="chfiles" aria-label="Changed files">
            {c.files.length > 0 && <span className="lab"><ChangesHead c={c} /></span>}
            <ChangeFiles c={c} {...(cur ? { current: cur.path } : {})} onOpen={setPick} />
            {c.files.length === 0 && <p className="hint">No changes.</p>}
          </nav>
          {cur && (
            <section className="chdiff" aria-label={showText(cur.path)}>
              <div className="chpath mono">{showText(cur.path)}<span className="grow" /><Counts f={cur} /><button onClick={() => setLive(live === cur.path ? undefined : cur.path)} aria-pressed={live === cur.path}>Show with cursors</button></div>
              {live === cur.path && <FileViewer sess={sess} file={cur.path} />}
              {cur.add === null && !cur.untracked && <p className="hint">Binary file.</p>}
              {text && diff && (diff.diff ? (
                <pre className="diff">{diffLines(diff.diff).map((l, i) => <div key={i} className={`dl ${l.cls}`}>{l.text || ' '}</div>)}{diff.truncated && <div className="dl hunk">Diff cut short.</div>}</pre>
              ) : <p className="hint">No changes.</p>)}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
