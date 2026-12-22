import { LogIn } from './LogIn.js';
import { problemOf, type ServedProvider } from './shell.js';

/** The selected session's provider problem (spec 9.5), as an item of the status bar: nothing when no session is selected or its provider is ready. */
export function ProviderBanner({ providers, engine }: { providers: ServedProvider[]; engine: string | undefined }) {
  const p = problemOf(providers, engine);
  return p === undefined ? null : <span className="it bad" role="alert"><span className="words" title={p}>{p}</span>{providers.find((x) => x.id === engine)?.login && <> <LogIn id={engine!} /></>}</span>;
}
