import { Registry } from '../mods/registry.js';
import type { ModKind } from '../mods/types.js';

// The kinds of mod. A new kind is one more `registerKind` call; the loader does not change.
export const KINDS = new Registry();

/** Throws on a taken id. Returns a one-shot function that removes the kind again. */
export function registerKind(k: ModKind): () => void {
  return KINDS.register('kind', k.id, k);
}

export const kindOf = (id: string) => KINDS.get<ModKind>('kind', id);
export const kindIds = () => KINDS.ids('kind');
/** Whether this manifest runs a command (`ModKind.runs`: true, or the kind's answer for this manifest). The loader, the list and the import preview all ask here. */
export const runsOf = (kind: ModKind | undefined, raw: Record<string, unknown> | undefined): boolean => (typeof kind?.runs === 'function' ? !!raw && kind.runs(raw) : kind?.runs === true);

/** Kinds in `after` order: a kind comes after every kind it names. Unknown names are ignored. */
export function kindsInOrder(): ModKind[] {
  const out: ModKind[] = [];
  const seen = new Set<string>();
  const visit = (k: ModKind) => {
    if (seen.has(k.id)) return;
    seen.add(k.id); // set first, so a loop in `after` ends
    for (const a of k.after ?? []) {
      const dep = kindOf(a);
      if (dep) visit(dep);
    }
    out.push(k);
  };
  for (const id of kindIds()) visit(kindOf(id)!);
  return out;
}
