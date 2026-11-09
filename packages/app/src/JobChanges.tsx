import { useEffect, useState, type ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { PointFile, PointRow } from '@reins/server/safety-types.js';
import { showText } from '../../core/src/display.js';
import { get } from './api.js';
import { diffLines } from './changes.js';

const plural = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const WAS: Record<PointFile['was'], string> = { changed: 'changed', added: 'new', removed: 'deleted' };
const two = (n: number) => String(n).padStart(2, '0');

/** One entry per point row of a chat that has files: "Job 14:01, 2 files". */
export const jobsOf = (rows: LogRow[]): Array<{ id: string; label: string; files: PointFile[] }> =>
  rows.flatMap((r) => {
    if (r.type !== 'point') return [];
    const p = r.data as PointRow;
    if (!p.files?.length) return [];
    const at = new Date(p.ended);
    return [{ id: p.id, label: `Job ${two(at.getHours())}:${two(at.getMinutes())}, ${plural(p.files.length)}`, files: p.files }];
  });

/** The Changes view a chat opens from the board: its latest job that changed files, else the whole folder. */
export const changesPick = (rows: LogRow[]): string => jobsOf(rows).at(-1)?.id ?? 'folder';

const Counts = ({ f }: { f: PointFile }) => f.add === null ? <span className="num t3">binary</span> : <><span className="add num">+{f.add}</span><span className="del num">-{f.del}</span></>;

/** The files one job changed and one file's patch (before to after of that job), read from the points route. Read only. */
export function JobChanges({ sessionId, point, files, file }: { sessionId: string; point: string; files: PointFile[]; file?: string }): ReactNode {
  const [pick, setPick] = useState(file);
  const cur = files.find((f) => f.path === pick) ?? files[0];
  const [patch, setPatch] = useState<{ patch: string; truncated?: true }>();
  const text = cur !== undefined && cur.add !== null; // a binary file has no lines
  useEffect(() => {
    setPatch(undefined);
    if (!cur || !text) return;
    let on = true;
    get<{ patch: string; truncated?: true }>(`/api/sessions/${sessionId}/points?point=${encodeURIComponent(point)}&file=${encodeURIComponent(cur.path)}`)
      .then((r) => on && setPatch(r)).catch(() => on && setPatch({ patch: '' }));
    return () => { on = false; };
  }, [sessionId, point, cur?.path, text]);
  return (
    <div className="chsplit">
      <nav className="chfiles" aria-label="Changed files">
        <div className="files">
          {files.map((f) => (
            <button key={f.path} className="file" aria-current={f.path === cur?.path ? 'true' : undefined} onClick={() => setPick(f.path)}>
              <span className="mono" title={showText(f.path)}>{showText(f.path)}</span><span className="grow" /><span className="num t3">{WAS[f.was]}</span><Counts f={f} />
            </button>
          ))}
        </div>
      </nav>
      {cur && (
        <section className="chdiff" aria-label={showText(cur.path)}>
          <div className="chpath mono">{showText(cur.path)}<span className="grow" /><Counts f={cur} /></div>
          {cur.add === null && <p className="hint">Binary file.</p>}
          {text && patch && (patch.patch ? (
            <pre className="diff jobdiff">{diffLines(patch.patch).map((l, i) => <div key={i} className={`dl ${l.cls}`}>{l.text || ' '}</div>)}{patch.truncated && <div className="dl hunk">Diff cut short.</div>}</pre>
          ) : <p className="hint">No changes.</p>)}
        </section>
      )}
    </div>
  );
}
