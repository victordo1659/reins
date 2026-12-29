import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject, type UIEvent } from 'react';
import type { StepKind } from '@reins/core';
import { KINDS } from './canvasKinds.js';
import { Face } from './Face.js';
import { Horse } from './Horse.js';
import { Tiles } from './toolLook.js';
import { feed, isOpen, KNOT, knotName, knotParts, workingNow, workingWords, type Feed as FeedData, type Knot, type Piece } from './feed.js';
import { duration } from './elapsed.js';
import { useGone } from './link.js';
import { saidStore } from './live.js';
import { Md } from './Md.js';
import { useReveal } from './reveal.js';
import { cutParts, holdsRow, packPieces, packRows, packWords, turnParts, workedWords, type Item, type Packed } from './feedGroups.js';
import { isScheduled } from './Rail.js';
import { phraseFor, useVibe } from './vibe.js';
import { renderRow, type Actions, type Ctx } from './rows.js';
import { PHASE, runView, waitsForPerson, type RunView } from './runState.js';
import type { Pending } from './sending.js';
import { isFresh, mergeOutput, type Sess } from './state.js';
import { FoldLine, type Fold } from './replaced.js';
import { useTick } from './timeChips.js';

// ponytail: five cues only; ink-in, glow, clip-on, pop and tool icons were cut for v1 (review); history never animates (replay boundary and seq at mount). Open / closed choices live in Chat's memory; a collapsed knot renders no beads, so find-in-page does not see them.
// Tab stops: one per knot toggle and per "Playbook ↗", plus every open bead's summary and card control (a long open turn has many). "Playbook ↗" works only from the newest run; whether the open buffer still matches is known only on arrival in the Playbook (Chat has no buffer).
type Run = Extract<Piece, { type: 'run' }>;
export const EARLIER = 'An earlier run: only the newest run links to its blocks.';
const id = (key: string) => `sx-${key.replace(/[^\w-]/g, '_')}`;

type BeadCtx = Ctx & { animated: Set<number>; start?: number };
function Bead({ row, ctx }: { row: Knot['beads'][number]; ctx: BeadCtx }) {
  const [fresh] = useState(() => isFresh(ctx.sess, row.seq, ctx.seenSeq) && !ctx.animated.has(row.seq));
  useEffect(() => { ctx.animated.add(row.seq); }, [row.seq, ctx.animated]);
  return <li className={`sx-bead${fresh ? ' sx-new' : ''}`} data-seq={row.seq}>{renderRow(row, ctx)}</li>;
}
/** `folded`: the turn or step is done, so its work already sits behind a button; opened, it shows its rows and packs only reads and searches. */
function Beads({ rows, ctx, working = false, folded }: { rows: Knot['beads']; ctx: BeadCtx; working?: boolean; folded: boolean }) {
  const last = rows.at(-1);
  // the live thinking head is itself the indicator ("thinking… ~N tokens"); a past head ("thought") is not
  const thinking = last !== undefined && ctx.thinking?.now === last.seq;
  const items = packRows(rows, { calls: ctx.sess.calls, heads: ctx.thinking?.heads, asked: ctx.asked, now: ctx.thinking?.now, all: !folded });
  return <>{items.map((it) => 'rows' in it
    ? <Pack p={it} ctx={ctx} key={`pack-${it.rows[0]!.seq}`} />
    : <Bead row={it} ctx={ctx} key={it.seq} />)}
    {working && <Saying id={ctx.sess.id} />}
    {working && !thinking && <WorkingLine sess={ctx.sess} sentAt={ctx.start} />}
  </>;
}
/** W66: the reply as the model writes it; its saved row takes its place. */
function Saying({ id }: { id: string }) {
  const held = () => saidStore.get(id);
  const text = useSyncExternalStore(saidStore.subscribe, held, held);
  const box = useRef<HTMLDivElement>(null);
  useReveal(box, text);
  return text?.trim() ? <li className="sx-bead"><div className="msg agent txt" data-live ref={box}><Md text={text} /></div></li> : null;
}
const toolsOf = (rows: Knot['beads']): string[] => rows.map((r) => (r.type === 'engine' ? (r.data as { type?: string; tool?: string }) : {})).flatMap((d) => (d.type === 'tool_call' && d.tool ? [d.tool] : []));
// Finished steps in one row, closed until the person opens it, so a long turn stays short on screen.
function Pack({ p, ctx }: { p: Packed; ctx: BeadCtx }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="sx-bead">
      <details className="row sx-pack" open={open} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
        <summary><Tiles tools={toolsOf(p.rows)} />{packWords(p)}</summary>
        {/* closed rows are not in the page at all: a long chat has thousands. Search never lands on one: it finds messages and answers, which are not packed */}
        {open && <ol className="sx-packed">{p.rows.map((row) => <Bead row={row} ctx={ctx} key={row.seq} />)}</ol>}
      </details>
    </li>
  );
}
// Something that closes by itself (a step or a turn turned done) may take the focused row with it: the focus goes to its toggle instead of the page.
function useKeepFocus(open: boolean) {
  const list = useRef<HTMLOListElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  const held = useRef<Element | null>(null);
  if (was.current && !open) held.current = list.current?.contains(document.activeElement) ? document.activeElement : null;
  was.current = open;
  useLayoutEffect(() => { const el = held.current; held.current = null; if (el && !el.isConnected) toggle.current?.focus({ preventScroll: true }); });
  return { list, toggle };
}
const newestMessage = (sess: Sess) => { for (let i = sess.rows.length - 1; i >= 0; i--) { const r = sess.rows[i]!; if (r.type === 'message' && (r.data as { role?: string }).role === 'user') return r.ts; } return undefined; };
const HIDDEN: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };
/** `<phrase> · <elapsed>`, from the turn's start so it equals the turn's time. Only a check command or the restore wait add their words (no other row shows them); a tool's own words are its row above. The phrase rotates; the plain words sit in a stable status line for screen readers. */
function WorkingLine({ sess, sentAt }: { sess: Sess; sentAt?: number }) {
  const vibe = useVibe();
  const now = workingNow(sess.rows);
  const state = now?.state ?? (isScheduled(sess) ? 'scheduled' : 'thinking');
  const check = sess.rows.at(-1)?.type === 'check_started' ? workingWords(sess.rows) : undefined;
  const own = check ?? (now?.specific === 'Taking a restore point' ? now.specific : undefined);
  const since = sentAt ?? newestMessage(sess) ?? now?.since ?? sess.rows.at(-1)?.ts ?? Date.now();
  const [tick, setTick] = useState(0);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    const beat = setInterval(() => setClock(Date.now()), 1000);
    // asked at each turn of the phrase, so a change of the setting takes hold at once
    const turn = setInterval(() => { if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setTick((n) => n + 1); }, vibe?.everyMs ?? 4000);
    return () => { clearInterval(beat); clearInterval(turn); };
  }, [vibe?.everyMs]);
  if (useGone()) return <li className="sx-bead sx-working"><span role="status">No answer from Reins</span></li>;   // no clock and no horse: nobody knows if it still works
  if (waitsForPerson(sess)) return null;   // the question card says it; a background helper's card leaves the turn working
  const line = [phraseFor(vibe, state, tick) ?? 'Working', ...(own ? [own] : []), duration(Math.max(0, clock - since))].join(' · ');
  return <li className="sx-bead sx-working"><Horse state="gallop" /> <span className="sx-wtext" aria-hidden="true">{line}</span><span role="status" style={HIDDEN}>{workingWords(sess.rows) ?? 'working…'}</span></li>;
}

const KnotView = memo(function KnotView({ k, newest, open, ctx, note, onToggle, onBlock }: {
  k: Knot; newest: boolean; open: boolean; ctx: BeadCtx; note: string; onToggle(key: string, next: boolean): void; onBlock(runId: string, step: string): void;
}) {
  const { list: track, toggle } = useKeepFocus(open);

  const p = knotParts(k);
  const named = k.step !== undefined && k.step !== p.title ? k.step : undefined;
  const title = named === undefined ? p.title : `${p.title} (${named})`;
  return (
    <li className="sx-knot" data-knot={k.key} data-state={k.state} data-running={k.running || undefined} data-kind={k.kind} data-colour={KINDS[k.kind as StepKind]?.colour} style={{ '--depth': k.depth } as CSSProperties}>
      <div className="sx-knotrow">
        <span className="sx-seg" aria-hidden="true" />
        <span className={`sx-dot sx-m-${KNOT[k.state].mark}`} aria-hidden="true" />
        <button ref={toggle} className="sx-kbtn" aria-label={knotName(k, !newest)} aria-expanded={open} aria-controls={open ? id(k.key) : undefined}
          aria-disabled={k.asking || undefined} title={k.asking ? 'Answer the question below first' : undefined}
          onClick={() => { if (!k.asking) onToggle(k.key, !open); }}>
          <span className="sx-ktitle">{p.title}</span><span className="sx-kstate">{k.asking && k.state === 'waiting' ? '' : p.state}</span><span className="sx-krest">{p.rest}</span>
          <span className="sx-chev" aria-hidden="true" />
        </button>
        <button className="sx-kblk" aria-label={`Show ${title} in Playbook${newest ? '' : ' (earlier run)'}`} aria-disabled={!newest || undefined} aria-describedby={newest ? undefined : note}
          title={newest ? undefined : EARLIER} onClick={() => { if (newest && k.runId !== undefined && k.step !== undefined) onBlock(k.runId, k.step); }}>
          Playbook<span aria-hidden="true"> ↗</span>
        </button>
      </div>
      {open && <ol className="sx-track" id={id(k.key)} ref={track}><Beads rows={k.beads} ctx={{ ...ctx, running: k.running, start: k.start }} working={k.running} folded={k.state === 'done'} /></ol>}
    </li>
  );
}, (a, b) => a.k.key === b.k.key && a.k.state === b.k.state && a.open === b.open && a.k.asking === b.k.asking
  && a.k.running === b.k.running && a.k.end === b.k.end && a.k.why === b.k.why && a.k.cost === b.k.cost
  && a.k.tools.count === b.k.tools.count && a.newest === b.newest && a.k.beads.length === b.k.beads.length
  && a.k.beads.every((r, i) => r === b.k.beads[i] && a.ctx.card?.get(r.seq)?.state === b.ctx.card?.get(r.seq)?.state && a.ctx.card?.get(r.seq)?.landed === b.ctx.card?.get(r.seq)?.landed)
  && a.ctx.thinking?.now === b.ctx.thinking?.now && a.ctx.sess.calls === b.ctx.sess.calls && a.ctx.sess.answers === b.ctx.sess.answers && a.ctx.sess.closed === b.ctx.sess.closed);

function Strand({ s, run, ctx, open, onToggle, onBlock }: {
  s: Run; run: RunView; ctx: BeadCtx; open: Record<string, boolean>; onToggle(key: string, next: boolean): void; onBlock(runId: string, step: string): void;
}) {
  const words = s.state === 'live' ? PHASE[run.phase].words(run) : s.newest && PHASE[run.phase].ended ? PHASE[run.phase].words(run) : KNOT[s.state].words;
  const note = `sx-note-${s.runId}`;
  return (
    <li className="sx-strand" data-run={s.runId} data-state={s.state}>
      <div className="sx-head">
        <span className="sx-hmark" aria-hidden="true" />
        <b>Playbook {s.workflow}</b>{!(s.state === 'live' && run.phase === 'waiting') && <span className="sx-hwords"> · {words.replace(/`/g, '')}</span>}
        {!s.newest && <span className="sx-hnote" id={note}>{EARLIER}</span>}
      </div>
      <ol className="sx-knots">
        {s.items.map((it) => 'knot' in it
          ? <KnotView key={it.knot.key} k={it.knot} newest={s.newest} open={isOpen(it.knot, open[it.knot.key])} ctx={ctx} note={note} onToggle={onToggle} onBlock={onBlock} />
          : <Bead row={it.row} ctx={ctx} key={it.row.seq} />)}
        {s.end.map((row) => <Bead row={row} ctx={ctx} key={row.seq} />)}
      </ol>
    </li>
  );
}

// A plain turn: its head counts the seconds while it runs (the shared tick), and keeps the duration once it ended.
// Done and it used tools: the head is one button that folds the work, and the answer stays.
function TurnPiece({ k, ctx, choice, onToggle }: { k: Knot; ctx: BeadCtx; choice: boolean | undefined; onToggle(key: string, next: boolean): void }) {
  const t = knotParts(k, useTick(k.state === 'running'));
  const parts = k.state === 'done' ? turnParts(k, ctx.sess.calls) : undefined;
  const fold = parts?.steps ? parts : undefined;
  const open = !fold || isOpen(k, choice);
  const { list, toggle } = useKeepFocus(open);
  return (
    <li className="sx-turn" data-knot={k.key} data-state={k.state}>
      {fold
        ? <h3 className="sx-khead sx-worked"><Face id={ctx.sess.id} /><button ref={toggle} aria-expanded={open} onClick={() => onToggle(k.key, !open)}>{workedWords(k, fold)}<Tiles tools={toolsOf(k.beads)} /><span className="sx-chev" aria-hidden="true" /></button></h3>
        : <h3 className="sx-khead" tabIndex={-1}><Face id={ctx.sess.id} /><span className="sx-ktitle">{t.title}{' '}</span><span className="sx-kstate">{t.state.replace(/^\s*·\s*/, '')}</span><span className="sx-krest">{t.rest}</span></h3>}
      <ol className="sx-track" ref={list}><Beads rows={open ? k.beads : [...fold!.keep, ...fold!.answer]} ctx={{ ...ctx, running: k.running, start: k.start }} working={k.running} folded={k.state === 'done'} /></ol>
    </li>
  );
}

interface PieceProps { ctx: BeadCtx; run: RunView; open: Record<string, boolean>; onToggle(key: string, next: boolean): void; onBlock(runId: string, step: string): void }
// One renderer per piece type (feed.ts): a table, not a chain.
const PIECES: { [T in Item['type']]: (p: Extract<Item, { type: T }>, c: PieceProps) => ReactNode } = {
  pack: ({ p }, c) => <Pack key={`pack-${p.rows[0]!.seq}`} p={p} ctx={c.ctx} />,
  note: (p, c) => <li className="sx-note" key={p.row.seq} data-seq={p.row.seq}>{renderRow(p.row, c.ctx)}</li>,
  bead: (p, c) => <Bead row={p.row} ctx={c.ctx} key={p.row.seq} />,
  turn: ({ knot: k }, c) => <TurnPiece key={k.key} k={k} ctx={c.ctx} choice={c.open[k.key]} onToggle={c.onToggle} />,
  run: (p, c) => <Strand key={p.runId} s={p} run={c.run} ctx={c.ctx} open={c.open} onToggle={c.onToggle} onBlock={c.onBlock} />,
};

/** The feed of replaced rows: no run is current, so nothing in it is live or linked to the Playbook. */
export const pastFeed = (sess: Sess, rows: Sess['rows']): FeedData => feed(mergeOutput(rows), runView({ ...sess, rows: [], open: [], status: 'idle' }), new Set(), false);

/** An open "Earlier version": built once for its rows, not on every new row of the chat (a fold object is new each time). */
function PastRows({ sess, rows, draw }: { sess: Sess; rows: Sess['rows']; draw(pf: FeedData): ReactNode }) {
  const pf = useMemo(() => pastFeed(sess, rows), [sess.id, rows.length, rows[0]?.seq, rows.at(-1)?.seq]);
  return <>{draw(pf)}</>;
}

const PART = 20, WHOLE = 100;
/** Something of the person's is in here: the focus, a selection, a row they opened, a sound that plays. It stays in the page. */
const inUse = (el: HTMLElement): boolean => {
  const s = getSelection();
  return el.contains(document.activeElement) || (!!s && !s.isCollapsed && s.containsNode(el, true)) || !!el.querySelector('details[open]') || [...el.querySelectorAll('audio, video')].some((m) => !(m as HTMLMediaElement).paused);
};
/** `PART` pieces of the feed. They are in the page only while they are near the screen; otherwise an empty box of the same height stands for them.
 *  `keep`: they must be there now (an open question, a row to show). ponytail: a piece is never cut, so one playbook run with hundreds of open steps is drawn whole. */
function Part({ near: first, keep, count, logRef, children }: { near: boolean; keep: boolean; count: number; logRef: RefObject<HTMLDivElement | null>; children: () => ReactNode }) {
  const [near, setNear] = useState(first);
  const el = useRef<HTMLOListElement>(null);
  const height = useRef(count * 60);   // a guess until it was drawn once; the browser holds the view still when the real height differs
  const on = near || keep;
  useEffect(() => { if (keep) setNear(true); }, [keep]);
  useEffect(() => {
    const seen = new IntersectionObserver((all) => {
      const e = all.at(-1)!, box = el.current;
      if (!box || !e.rootBounds?.height) return;   // the pane is hidden: nothing has a size
      if (!e.isIntersecting) { if (inUse(box)) return; height.current = box.offsetHeight; }
      setNear(e.isIntersecting);
    }, { root: logRef.current, rootMargin: '1500px 0px' });
    seen.observe(el.current!);
    return () => seen.disconnect();
  }, [logRef]);
  return <ol className="sx-part" ref={el} {...(on ? {} : { 'aria-hidden': true, style: { height: height.current } })}>{on && children()}</ol>;
}

/** The Chat log as a rein: notes, plain turns and workflow strands of knots, beads under each knot. Thin: the grouping is feed.ts. */
export function Feed({ show, f, sess, run, act, thinking, calm, sentAt, pending = [], folds = [], open, onToggle, onBlock, logRef, onScroll }: {
  show?: { seq?: number | undefined; knot?: string | undefined }; // a row or a knot the chat goes to: its part of the feed is drawn
  folds?: Fold[]; // what edits replaced: each is one line before the message that replaced it
  pending?: Pending[]; // messages sent that no server row shows yet: drawn dimmed as the person's own message
  sentAt?: number; // Send was pressed at this time and no row has come back yet: the working line shows already
  f: FeedData; sess: Sess; run: RunView; act: Actions; thinking: NonNullable<Ctx['thinking']>; open: Record<string, boolean>; onToggle(key: string, next: boolean): void;
  onBlock(runId: string, step: string): void; calm?: string;
  logRef: RefObject<HTMLDivElement | null>; onScroll(e: UIEvent<HTMLDivElement>): void;
}) {
  const seenSeq = useRef(sess.lastSeq);
  const animated = useRef(new Set<number>());
  const handlers = useRef({ act, onToggle, onBlock });
  handlers.current = { act, onToggle, onBlock };
  const stable = useMemo(() => ({
    onToggle: (key: string, next: boolean) => handlers.current.onToggle(key, next),
    onBlock: (runId: string, step: string) => handlers.current.onBlock(runId, step),
    act: { answer: (qid: string, answer: string) => handlers.current.act.answer(qid, answer), resume: (rid: string) => handlers.current.act.resume(rid),
      saveRun: (rid: string) => handlers.current.act.saveRun?.(rid), openDraft: (did: string) => handlers.current.act.openDraft?.(did),
      choose: (pid: string, to: 'kept' | 'revised') => handlers.current.act.choose?.(pid, to), restore: (pid: string, to: 'before' | 'undo') => handlers.current.act.restore?.(pid, to),
      changesOf: (pid: string) => handlers.current.act.changesOf?.(pid), saveChat: (upTo: number) => handlers.current.act.saveChat?.(upTo),
      openPlaybook: (file: string) => handlers.current.act.openPlaybook?.(file), checkNow: (pid: string) => handlers.current.act.checkNow?.(pid),
      retry: (seq: number) => handlers.current.act.retry?.(seq), resend: (seq: number) => handlers.current.act.resend?.(seq), edit: (seq: number) => handlers.current.act.edit?.(seq),
      branch: (seq: number) => handlers.current.act.branch?.(seq) },
  }), []);
  const c: PieceProps = { ctx: { sess, act: stable.act, card: f.cards, seenSeq: seenSeq.current, animated: animated.current, thinking, asked: f.asked }, run, open, onToggle: stable.onToggle, onBlock: stable.onBlock };
  const draw = (p: Item, c: PieceProps) => (PIECES[p.type] as (p: Item, c: PieceProps) => ReactNode)(p, c);
  // A replaced row has no Edit, Resend, Retry or Branch; Restore on its point card stays.
  const past = (pf: FeedData) => {
    const { retry: _r, resend: _s, edit: _e, branch: _b, ...kept } = stable.act;
    return pf.pieces.map((p) => draw(p, { ...c, ctx: { ...c.ctx, act: kept, card: pf.cards, asked: pf.asked } }));
  };
  const foldBefore = (p: Item) => {
    const fold = p.type === 'note' ? folds.find((x) => x.to === p.row.seq) : undefined;
    if (!fold) return null;
    const key = `cut:${fold.from}`;
    return <FoldLine key={key} fold={fold} open={open[key] === true} onToggle={() => stable.onToggle(key, open[key] !== true)}>{() => <PastRows sess={sess} rows={fold.rows} draw={past} />}</FoldLine>;
  };
  const parts = useMemo(() => cutParts(f.pieces, PART).map((part) => packPieces(part, { calls: sess.calls, heads: thinking.heads, asked: f.asked, now: thinking.now })), [f, sess.calls, thinking]);
  const whole = parts.reduce((n, part) => n + part.length, 0) <= WHOLE;
  const waits = useMemo(() => sess.rows.filter((r) => r.type === 'question' && sess.open.includes(String((r.data as { id?: unknown }).id))).map((r) => r.seq), [sess.rows, sess.open]);
  const must = (p: Item): boolean => waits.some((seq) => holdsRow(p, seq))
    || (show?.seq !== undefined && (holdsRow(p, show.seq) || (p.type === 'note' && folds.some((x) => x.to === p.row.seq && x.from <= show.seq! && show.seq! <= x.to))))
    || (show?.knot !== undefined && ((p.type === 'turn' && p.knot.key === show.knot) || (p.type === 'run' && p.items.some((i) => 'knot' in i && i.knot.key === show.knot))));
  // the one place a screen reader hears it: the working line's own status goes with the line
  const now = sess.open.length ? 'Waiting for your answer' : f.now ? `Now: ${f.now.title} · ${KNOT[f.now.state].words}` : '';
  return (
    <div className="log sx-feed" ref={logRef} onScroll={onScroll} role="region" aria-label="Run log" tabIndex={0}>
      <div className="sx-nowbar"><span role="status">{now}</span></div>
      {f.pieces.length === 0 && sentAt === undefined && pending.length === 0 && <div className="sx-empty"><Face id={sess.id} /><h2>What are we doing today?</h2><p className="hint sx-hint">{calm ?? 'Say something to start.'}</p></div>}
      <div className="sx-rein">
        {parts.map((part, i) => (
          <Part key={i} near={whole || i >= parts.length - 2} keep={whole || part.some(must)} count={part.length} logRef={logRef}>{() => part.map((p) => [foldBefore(p), draw(p, c)])}</Part>
        ))}
        {(pending.length > 0 || f.pending || sentAt !== undefined) && <ol className="sx-part">
        {pending.map((p) => <li className="sx-bead" key={`sending-${p.id}`}><div className="msg user sending"><div className="txt">{p.text}</div><span className="hint">Sending</span></div></li>)}
        {f.pending && <Saying id={sess.id} />}
        {(f.pending || sentAt !== undefined) && <WorkingLine sess={sess} {...(f.pending ? {} : { sentAt: sentAt! })} />}
        </ol>}
      </div>
    </div>
  );
}
