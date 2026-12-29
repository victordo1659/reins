import { Fragment, useState, type ReactNode } from 'react';
import type { LogRow } from '@reins/server/store.js';
import type { CheckResult, PointChoice, PointFile, PointRow } from '@reins/server/safety-types.js';
import type { AutoJobRow } from '@reins/server/growth-types.js';
import { showText } from '../../../core/src/display.js';
import { get, put } from '../api.js';
import { duration } from '../elapsed.js';
import type { Ctx } from '../rows.js';
import { Counts } from '../toolLook.js';
import type { CheckInfo } from '../StartPanel.js';
import '../restore.css';

export const type = 'point';

const two = (n: number) => String(n).padStart(2, '0');
/** A clock time as `14:01`, local. */
export const clock = (ms: number): string => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

const LISTED = 6;
const plural = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const fileWords = (f: PointFile): string => {
  const path = showText(f.path);
  if (f.was === 'added') return `${path} new`;
  if (f.was === 'removed') return `${path} deleted`;
  return f.add === null ? `${path} changed` : `${path} +${f.add} -${f.del}`;
};
/** `Changed 2 files: cart.js +1 -1, cart.test.js new` */
export const changedWords = (p: Pick<PointRow, 'files' | 'truncated'>): string => {
  if (!p.files.length) return 'No files changed.';
  const shown = p.files.slice(0, LISTED).map(fileWords).join(', ');
  const more = p.files.length - LISTED;
  return `Changed ${plural(p.files.length)}: ${shown}${more > 0 ? `, and ${more} more` : ''}${p.truncated ? ', and more' : ''}`;
};

/** The same words with the counts in colour. */
const changedView = (p: PointRow): ReactNode => {
  const words = changedWords(p), at = words.indexOf(': ');
  if (!p.files.length) return words;
  return <><b>{words.slice(0, at)}</b>{': '}{words.slice(at + 2).split(/( \+\d+ -\d+)(?=,|$)/).map((s, i) => { const m = /^ \+(\d+) -(\d+)$/.exec(s); return m ? <Fragment key={i}> <Counts add={+m[1]!} del={+m[2]!} /></Fragment> : s; })}</>;
};

/** The mark under the job card: from the newest `auto_job` row of this point (a later `hid` row hides it). */
export function autoMark(rows: LogRow[], pointId: string): 'noted' | 'hidden' | undefined {
  const last = [...rows].reverse().find((r) => r.type === 'auto_job' && (r.data as AutoJobRow).point === pointId);
  return last === undefined ? undefined : (last.data as AutoJobRow).hid ? 'hidden' : 'noted';
}

/** The point `pid` with the last choice about it and the last check that ran for it (a Run it check replaces the one the job ran). */
export function foldPoint(rows: LogRow[], pid: string): (PointRow & { choice?: PointChoice }) | undefined {
  const base = rows.find((r) => r.type === 'point' && (r.data as PointRow).id === pid)?.data as PointRow | undefined;
  if (!base) return undefined;
  let choice: PointChoice | undefined;
  let check = base.check;
  for (const r of rows) {
    if (r.type === 'point_choice' && (r.data as PointChoice).id === pid) choice = r.data as PointChoice;
    else if (r.type === 'check_ran' && (r.data as { id: string }).id === pid) check = (r.data as { check: CheckResult }).check;
  }
  return { ...base, ...(check ? { check } : {}), ...(choice ? { choice } : {}) };
}

function ShowOutput({ tail }: { tail: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)}>{open ? 'Hide output' : 'Show output'}</button>
      {open && <pre className="pt-tail">{showText(tail) || 'The check printed nothing.'}</pre>}
    </>
  );
}

/** [Set one]: the command Reins found, [Use it], an input, [No check]: the routes of the start panel. */
function SetCheck({ cwd }: { cwd: string }) {
  const [info, setInfo] = useState<CheckInfo>();
  const [text, setText] = useState('');
  const [saved, setSaved] = useState<string>();
  const q = `?cwd=${encodeURIComponent(cwd)}`;
  const save = (command?: string) => {
    put('/api/check', { cwd, ...(command ? { command } : {}) }).then(() => setSaved(command ? `Check saved: ${command}. It runs after the next job.` : 'No check will run for this project.'), () => setSaved('The check could not be saved.'));
  };
  if (saved) return <span>{saved}</span>;
  if (!info) return <button type="button" onClick={() => { get<CheckInfo>(`/api/check${q}`).then((r) => { setInfo(r); setText(r.found?.command ?? ''); }, () => setInfo({})); }}>Set one</button>;
  return (
    <span className="pt-set">
      {info.found && <span>Found: {showText(info.found.command)} ({showText(info.found.why)})</span>}
      {info.found && <button type="button" onClick={() => save(info.found?.command)}>Use it</button>}
      <input aria-label="Test command" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) save(text.trim()); }} />
      <button type="button" disabled={!text.trim()} onClick={() => save(text.trim())}>Save</button>
      <button type="button" onClick={() => save()}>No check</button>
    </span>
  );
}

function checkLine(p: PointRow & { choice?: PointChoice }, ctx: Ctx): ReactNode {
  const c = p.check;
  if (!c) return <div className="pt-line pt-quiet"><span>No check is set for this project.</span> <SetCheck cwd={ctx.sess.cwd} /></div>;
  if (c.moved) return <div className="pt-line"><span>{showText(c.skipped ?? 'The check was not run.')}</span> <button type="button" onClick={() => ctx.act.checkNow?.(p.id)}>Run it</button></div>;
  if (c.skipped) return <div className="pt-line"><span>{showText(c.skipped)}</span></div>;
  const cmd = showText(c.command);
  return c.passed
    ? <div className="pt-line"><span className="pt-ok">Check passed: {cmd} · {duration(c.ms)}</span></div>
    : <div className="pt-line"><span className="pt-bad">Check failed: {cmd} · exit {c.exitCode} · {duration(c.ms)}</span> <ShowOutput tail={c.tail} /></div>;
}

/** The whole card, from the rows of the chat. A pure function of its inputs: the two bits of state live in `ShowOutput` and `SetCheck`. */
export function cardView(row: LogRow, ctx: Ctx): ReactNode {
  const p = foldPoint(ctx.sess.rows, (row.data as PointRow).id) ?? (row.data as PointRow & { choice?: PointChoice });
  // A job that changed no file, with nothing wrong to tell, has nothing to keep, revise or restore (W67).
  if (!p.files.length && !p.truncated && p.why === undefined && p.choice?.to !== 'restored' && (!p.check || p.check.passed)) return null;
  const mark = autoMark(ctx.sess.rows, (row.data as PointRow).id);
  return (
    <>
      {cardBody(row, ctx)}
      {mark && <div className="pt-line"><span>{mark === 'noted' ? 'Noted in memory' : 'Note hidden: the job was restored'}</span></div>}
    </>
  );
}

function cardBody(row: LogRow, ctx: Ctx): ReactNode {
  const p =foldPoint(ctx.sess.rows, (row.data as PointRow).id) ?? { ...(row.data as PointRow) };
  const act = ctx.act;
  const to = p.choice?.to;
  const canRestore = p.before !== undefined;
  const changes = p.files.length > 0 && <button type="button" onClick={() => act.changesOf?.(p.id)}>See changes</button>;
  const restore = canRestore && <button type="button" onClick={() => act.restore?.(p.id, 'before')}>Restore</button>;
  if (to === 'restored') {
    return (
      <section className="pt" aria-label="Job card">
        <div className="pt-line"><span>Restored {clock(p.choice!.at)}</span>{p.choice?.undo !== undefined && <button type="button" onClick={() => act.restore?.(p.id, 'undo')}>Undo restore</button>}</div>
        {p.choice?.left?.length ? <div className="pt-line"><span>Not put back: {p.choice.left.map((x) => showText(x)).join(', ')}</span></div> : null}
      </section>
    );
  }
  if (to === 'kept' || to === 'revised') {
    return (
      <section className="pt" aria-label="Job card">
        <div className="pt-line">
          <span>{to === 'kept' ? 'Kept' : 'Revising'} {clock(p.choice!.at)}</span>
          {changes}
          {(canRestore || to === 'kept') && <details className="pt-more"><summary aria-label="More">...</summary>{restore}{to === 'kept' && <button type="button" onClick={() => act.saveChat?.(row.seq)}>Save as playbook</button>}</details>}
        </div>
      </section>
    );
  }
  return (
    <section className="pt" aria-label="Job card">
      <div className="pt-head">Job {clock(p.at)}{clock(p.ended) !== clock(p.at) && ` to ${clock(p.ended)}`} · {duration(p.ended - p.at)}</div>
      <div className="pt-line"><span>{changedView(p)}</span></div>
      {p.why !== undefined && <div className="pt-line"><span>{showText(p.why)}</span></div>}
      {p.shared && <div className="pt-line"><span>Another chat worked in this folder at the same time; its changes may be in this list.</span></div>}
      {checkLine(p, ctx)}
      <div className="pt-line">
        <button type="button" className="primary" onClick={() => act.choose?.(p.id, 'kept')}>Keep</button>
        <button type="button" onClick={() => act.choose?.(p.id, 'revised')}>Revise</button>
        {restore}
        {changes}
      </div>
    </section>
  );
}

export const render = (row: LogRow, ctx: Ctx): ReactNode => cardView(row, ctx);
