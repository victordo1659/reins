import { kindOf } from './kinds.js';

/** An old kind name and what a manifest of it becomes. The loader and `reins mods migrate` both read this one table. */
export interface Alias {
  kind: string;
  /** Old `provides` key -> new key. */
  provides?: Record<string, string>;
  /** Top-level keys that move into one object under `into`. */
  nest?: { into: string; keys: string[] };
}

// `provides.conditions` stays (plan section 5, item 2): only the kind name of condition and check changes.
export const KIND_ALIASES = new Map<string, Alias>([
  ['condition', { kind: 'test' }],
  ['check', { kind: 'test' }],
  ['block', { kind: 'step', provides: { kinds: 'steps' } }],
  ['card', { kind: 'step' }],
  ['protocol', { kind: 'provider' }],
  ['skill-source', { kind: 'skills' }],
  ['agent-style', { kind: 'skills' }],
  ['vibe', { kind: 'skills' }],
  ['guidance', { kind: 'skills', nest: { into: 'guidance', keys: ['part', 'protocol'] } }],
  ['mcp-source', { kind: 'mcp-server' }],
]);

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The manifest in its new form. The input is not changed and key order is kept.
 * An alias applies only while the old kind is not registered (`live`), so it is a no-op until a kind is removed.
 */
export function upgradeManifest(raw: Raw, live: (kind: string) => boolean = (k) => kindOf(k) !== undefined): { raw: Raw; from?: string } | { raw: Raw; skip: string } {
  const old = raw.kind;
  const alias = typeof old === 'string' ? KIND_ALIASES.get(old) : undefined;
  if (!alias || live(old as string)) return { raw };
  const out: Raw = {};
  const moved: Raw = {};
  let at: string | undefined;
  if (alias.nest) {
    if ('guidance' in raw && alias.nest.into === 'guidance') return { raw, skip: 'has a `guidance` field already, so `part` and `protocol` cannot move into it. Keep one.' };
    at = alias.nest.keys.find((k) => k in raw);
    for (const k of alias.nest.keys) if (k in raw) moved[k] = raw[k];
  }
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'kind') out.kind = alias.kind;
    else if (alias.nest?.keys.includes(k)) {
      if (k === at) out[alias.nest.into] = moved;
    } else if (k === 'provides' && alias.provides && isObj(v)) {
      const p: Raw = {};
      for (const [pk, pv] of Object.entries(v)) {
        const to = alias.provides[pk];
        if (to && to in v) return { raw, skip: `has both \`provides.${pk}\` and \`provides.${to}\`. Keep \`provides.${to}\`.` };
        p[to ?? pk] = pv;
      }
      out.provides = p;
    } else out[k] = v;
  }
  if (alias.nest && at === undefined) out[alias.nest.into] = {};
  return { raw: out, from: old as string };
}
