import { hasHiddenChars, showText } from '@reins/core';
import type { CatalogModel } from './catalog.js';
import { catalogName, modelName, undated } from './model-name.js';

export interface PickerModel { id: string; label: string; window?: number; price?: { input: number; output?: number }; released?: string; hint?: string }

export type ParsedModel = { provider: string; model: string };

// What a provider id looks like (the loader's rule), in either case: a word before a colon that has this shape was meant as a provider.
export const ID_SHAPE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/;

/**
 * A model name in a file, a switch or `reins run --model` (spec 9.2): split at the FIRST `:`. The part before it counts only when it is an
 * installed provider; with none the name is a model on `sessionProvider`. A word before the colon that looks like a provider id but is not
 * installed is refused (`qwen3:30b` must be written <provider>:qwen3:30b); anything else (`hf.co/a:Q4`) is a plain model name.
 * `step` is the step the name came from, for the words; their example names the session's provider.
 */
export function parseModel(name: string, sessionProvider: string, installed: (id: string) => boolean, step?: string): ParsedModel | { error: string } {
  const text = name.trim();
  const where = step === undefined ? '' : ` in step \`${step}\``;
  const cut = text.indexOf(':');
  if (cut < 0) return text ? { provider: sessionProvider, model: text } : { error: `Unknown model${where}: no model is named.` };
  const prefix = text.slice(0, cut);
  if (installed(prefix)) {
    const model = text.slice(cut + 1).trim();
    return model ? { provider: prefix, model } : { error: `Unknown model ${text}${where}: no model is named after \`${prefix}:\`.` };
  }
  if (!ID_SHAPE.test(prefix)) return { provider: sessionProvider, model: text };
  return { error: `Unknown model ${text}${where}: no provider \`${prefix}\` is installed. To name a model on another provider, write <provider>:<model>, for example ${sessionProvider}:${text}.` };
}

/**
 * The picker's list, after Hermes's model catalog: the provider's models first, in file order (its label wins),
 * then what the provider itself lists now (`live`, spec 7.2) in its order, then catalog extras: tool-call models, no dated ids (`-YYYYMMDD`), newest first.
 * `limit` holds back only the catalog extras: a model the provider lists is never cut, or a new one would be missing from every picker.
 * Left out of `live`: a model the catalog says has no tool calls (embeddings, images), and a dated copy of an id that is listed.
 * A label is the mod's, else the catalog's, else made from the id (`modelName`); two of the same get their id. `window` is the catalog's context size.
 * A price is the provider table's input price, else the catalog's input and output price; `released` is the catalog's; `hint` is the manifest's (spec 8.4).
 * ponytail: the picker can list an id the CLI rejects; a switch whose first reply fails is undone (session.ts).
 */
export function listModels(provider: { models: Array<{ id: string; label?: string; hint?: string }>; prices?: Record<string, { input: number }> }, catalog: CatalogModel[], limit: number, live: readonly string[] = []): PickerModel[] {
  // A catalog entry whose id holds a hidden character is not listed; every label shown is written out (the one escape, `showText`).
  catalog = catalog.filter((m) => !hasHiddenChars(m.id));
  const known = new Map(catalog.map((m) => [m.id, m]));
  const shape = (id: string, label: string, hint?: string): PickerModel => {
    const k = known.get(id);
    const table = provider.prices?.[id];
    const price = table ? { input: table.input } : k?.price ? { input: k.price.input, output: k.price.output } : undefined;
    return {
      id, label: showText(label),
      ...(k?.context === undefined ? {} : { window: k.context }),
      ...(price ? { price } : {}),
      ...(k?.released ? { released: k.released } : {}),
      ...(hint ? { hint: showText(hint) } : {}),
    };
  };
  const have = new Set(provider.models.map((m) => m.id));
  const all = new Set([...have, ...live]);
  const fromLive = live.filter((id) => !have.has(id) && known.get(id)?.toolCall !== false && (undated(id) === id || !all.has(undated(id))));
  const named = (id: string): string => { const l = known.get(id)?.label; return l === undefined || l === id ? modelName(id, provider.models) : catalogName(l, provider.models); };
  for (const id of fromLive) have.add(id);
  const extras = catalog
    .filter((m) => m.toolCall === true && !/-\d{8}$/.test(m.id) && !have.has(m.id))
    .sort((a, b) => (b.released ?? '').localeCompare(a.released ?? ''))
    .slice(0, Math.max(0, limit - provider.models.length - fromLive.length));
  const out = [...provider.models.map((m) => shape(m.id, m.label ?? m.id, m.hint)), ...[...fromLive, ...extras.map((m) => m.id)].map((id) => shape(id, named(id)))];
  const seen = new Set<string>();
  return out.map((m) => {
    if (seen.has(m.label)) return { ...m, label: `${m.label} (${showText(m.id)})` };
    seen.add(m.label);
    return m;
  });
}
