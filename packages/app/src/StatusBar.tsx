import { useMemo } from 'react';
import type { Provider } from './Chat.js';
import { ProviderBanner, type Engines } from './ProviderBanner.js';
import { statusItems, type StatusItem } from './shell.js';
import type { Sess } from './state.js';
import { contextWords, shownModel, usageOf, windowOf } from './usage.js';

const item = (i: StatusItem) => (
  <span key={i.key} className="it num" title={i.title} aria-label={i.label} data-status={i.status} role={i.key === 'reconnecting' ? 'status' : undefined}>
    {i.status && <span className={`st ${i.status}`} />}{i.text}
  </span>
);

export function StatusBar({ sess, providers, engines, reconnecting }: { sess: Sess | undefined; providers: Provider[]; engines: Engines; reconnecting: boolean }) {
  const usage = useMemo(() => (sess ? usageOf(sess.rows) : undefined), [sess?.rows, sess?.lastSeq]);
  const shown = sess ? shownModel(sess, usage, providers) : undefined;
  const model = shown ? providers.find((p) => p.id === sess!.engine)?.models.find((m) => m.id === shown)?.label ?? shown : undefined;
  const ctx = sess ? contextWords(usage, windowOf(providers, sess.engine, shown ?? '')) : undefined;
  const { left, right } = statusItems(sess, reconnecting, { ...(ctx ? { context: ctx } : {}), ...(model ? { model } : {}) });
  return (
    <footer className="statusbar">
      {left.map(item)}
      <span className="grow" />
      {right.filter((i) => i.key !== 'model').map(item)}
      <ProviderBanner engines={engines} engine={sess?.engine} />
      {right.filter((i) => i.key === 'model').map(item)}
    </footer>
  );
}
