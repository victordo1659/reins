import { useState } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { AutoRow } from '@reins/server/growth-types.js';
import { post } from '../api.js';
import type { Ctx } from '../rows.js';
import { clock } from './point.js';
import '../auto-row.css';

export const type = 'auto';

const TITLE = 'Hides it. The text stays stored, archived, and is no longer sent.';

/** Undo for one kept item: it hides it; after that it reads Hidden, after a refusal it shows the words. */
function Undo({ seq, cwd }: { seq: number; cwd: string }) {
  const [done, setDone] = useState(false);
  const [refused, setRefused] = useState<string>();
  const undo = () => {
    setRefused(undefined);
    post(`/api/memory/ledger/${seq}/undo`, { cwd }).then(() => setDone(true), (e: unknown) => setRefused(e instanceof Error ? e.message : 'Could not hide it.'));
  };
  if (done) return <span className="auto-done">Hidden</span>;
  return (
    <>
      <button type="button" title={TITLE} onClick={undo}>Undo</button>
      {refused !== undefined && <span className="hint">{refused}</span>}
    </>
  );
}

export const render = (row: LogRow, ctx: Ctx) => {
  const d = row.data as AutoRow;
  const time = clock(d.at);
  if (d.words !== undefined) return <div className="row auto-row">{time} {d.words}</div>;
  return (
    <div className="row auto-row">
      {time} Remembered: "{d.title}" ({d.what === 'told' ? 'note' : 'preference'}){d.replacedTitle !== undefined && <> replaces "{d.replacedTitle}"</>}
      {d.seq !== undefined && <> <Undo seq={d.seq} cwd={ctx.sess.cwd} /></>}
    </div>
  );
};
