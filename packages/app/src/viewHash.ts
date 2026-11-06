import type { Side } from './Activity.js';

const SIDES: readonly string[] = ['sessions', 'playbooks', 'agents', 'memory'];

/** The session (`s`) and the side (`v`) the address names; a side the app does not have counts as none. */
export function readView(hash: string): { s: string | null; v: Side | null } {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const v = h.get('v');
  return { s: h.get('s'), v: v !== null && SIDES.includes(v) ? (v as Side) : null };
}

/** The address with this side and session: session first, side second, every other part (the token) as it was. With no session given the address's own stays. */
export function writeView(hash: string, s: string | null, v: Side): string {
  const h = new URLSearchParams(hash.replace(/^#/, ''));
  const keep = s ?? h.get('s');
  h.delete('s');
  h.delete('v');
  return new URLSearchParams([...(keep === null ? [] : [['s', keep]]), ['v', v], ...h]).toString();
}
