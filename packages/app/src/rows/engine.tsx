import { useState, type ReactNode } from 'react';
import type { EngineEvent } from '@reins/core';
import type { LogRow } from '@reins/server/store.js';
import { generic, short } from '../generic.js';
import { Icon } from '../icons.js';
import { Counts, editLines, EditView, inputText, Tile } from '../toolLook.js';
import { Horse } from '../Horse.js';
import { CopyButton } from '../copy.js';
import { LinkCards } from '../Links.js';
import { Md } from '../Md.js';
import { plural, shortWords, splitMedia } from '../feedGroups.js';
import { answerWords } from '../questions.js';
import { MediaList } from '../Media.js';
import type { Ctx } from '../rows.js';
import { thinkingWords } from '../runState.js';
import { tokens } from '../usage.js';
import { readAloud, stopReading } from '../voice.js';

type Render = (e: any, row: LogRow, ctx: Ctx) => ReactNode;

export const chip = (e: { channel: string }) => <div className="row"><span className="chip">Your note reached the agent {e.channel === 'next-turn' ? 'at the next reply' : 'while it worked'}</span></div>;
const pretty = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const summary = (i: any) => short(i?.command ?? i?.file_path ?? i?.path ?? i?.pattern ?? i?.description ?? i ?? '', 100);

/** "Run npm test": the verb quiet, the thing it is on clear. */
const verbFirst = (words: string): ReactNode => { const at = words.indexOf(' '); return at < 0 ? words : <><span className="sx-verb">{words.slice(0, at)}</span>{words.slice(at)}</>; };

// ponytail: tool timing is the gap between the call row and its result row, as logged; a result after its turn ended loses its call (state.ts:72-74).
function ToolBead({ e, row, ctx }: { e: any; row: LogRow; ctx: Ctx }) {
  const [seen, setSeen] = useState(false);
  const call = ctx.sess.calls[row.seq];
  const { out, inside } = splitMedia(call);
  const done = call && 'result' in call;
  const state = call?.refused !== undefined ? 'blocked' : done ? (call.stopped ? 'stopped' : call.failed ? 'failed' : 'done') : ctx.running ? 'running' : 'open';
  const secs = `${((call?.ms ?? 0) / 1000).toFixed(1)} s`;
  const mark = ctx.asked?.get(row.seq);
  const line = typeof e.plain === 'string' ? e.plain : `${e.tool} ${summary(e.input)}`;
  // the row alone is short; the server's full words stay in the title (and on the question card)
  const brief = typeof e.plain === 'string' ? shortWords(e.tool, e.input, ctx.sess.cwd) : undefined;
  const words = typeof e.plain === 'string' ? brief !== undefined ? verbFirst(brief) : e.plain.replace(/^Use the tool /, '').replace(/^[a-z]+(_[a-z]+)+(?=:|$)/, (n: string) => n[0]!.toUpperCase() + n.slice(1).replaceAll('_', ' ')) : undefined;
  const edit = editLines(e.input);
  return (
    <><details className={`row tool${call?.refused !== undefined ? ' refused' : ''}`} data-state={state} onToggle={(ev) => { if (ev.currentTarget.open) setSeen(true); }}>
      <summary {...(typeof e.plain === 'string' ? { title: e.tool } : {})}><Tile tool={e.tool} />{words !== undefined ? <span className="sx-plain" title={line}>{words}</span> : <span className="arg" title={line}><b>{e.tool}</b> {summary(e.input)}</span>}
        {edit && state === 'done' && (edit.whole ? <span className="counts">{plural(edit.add, 'line')}</span> : <Counts {...edit} />)}{mark !== undefined && <span className="sx-asked">{answerWords(mark)}</span>}<span className="sx-took">
          {state === 'blocked' ? '✗ blocked' : state === 'failed' ? <><span className="sx-tick">✗</span> failed · {secs}</> : state === 'stopped' ? <>stopped · {secs}</> : state === 'done' ? <><span className="sx-tick">✓</span> {secs}</>
            : state === 'running' ? <span className="sx-spin" role="img" aria-label="running" /> : null}
        </span></summary>
      {seen && <>{edit && <EditView edit={edit} />}{typeof e.plain === 'string' ? <details className="sx-detail"><summary>Details</summary><pre>{inputText(e.input)}</pre></details> : <pre>{inputText(e.input)}</pre>}{done && <><pre className="result">{pretty(call.result)}</pre><CopyButton text={pretty(call.result)} name="Copy output" /></>}{inside.length > 0 && <MediaList media={inside} />}
        {call?.refused !== undefined && <div className="bad">blocked: {call.refused}</div>}</>}
    </details>
    {out.length > 0 && <MediaList media={out} actions />}</>
  );
}
/** Read aloud. A second press stops, also while the sound is still being made; another message's press stops this one. */
function Speaker({ id, text }: { id: string; text: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'playing'>('idle');
  const [err, setErr] = useState('');
  const press = async () => {
    if (state !== 'idle') return stopReading();
    setErr('');
    setState('busy');
    try {
      if (await readAloud(id, text, () => setState('idle'))) setState('playing');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setState('idle');
    }
  };
  return <>
    <button className="chip speaker" aria-label={state !== 'idle' ? 'Stop reading aloud' : 'Read aloud'} title={state !== 'idle' ? 'Stop' : 'Read aloud'} onClick={() => void press()}>{state === 'busy' ? '…' : state === 'playing' ? '■' : <Icon name="speaker" />}</button>
    {err && <span className="bad" role="alert"> {err}</span>}
  </>;
}

// Open while it is the live head; after that it is the user's choice (as the tool bead's `seen`), starting collapsed.
function Reasoning({ e, live }: { e: { tokens?: number; text: string }; live: boolean }) {
  const [mine, setMine] = useState<boolean>();
  const open = mine ?? live;
  return (
    <details className="row think" open={open} onToggle={(ev) => { if (ev.currentTarget.open !== open) setMine(ev.currentTarget.open); }}>
      <summary title={typeof e.tokens === 'number' ? `about ${e.tokens.toLocaleString('en-US')} tokens` : undefined}>Reasoning</summary>
      <div className="reasoning"><Md text={e.text} /></div>
    </details>
  );
}

export const engineEvents = new Map<EngineEvent['type'], Render>([
  ['text', (e, row, ctx) => <div className="msg agent txt"><Md text={e.text} />{typeof e.text === 'string' && e.text.trim() && <><LinkCards text={e.text} /><Speaker id={ctx.sess.id} text={e.text} /><CopyButton text={e.text} name="Copy reply" />
    {ctx.act.branch && !row.runId && <button type="button" className="copy-btn" aria-label="Branch from here" title="Branch from here: opens a new chat with everything up to this reply" onClick={() => ctx.act.branch!(row.seq)}><Icon name="branch" /></button>}</>}</div>],
  ['tool_call', (e, row, ctx) => <ToolBead e={e} row={row} ctx={ctx} />],
  ['refusal', (e) => <div className="row bad">{typeof e.reason === 'string' && e.reason.startsWith('Blocked by') ? e.reason : `refused: ${e.reason}`}</div>],
  ['card_delivered', (e) => chip(e)],
  ['error', (e) => <div className="row bad">{e.message}</div>],
  // the provider's two figures do not measure the same thing (before has the system prompt, after has not), so the row never pairs them
  ['compacted', (e) => {
    const n = (x: number) => x.toLocaleString('en-US');
    const known = typeof e.after === 'number';
    const title = !known ? undefined
      : typeof e.before === 'number' ? `The provider's figures: ${n(e.before)} tokens before, ${n(e.after)} after; before includes the system prompt, after does not.`
        : `The provider's figure: ${n(e.after)} tokens after; it does not include the system prompt.`;
    return (
      <div className="row sx-compacted" title={title}>
        {known ? `Compressed: ${tokens(e.after)} tokens of conversation remain; the next reply measures the full context.` : 'Compressed.'}
        {e.trigger === 'auto' ? ' (by the provider)' : ''}
      </div>
    );
  }],
  // the parser emits several rows per burst (a growing count, then the text when the CLI sends it): only the burst's head draws
  ['thinking', (e, row, ctx) => !ctx.thinking?.heads.has(row.seq) ? null
    : typeof e.text === 'string' ? <Reasoning e={e} live={ctx.thinking.now === row.seq} />
    : ctx.thinking.now === row.seq ? <div className="row think"><Horse state="think" />{' '}{thinkingWords(e.tokens)}</div>
      : <div className="row think">thought ~{e.tokens.toLocaleString('en-US')} tokens</div>],
]);

export const type = 'engine';
export const render = (row: LogRow, ctx: Ctx) => {
  const e = row.data as { type: string };
  const r = engineEvents.get(e.type as EngineEvent['type']);
  return r ? r(e, row, ctx) : generic('Something the agent did that Reins cannot show yet', e);
};
