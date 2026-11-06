import { useMemo } from 'react';
import type { Provider } from './Chat.js';
import { Icon } from './icons.js';
import { ProviderBanner, type Engines } from './ProviderBanner.js';
import { busySince, statusItems, withElapsed, type StatusItem } from './shell.js';
import type { Sess } from './state.js';
import { useTick } from './timeChips.js';
import { contextWords, shownModel, usageOf, windowOf } from './usage.js';

const item = (i: StatusItem) => (
  <span key={i.key + i.text} className="it num" title={i.title} aria-label={i.label} data-status={i.status} role={i.key === 'reconnecting' ? 'status' : undefined}>
    {i.status && <span className={`st ${i.status}`} />}{i.text}
  </span>
);

/** `bell`: the opt-in for notifications; absent where the browser has none. `totals`: the board's numbers, shown while no session is. `problems`: gets the place for the open playbook's problem count. */
export function StatusBar({ sess, providers, engines, reconnecting, bell, totals, problems }: {
  sess: Sess | undefined; providers: Provider[]; engines: Engines; reconnecting: boolean; bell?: { on: boolean; toggle: () => void };
  totals?: { need: number; running: number; spentToday: number }; problems?: (el: HTMLElement | null) => void;
}) {
  const usage = useMemo(() => (sess ? usageOf(sess.rows) : undefined), [sess?.rows, sess?.lastSeq]);
  const shown = sess ? shownModel(sess, usage, providers) : undefined;
  const model = shown ? providers.find((p) => p.id === sess!.engine)?.models.find((m) => m.id === shown)?.label ?? shown : undefined;
  const ctx = sess ? contextWords(usage, windowOf(providers, sess.engine, shown ?? '')) : undefined;
  const running = sess?.status === 'running';
  const at = useTick(running);
  const since = running ? busySince(sess.rows) : undefined;
  const shownItems = statusItems(sess, reconnecting, { ...(ctx ? { context: ctx } : {}), ...(model ? { model } : {}), ...(totals ? { totals } : {}) });
  const left = withElapsed(shownItems.left, since, at);
  const { right } = shownItems;
  return (
    <footer className="statusbar">
      {left.map(item)}
      <span ref={problems} className="problems" />
      <span className="grow" />
      {bell && <button className="ibtn bell" aria-label="Notifications" title={bell.on ? 'Notifications are on' : 'Tell me when an agent needs me or ends'} aria-pressed={bell.on} onClick={bell.toggle}><Icon name="bell" /></button>}
      {right.filter((i) => i.key !== 'model').map(item)}
      <ProviderBanner engines={engines} engine={sess?.engine} />
      {right.filter((i) => i.key === 'model').map(item)}
    </footer>
  );
}
