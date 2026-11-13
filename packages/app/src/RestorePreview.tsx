import { useEffect, useState, type ReactNode } from 'react';
import type { PointFile, RestorePreview as Preview } from '@reins/server/safety-types.js';
import { showText } from '../../core/src/display.js';
import { applyRestore, previewRestore, restorePatch } from './api.js';
import { diffLines } from './changes.js';
import { clock } from './rows/point.js';
import './restore.css';

const IGNORED = 'Files git ignores (like node_modules) are not in restore points and are left as they are.';

/** What Restore does to one file. The list runs from the target to now, so `added` is a file the job made. */
export function fileWords(f: PointFile, p: Pick<Preview, 'at' | 'kept'>): string {
  const t = clock(p.at);
  if (p.kept.includes(f.path)) return `stays (it was there before ${t}; git ignored it then)`;
  if (f.was === 'added') return `is removed (made after ${t})`;
  if (f.was === 'removed') return 'comes back (deleted since then)';
  return f.add === null ? 'goes back' : `goes back (+${f.add} -${f.del})`;
}

/** The preview as the person reads it. `patches` holds the lines already fetched per path; `words` is what apply answered when it left some paths. */
export function RestoreView({ p, onApply, onCancel, patches = {}, onShow, words, error, applying }: {
  p: Preview; onApply(): void; onCancel(): void; patches?: Record<string, string>; onShow?(path: string): void; words?: string; error?: string; applying?: boolean;
}): ReactNode {
  const t = clock(p.at);
  const later = p.later > 0 ? `This also undoes ${p.later} later job${p.later === 1 ? '' : 's'} of this chat.` : undefined;
  const finished = words !== undefined;
  return (
    <section className="rp" aria-label="Restore preview">
      <p>Put files back to how they were at {t}, {p.to === 'undo' ? 'before the restore' : 'before this job'}.</p>
      {later && <p>{later}</p>}
      {p.files.length === 0 && <p>Nothing to put back: the files are already as they were then.</p>}
      <ul className="rp-files">
        {p.files.map((f) => (
          <li key={f.path}>
            <span className="mono">{showText(f.path)}</span> <span>{fileWords(f, p)}</span>
            {onShow && f.add !== null && !p.kept.includes(f.path) && patches[f.path] === undefined && <button type="button" onClick={() => onShow(f.path)}>show</button>}
            {patches[f.path] !== undefined && (
              <>
                <div className="hint">Shown as it changed since {t}. Restore reverses this.</div>
                <pre className="diff rp-patch">{diffLines(patches[f.path]!).map((l, i) => <div key={i} className={`dl ${l.cls}`}>{l.text || ' '}</div>)}</pre>
              </>
            )}
          </li>
        ))}
      </ul>
      {p.truncated && <p className="hint">Only the first files are listed.</p>}
      <p className="hint">{IGNORED}</p>
      {p.busy && <p role="alert">{p.busy}</p>}
      {error && <p role="alert">{error}</p>}
      {words && <p>{words}</p>}
      {applying === true && <p role="status">Putting files back...</p>}
      <div className="rp-buttons">
        {!finished && <button type="button" disabled={!!p.busy || p.files.length === 0 || applying === true} onClick={onApply}>Put files back</button>}
        <button type="button" onClick={onCancel}>{finished ? 'Close' : 'Cancel'}</button>
      </div>
    </section>
  );
}

/** Fetches the preview of Restore for a point, shows it, and applies it. `onClose` leaves it; the choice row comes back over the stream and folds the card. */
export function RestorePreview({ sessionId, point, to, onClose }: { sessionId: string; point: string; to: 'before' | 'undo'; onClose(): void }) {
  const [p, setP] = useState<Preview>();
  const [error, setError] = useState<string>();
  const [words, setWords] = useState<string>();
  const [patches, setPatches] = useState<Record<string, string>>({});
  const [applying, setApplying] = useState(false);
  const look = () => previewRestore(sessionId, point, to).then((r) => { setP(r); setPatches({}); }, (e: Error) => { setP(undefined); setError(e.message); });
  useEffect(() => { void look(); }, [sessionId, point, to]);
  if (!p) return <section className="rp" aria-label="Restore preview"><p>{error ?? 'Looking at the files...'}</p>{error && <button type="button" onClick={onClose}>Close</button>}</section>;
  const apply = () => {
    setApplying(true);
    setError(undefined);
    applyRestore(sessionId, { point, to, current: p.current }).then(
      (r) => { setApplying(false); if (r.words) setWords(r.words); else onClose(); },
      (e: Error) => { setApplying(false); void look().then(() => setError(e.message)); },
    );
  };
  return (
    <RestoreView p={p} patches={patches} onApply={apply} onCancel={onClose} applying={applying} {...(error ? { error } : {})} {...(words !== undefined ? { words } : {})}
      onShow={(path) => { restorePatch(sessionId, point, to, path).then((r) => setPatches((o) => ({ ...o, [path]: r.patch })), () => setPatches((o) => ({ ...o, [path]: '' }))); }} />
  );
}
