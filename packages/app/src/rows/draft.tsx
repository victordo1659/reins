import { useEffect, useState, type ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { DraftRow } from '@reins/server/growth-types.js';
import { get, put } from '../api.js';
import { decide, say, type Reply } from '../DraftPlaybook.js';
import type { Ctx } from '../rows.js';

export const type = 'draft';

type Got = Reply | 'gone';
type Hooks = { accept(): void; no(): void; always(): void; openPlaybook?: (file: string) => void; refused?: string };

/** Always: save this one, and only if it was saved, turn the switch on. A refused save throws before the PUT. */
export async function alwaysOn(cwd: string, id: string) {
  const d = await decide(cwd, id, 'approved');
  if (d.state === 'approved') await put('/api/drafts/settings', { key: 'drafts.autoSave', value: true });
  return d;
}

/** The one line of a draft row, from what the server said about the draft (`got`; undefined while it is being read). */
export function draftLine(d: DraftRow, got: Got | undefined, h: Hooks): ReactNode {
  const read = got === undefined || got === 'gone' ? undefined : got;
  const saved = (file: string | undefined) => (
    <div className="row">Saved as playbook {d.title}.{file !== undefined && <> <button type="button" onClick={() => h.openPlaybook?.(file)}>Open</button></>}</div>
  );
  if (d.saved !== undefined) return saved(d.saved);
  if (d.what === 'note') return <div className="row">{d.agent ?? 'The agent'} proposed a note: {d.title}.</div>;
  if (read?.draft.state === 'approved') return saved(read.preview?.target);
  if (read?.draft.state === 'discarded') return <div className="row">Not saved: {d.title}.{read.draft.words !== undefined && read.draft.words !== '' && <> {read.draft.words}</>}</div>;
  return (
    <div className="row">Suggested playbook: {d.title}.
      {read?.draft.state === 'open' && <> <button type="button" onClick={h.accept}>Accept</button> <button type="button" onClick={h.no}>No</button> <button type="button" onClick={h.always}>Always</button></>}
      {h.refused !== undefined && <> <span className="hint">{h.refused}</span></>}
    </div>
  );
}

function DraftLine({ d, cwd, openPlaybook }: { d: DraftRow; cwd: string; openPlaybook?: (file: string) => void }) {
  const [got, setGot] = useState<Got>();
  const [refused, setRefused] = useState<string>();
  const reread = () => get<Reply>(`/api/drafts/${d.id}?cwd=${encodeURIComponent(cwd)}`);
  useEffect(() => {
    if (d.what !== 'workflow' || d.saved !== undefined) return;
    let live = true;
    reread().then((r) => { if (live) setGot(r); }, () => { if (live) setGot('gone'); });
    return () => { live = false; };
  }, [cwd, d.id, d.what, d.saved]);
  const go = (send: () => Promise<unknown>) => {
    setRefused(undefined);
    send().then(reread).then(setGot, (e: unknown) => setRefused(say(e)));
  };
  return draftLine(d, got, {
    accept: () => go(() => decide(cwd, d.id, 'approved')),
    no: () => go(() => decide(cwd, d.id, 'discarded')),
    always: () => go(() => alwaysOn(cwd, d.id)),
    ...(openPlaybook ? { openPlaybook } : {}),
    ...(refused !== undefined ? { refused } : {}),
  });
}

export const render = (row: LogRow, ctx: Ctx) => <DraftLine d={row.data as DraftRow} cwd={ctx.sess.cwd} {...(ctx.act.openPlaybook ? { openPlaybook: ctx.act.openPlaybook } : {})} />;
