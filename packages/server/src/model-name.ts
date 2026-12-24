// A model's name in words, made from its id, so a model that came out today reads like the ones a mod names by hand. The app imports this too: no Node here.

/** A release date at the end of an id: `-20251001` or `-2025-10-01`. */
const DATED = /-(?:\d{8}|\d{4}-\d{2}-\d{2})$/;

/** The id without the release date at its end: the name the dated id is a pinned copy of. */
export const undated = (id: string): string => id.replace(DATED, '');

/** One word of an id: `opus` is Opus, `gpt` (no vowel, so an abbreviation) is GPT, `70b` is 70B, `o3` stays. */
const word = (w: string): string =>
  /^\d+(?:\.\d+)?[bmk]$/.test(w) || /^[bcdfghjklmnpqrstvwxz]{2,4}$/.test(w) ? w.toUpperCase()
    : /^o\d/.test(w) ? w
      : w.charAt(0).toUpperCase() + w.slice(1);

/** Every word of the id: `gpt-6.2-sol` is "GPT-6.2 Sol", `acme-large-4-5-20251001` "Acme Large 4.5". */
function words(id: string): string {
  if (!/^[a-z][a-z0-9.]*(?:-[a-z0-9.]+)+$/.test(id)) return id;
  const out: string[] = [];
  let version = false;   // the last piece is a version that a following small number goes on
  for (const p of undated(id).replace(/-latest$/, '').split('-')) {
    const small = /^\d{1,2}$/.test(p);
    if (small && version) { out[out.length - 1] += `.${p}`; version = false; continue; }
    const last = out[out.length - 1];
    if (/^\d/.test(p) && last !== undefined && /^[A-Z]{2,4}$/.test(last)) out[out.length - 1] = `${last}-${word(p)}`;
    else out.push(word(p));
    version = small;
  }
  return out.join(' ');
}

/** A model of the same provider that has a name already. */
export interface Peer { id: string; label?: string }

/** The name without the first word that the provider's own names leave out: beside `acme-large-4` = "Large 4", "Acme Small 5" is "Small 5". A name that would start with a number keeps it. */
function asPeers(name: string, peers: readonly Peer[]): string {
  for (const p of peers) {
    const full = words(p.id);
    if (!p.label || !full.endsWith(` ${p.label}`)) continue;
    const lead = full.slice(0, full.length - p.label.length);
    if (name.startsWith(lead) && /^[A-Za-z]/.test(name.slice(lead.length))) return name.slice(lead.length);
  }
  return name;
}

/**
 * The name of a model that nobody named, in the style of its `peers`.
 * An id that is not plain lower-case words and numbers with dashes (`hf.co/a:Q4`, `qwen3:30b`, `My_Model`) is given back as it is: its parts tell it from others.
 */
export const modelName = (id: string, peers: readonly Peer[] = []): string => asPeers(words(id), peers);

/** A catalog's name in the same style, without "(latest)". */
export const catalogName = (label: string, peers: readonly Peer[] = []): string => asPeers(label.replace(/ \(latest\)$/, ''), peers);
