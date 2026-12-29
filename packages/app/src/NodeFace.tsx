import { createContext, useContext } from 'react';
import type { Step } from '@reins/core';
import { showText } from '../../core/src/display.js';
import { KINDS, viewOf } from './canvasKinds.js';
import { cx } from './generic.js';
import { Icon, glyphOf } from './icons.js';
import type { GNode, PortName } from './graph.js';
import { LiveLog, RunBadge } from './LiveLogView.js';
import { ENDED, StatusCtx, StepChips } from './StepChips.js';
import { STATE_WORDS } from './stepStatus.js';
import { TimingCtx, groupChip, stepChip, timingOf, useTick } from './timeChips.js';
import './canvas.css';
import './chips.css';

// The model on Start's disc. The canvas provides it; without a provider the disc is an empty anchor for the wires.
export const DiscCtx = createContext<string | undefined>(undefined);
/** The name of the model a role runs on now (Settings > Roles); undefined when the role has none, so the chat's model does it. */
export const RoleModelCtx = createContext<(role: string) => string | undefined>(() => undefined);

const PORT_WORDS: Record<PortName, string> = { in: 'Comes in', out: 'Goes on', yes: 'Yes', no: 'No', fail: 'If it fails' };
const NO_ZONE = {};

type PortHow = 'plus' | 'drag' | 'key';
type Ev = { key?: string; stopPropagation(): void; preventDefault(): void };
// What a press on a port, its + or a key on it tells the canvas. A press is the canvas's to follow (`drag`), so none of them reaches the canvas as a click on the node.
export const portActs = (onPort: ((port: PortName, how: PortHow) => void) | undefined, port: PortName) => ({
  plus: (e: Ev) => { e.stopPropagation(); onPort?.(port, 'plus'); },
  drag: (e: Ev) => { e.stopPropagation(); onPort?.(port, 'drag'); },
  key: (e: Ev) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    onPort?.(port, 'key');
  },
});

// One node of the canvas: the face of a step (or Start) with its ports. Where it stands is `n.x`, `n.y`; what a gesture on a port does is the canvas's (`onPort`).
export function NodeFace({ n, step, sel, onPort }: { n: GNode; step?: Step; sel: boolean; onPort?: (port: PortName, how: 'plus' | 'drag' | 'key') => void }) {
  const { status, show, ended, live } = useContext(StatusCtx);
  const model = useContext(DiscCtx);
  const roleModel = useContext(RoleModelCtx);
  // the model this step really runs on, in the server's order: its own, its role's, the chat's
  const attrs = (step?.attrs ?? {}) as Record<string, string | undefined>;
  const runsOn = attrs.model ?? (attrs.role ? roleModel(attrs.role) ?? model : undefined);
  const start = n.role === 'start';
  const view = viewOf(n.kind ?? '');
  const home = viewOf(n.family);
  const known = n.kind !== undefined && n.kind in KINDS;
  const label = start ? 'Start' : home.node?.menu?.label ?? home.card?.label ?? showText(n.family);
  const title = start ? undefined : step?.title || (known ? view.card?.label : undefined) || label;
  const info = show ? status[n.key] : undefined;
  const end = show && ended?.id === n.key ? ended : undefined;
  const lit = info?.state === 'active' || info?.state === 'waiting';
  const ahead = show && !start && !end && !lit && (!info?.state || !!info.ahead);   // a run is shown and has not reached this step (in this round)
  const asking = lit && live?.asking === n.key;
  const sub = [
    known ? runsOn ?? view.node?.variant : start ? undefined : view.line.find((t) => typeof t === 'string'),
    n.tries === undefined ? undefined : `up to ${n.tries} tries`,
  ].filter(Boolean).join(' · ');
  const state = end ? ENDED[end.phase] : info?.state && STATE_WORDS[info.state];
  const name = [start ? 'Start' : `${label}: ${title}`, state].filter(Boolean).join(', ');
  const named = start ? 'Start' : title;

  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

  // The time chip: the run's own rows, from the page's timing context or the live run. A span grows only while the session is live.
  const rows = useContext(TimingCtx) ?? (live ? { rows: live.sess.rows, live: true } : undefined);
  const tick = useTick(!!rows?.live && show);
  const clockAt = rows?.live ? tick : rows?.rows.at(-1)?.ts ?? 0;
  const timing = rows && show && !start ? timingOf(rows.rows, clockAt) : undefined;
  const chip = timing && stepChip(timing, undefined, n.key, clockAt);
  const fork = timing && n.role === 'split' ? groupChip(timing, undefined, step?.links.flatMap((l) => (l.kind === 'next' ? [l.to] : [])) ?? [], clockAt) : undefined;
  const timeWords = fork ? `${fork.wall} wall, ${fork.work} of work` : chip?.text;

  return (
    <div className="cv-node" style={{ left: n.x, top: n.y }}>
      <div
        className={cx('blk', 'cv-face', start && 'cv-start', sel && 'sx-sel')}
        data-id={start ? undefined : n.key}
        data-family={n.family}
        data-colour={start ? undefined : view.colour}
        data-state={info?.state}
        data-ended={end?.phase}
        data-ahead={ahead || undefined}
        data-never={n.never || undefined}
        data-loose={n.role === 'loose' || undefined}
        data-stops={view.stops || undefined}
        role="group"
        aria-label={name}
        aria-current={info?.state === 'active' ? ('true' as const) : undefined}
        tabIndex={-1}
      >
        <span className="cv-tile" aria-hidden><Icon name={start ? 'play' : glyphOf(view)} /></span>
        <span className="cv-txt">
          {named && <b className="cv-title">{named}</b>}
          {!start && <span className="cv-sub"><b className="cv-fam">{label}</b>{sub && ` · ${sub}`}</span>}
          {n.never && <span className="cv-sub">never runs</span>}
          {n.role === 'loose' && <span className="cv-sub">Not connected</span>}
          {timeWords && <span className="cv-time" data-open={chip?.open || undefined} title={fork ? 'Wall time and the work in it' : chip!.times > 1 ? `Started ${chip!.times} times` : undefined}>{timeWords}</span>}
        </span>
        {start && <span className="cv-disc" title={model} data-l={model?.[0]}>{model}</span>}
        {view.node?.disc && <span className="cv-diamond" aria-hidden />}
        <span className="sx-st">
          {info && <StepChips i={info} badged={lit} />}
          {end && <span className={`sstate sx-ended ${end.phase}`} role="img" aria-label={ENDED[end.phase]}>{ENDED[end.phase]}</span>}
        </span>
        {lit && <RunBadge step={n.key} needs={info?.state === 'waiting' || asking} />}
        {n.ports.map((port) => (
          <button key={port} type="button" className="cv-port" data-port={port} tabIndex={-1} aria-label={`${(view.node?.ports as Record<string, string | undefined> | undefined)?.[port] ?? PORT_WORDS[port]} of ${named ?? label}`}
            onPointerDown={portActs(onPort, port).drag} onClick={stop} onKeyDown={portActs(onPort, port).key} />
        ))}
        {n.ports.filter((port) => port !== 'in' && port !== 'fail').map((port) => (
          <button key={`+${port}`} type="button" className="cv-plus" data-port={port} tabIndex={-1} aria-label={`Add a step after ${PORT_WORDS[port].toLowerCase()} of ${named ?? label}`}
            onPointerDown={stop} onClick={portActs(onPort, port).plus}><Icon name="plus" /></button>
        ))}
      </div>
      {lit && <LiveLog step={n.key} zone={NO_ZONE} />}
    </div>
  );
}
