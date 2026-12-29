import { useMemo, useSyncExternalStore } from 'react';
import { modelName } from '../../server/src/model-name.js';
import type { Provider } from './Chat.js';
import { useGone } from './link.js';
import { liveOf, liveStore } from './live.js';
import { ProviderBanner } from './ProviderBanner.js';
import { busySince, statusItems, withElapsed, type StatusItem } from './shell.js';
import type { Sess } from './state.js';
import { useTick } from './timeChips.js';
import './notify.css';
import { contextWords, shownModel, usageOf, windowOf } from './usage.js';

const item = (i: StatusItem, pct?: number) => (
  <span key={i.key + i.text} className="it num" title={i.title} aria-label={i.label} data-key={i.key} data-status={i.status} role={i.key === 'reconnecting' ? 'status' : undefined}>
    {i.status && <span className={`st ${i.status}`} />}{pct !== undefined && <span className="meter" aria-hidden="true"><i style={{ width: `${Math.min(pct, 100)}%` }} /></span>}{i.text}
  </span>
);

/** `bell`: the opt-in for notifications; absent where the browser has none. `offer`: the one-line ask at the first send, while nothing is decided. `totals`: the board's numbers, shown while no session is. `problems`: gets the place for the open playbook's problem count. */
export function StatusBar({ sess, providers, reconnecting, bell, offer, totals, problems, parked, onPark, onScreen = false }: {
  /** The chat of `sess` is the one the person looks at. */
  onScreen?: boolean;
  sess: Sess | undefined; providers: Provider[]; reconnecting: boolean; bell?: { on: boolean; toggle: () => void }; offer?: { on(): void; no(): void };
  totals?: { need: number; running: number; spentToday: number }; problems?: (el: HTMLElement | null) => void;
  /** W48: the Park button (Unpark while parked). */
  parked?: boolean; onPark?: () => void;
}) {
  const usage = useMemo(() => (sess ? usageOf(sess.rows) : undefined), [sess?.rows, sess?.lastSeq]);
  const shown = sess ? shownModel(sess, usage, providers) : undefined;
  const models = providers.find((p) => p.id === sess?.engine)?.models;
  const model = shown ? models?.find((m) => m.id === shown)?.label ?? modelName(shown, models) : undefined;
  const held = () => (sess ? liveStore.get(sess.id) : undefined);
  const figure = useSyncExternalStore(liveStore.subscribe, held, held);
  const live = sess?.status === 'running' || sess?.status === 'waiting' ? liveOf(sess.rows, figure) : undefined;
  // In a turn the live size is a lower bound: tool results come after the call.
  const size = live?.used === undefined ? usage : { model: live.model, used: live.used, ...(live.window !== undefined ? { window: live.window } : {}), stale: true };
  const ctx = sess ? contextWords(size, windowOf(providers, sess.engine, live?.used === undefined ? shown ?? '' : live.model)) : undefined;
  const running = sess?.status === 'running';
  const at = useTick(running);
  const since = running ? busySince(sess.rows) : undefined;
  const shownItems = statusItems(sess, reconnecting, { onScreen, ...(ctx ? { context: ctx } : {}), ...(model ? { model } : {}), ...(totals ? { totals } : {}), ...(live?.cost !== undefined ? { live: { cost: live.cost, ...(live.noCost ? { noCost: true as const } : {}) } } : {}) });
  const gone = useGone();
  const left = gone ? shownItems.left.map((i) => (i.key === 'status' ? { ...i, text: 'No answer', status: 'idle' } : i)) : withElapsed(shownItems.left, since, at);
  const { right } = shownItems;
  return (
    <footer className="statusbar">
      {left.map((i) => item(i, i.key === 'context' ? ctx?.pct : undefined))}
      <span ref={problems} className="problems" />
      <span className="grow" />
      {offer && <span className="notify-offer" role="group" aria-label="Alerts">Get an alert when the AI needs you? <button onClick={offer.on}>Turn on</button><button onClick={offer.no}>No thanks</button></span>}
      {onPark && <button className="park-btn" title={parked ? 'New work is held. Start it again.' : 'Stop the work of every chat at a safe point. One chat alone: Park in its title bar.'} aria-pressed={!!parked} onClick={onPark}>{parked ? 'Unpark' : 'Park all'}</button>}
      {bell && <button className="it bell" title={bell.on ? 'Notifications are on' : 'Tell me when an agent needs me or ends'} aria-pressed={bell.on} onClick={bell.toggle}>{bell.on ? 'Alerts on' : 'Alerts off'}</button>}
      {right.filter((i) => i.key !== 'model').map((i) => item(i))}
      <ProviderBanner providers={providers} engine={sess?.engine} />
      {right.filter((i) => i.key === 'model').map((i) => item(i))}
    </footer>
  );
}
