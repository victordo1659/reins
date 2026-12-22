import { HEAD, REIN } from './Horse.js';
import './face.css';

/** The coats (tokens.css, --coat-0 and on). */
export const COATS = 8;
/** One id always gives one coat, on every page and after a reload. */
export function coatOf(id: string): number {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h ^ (h >>> 15)) >>> 0) % COATS;
}

/** The horse of a chat: its coat from the id, its state as a dot on the corner. Only a picture: the state's words are the caller's. */
export function Face({ id, dot, label }: { id: string; dot?: string; label?: string }) {
  return (
    <span className="face" style={{ background: `var(--coat-${coatOf(id)})` }}>
      <svg viewBox="0 0 1024 1024" aria-hidden="true"><path className="fh" fillRule="evenodd" d={HEAD} /><path className="fr" fillRule="evenodd" d={REIN} /></svg>
      {dot !== undefined && <span className={dot} title={label} role="img" aria-label={label} />}
    </span>
  );
}
