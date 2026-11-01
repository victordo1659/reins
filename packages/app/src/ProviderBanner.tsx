import type { EngineProbe } from '@reins/core';
import { problemOf } from './shell.js';

export type Engines = Array<{ id: string } & EngineProbe>;

/** The selected session's provider problems (spec 9.5), as an item of the status bar: nothing when no session is selected or its provider is fine. */
export function ProviderBanner({ engines, engine }: { engines: Engines; engine: string | undefined }) {
  const p = problemOf(engines, engine);
  return p === undefined ? null : <span className="it bad" role="alert">{p}</span>;
}
